const fs = require('fs');
const path = require('path');
const { createClient } = require('../electron/lib/ai.cjs');
const { extractFile, extOf, kindOf } = require('../electron/lib/doc.cjs');
const { exportDocument, primaryFormatFor } = require('../electron/lib/exporter.cjs');
const { mockDetect, mockRevise } = require('../electron/lib/mock.cjs');
const {
  detectionSystem, detectionUser, revisionSystem, revisionUser,
  parseRevision, normalizeDetection, buildEcho, echoToMarkdown
} = require('../electron/lib/prompts.cjs');
const {
  nowIso, clamp, safeFilename, countChars, similarity, headings, normalizeText,
  titleFromFilename, sleep
} = require('../electron/lib/util.cjs');
const { currentTimeText } = require('../electron/lib/search.cjs');

const MAX_DOC_CHARS = 60000;
const CHUNK_CHARS = 7200;

function abortError() {
  const err = new Error('已停止');
  err.code = 'ABORTED';
  return err;
}

function checkAbort(signal) {
  if (signal?.aborted) throw abortError();
}

function splitForRewrite(text, maxChars = CHUNK_CHARS) {
  const normalized = String(text).replace(/\r\n?/g, '\n').trim();
  if (countChars(normalized) <= maxChars) return [normalized];
  const paragraphs = normalized.split(/\n{2,}/);
  const chunks = [];
  let current = '';
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };
  for (const para of paragraphs) {
    const piece = para.trim();
    if (!piece) continue;
    if (countChars(piece) > maxChars) {
      flush();
      const sentences = piece.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
      let buf = '';
      for (const sentence of sentences) {
        if (countChars(buf + sentence) > maxChars && buf.trim()) {
          chunks.push(buf.trim());
          buf = '';
        }
        buf += sentence;
      }
      if (buf.trim()) current = buf.trim();
      continue;
    }
    if (current && countChars(current + '\n\n' + piece) > maxChars) flush();
    current = current ? current + '\n\n' + piece : piece;
  }
  flush();
  return chunks.length ? chunks : [normalized];
}

function cleanActions(actions) {
  if (!Array.isArray(actions)) return [];
  return [...new Set(actions.map((a) => String(a).slice(0, 60)).filter(Boolean))].slice(0, 6);
}

async function callWithRetry(fn, { signal, onRetry, attempts = 2 } = {}) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    checkAbort(signal);
    try {
      return await fn(i);
    } catch (err) {
      lastError = err;
      if (err.code === 'ABORTED' || signal?.aborted) throw abortError();
      if (err.status === 401 || err.status === 403) throw err;
      if (i < attempts - 1) {
        if (onRetry) onRetry(err, i + 1);
        await sleep(err.status === 429 ? 2200 : 700);
      }
    }
  }
  throw lastError;
}

async function runPipeline({ runId, source, options = {}, config, store, emit, signal }) {
  const startedAt = Date.now();
  const send = (type, payload = {}) => {
    const event = { runId, type, at: nowIso(), ...payload };
    try { emit(event); } catch { /* window may be gone */ }
    return event;
  };
  const appendLog = (type, payload) => {
    try {
      fs.appendFileSync(store.runPath(runId, 'log.ndjson'), JSON.stringify({ at: nowIso(), type, ...payload }) + '\n', 'utf8');
    } catch { /* ignore */ }
  };
  const log = (type, payload = {}) => {
    appendLog(type, payload);
    send(type, payload);
  };

  const threshold = clamp(Number(options.threshold ?? config.defaultThreshold ?? 65), 10, 90);
  const maxRounds = clamp(Number(options.maxRounds ?? config.defaultRounds ?? 5), 1, 10);
  const requirements = String(options.requirements || '').slice(0, 8000).trim();
  const demo = Boolean(config.demoMode);
  let manifest = {
    id: runId,
    title: '',
    sourceName: source?.name || '',
    sourceExt: '',
    createdAt: nowIso(),
    updatedAt: nowIso(),
    status: 'running',
    threshold,
    maxRounds,
    requirements,
    provider: demo ? 'aidown' : (config.provider || 'custom'),
    model: demo ? 'aidown-demo' : (config.model || ''),
    demo,
    initialScore: null,
    finalScore: null,
    final: null,
    rounds: [],
    passed: false,
    bundlePath: '',
    error: ''
  };

  let doc = null;
  let currentText = '';
  let profile = null;
  let seedEcho = null;
  let best = null;
  let currentEcho = null;
  let passed = false;
  let finalStatus = 'completed';
  let roundsRun = 0;

  try {
    checkAbort(signal);
    store.ensure(runId);
    fs.mkdirSync(store.runPath(runId, 'input'), { recursive: true });
    fs.mkdirSync(store.runPath(runId, 'rounds'), { recursive: true });
    fs.mkdirSync(store.runPath(runId, 'final'), { recursive: true });

    if (!demo) {
      if (!config.apiBase || !config.model) throw new Error('还没有配置 AI 接口。请到设置中填写 API 地址和模型。');
      const isLocal = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(config.apiBase);
      if (!config.apiKey && !isLocal) throw new Error('还没有填写 API Key。请到设置中配置，或切换到离线演示。');
    }

    if (options.carryoverRunId) {
      try {
        const old = store.get(options.carryoverRunId);
        seedEcho = old.echo || null;
        if (!requirements && old.requirements) manifest.requirements = old.requirements;
      } catch { /* missing carry-over is not fatal */ }
    }
    if (options.seedEcho) seedEcho = options.seedEcho;

    if (source?.path) {
      doc = await extractFile(source.path);
      const copyName = safeFilename(path.basename(source.path), 'source.' + doc.ext);
      fs.copyFileSync(source.path, store.runPath(runId, 'input', copyName));
      manifest.sourceName = path.basename(source.path);
    } else if (source?.text) {
      const text = normalizeText(source.text);
      const name = source.name || '续写文档.md';
      const ext = extOf(name) || 'md';
      doc = {
        path: '',
        name,
        title: titleFromFilename(name),
        ext,
        kind: kindOf(name),
        size: Buffer.byteLength(text, 'utf8'),
        chars: countChars(text),
        words: 0,
        headings: headings(text),
        text,
        warnings: ['内容来自历史记录，不是新选择的文件。']
      };
      fs.writeFileSync(store.runPath(runId, 'input', safeFilename(name, 'source.md')), text, 'utf8');
      manifest.sourceName = name;
    } else {
      throw new Error('没有收到要处理的文档');
    }

    if (countChars(doc.text) > MAX_DOC_CHARS) {
      throw new Error('文档约 ' + countChars(doc.text) + ' 字，超过单次 6 万字上限。请先拆分文档，或手动压缩篇幅后再试。');
    }

    if (!doc.text || countChars(doc.text) < 20) throw new Error('文档内容太少，无法进行有效分析');
    currentText = doc.text;
    manifest.title = doc.title;
    manifest.sourceExt = doc.ext;
    manifest.sourceChars = doc.chars;
    manifest.warnings = doc.warnings || [];
    manifest.updatedAt = nowIso();
    fs.writeFileSync(store.runPath(runId, 'source.md'), doc.text, 'utf8');
    store.saveManifest(runId, manifest);

    send('run:started', {
      title: doc.title,
      sourceName: doc.name,
      sourceExt: doc.ext,
      chars: doc.chars,
      words: doc.words,
      warnings: doc.warnings,
      threshold,
      maxRounds,
      provider: manifest.provider,
      model: manifest.model,
      demo,
      carryover: Boolean(seedEcho),
      startedAt
    });

    const client = demo ? null : createClient(config);
    const timeText = currentTimeText();
    const totalChars = countChars(currentText);

    for (let round = 1; round <= maxRounds; round += 1) {
      checkAbort(signal);
      roundsRun = round;
      log('round:start', { round, totalRounds: maxRounds });
      send('phase', {
        round,
        phase: 'detect',
        message: round === 1
          ? '第 1 轮 · 清空记忆，第一次阅读全文'
          : '第 ' + round + ' 轮 · 带着上一张回声卡重新阅读'
      });

      const previousEchoForThisRound = round === 1 ? seedEcho : currentEcho;
      const detection = await callWithRetry(async (attempt) => {
        checkAbort(signal);
        if (demo) {
          await sleep(520);
          return normalizeDetection(mockDetect({
            text: currentText,
            round,
            previousEcho: previousEchoForThisRound,
            target: threshold
          }), { round });
        }
        const messages = [
          { role: 'system', content: detectionSystem(timeText) },
          {
            role: 'user',
            content: detectionUser({
              title: doc.title,
              text: currentText,
              round,
              target: threshold,
              requirements: manifest.requirements,
              previousEcho: previousEchoForThisRound,
              profile,
              chars: countChars(currentText)
            })
          }
        ];
        const result = await client.chatJson(messages, {
          tools: true,
          signal,
          onTool: ({ name, args }) => {
            send('tool', {
              round,
              name,
              label: name === 'web_search' ? ('联网搜索：' + String(args.query || '').slice(0, 80))
                : name === 'fetch_url' ? ('读取网页：' + String(args.url || '').slice(0, 80))
                : '核对当前时间'
            });
          }
        });
        const normalized = normalizeDetection(result.data, { round });
        normalized.toolsUsed = (result.toolsUsed || []).map((t) => t.name);
        normalized.model = result.model;
        return normalized;
      }, {
        signal,
        onRetry: (err, attempt) => send('warning', { round, message: '评估接口返回异常，正在第 ' + attempt + ' 次重试：' + err.message })
      });

      if (!profile && detection.profile) profile = detection.profile;
      const echo = buildEcho(detection);
      currentEcho = echo;
      store.writeJson(runId, 'rounds/round-' + round + '.detect.json', {
        detection,
        previousEcho: previousEchoForThisRound || null,
        at: nowIso()
      });
      store.writeJson(runId, 'echo.json', echo);
      fs.writeFileSync(store.runPath(runId, 'echo.md'), echoToMarkdown(echo), 'utf8');
      fs.writeFileSync(store.runPath(runId, 'rounds/round-' + round + '.echo.md'), echoToMarkdown(echo), 'utf8');

      if (manifest.initialScore === null) manifest.initialScore = detection.score;
      if (!best || detection.score < best.score) {
        best = { score: detection.score, text: currentText, round };
      }

      send('round:detected', {
        round,
        score: detection.score,
        target: threshold,
        passed: detection.score <= threshold,
        level: detection.level,
        confidence: detection.confidence,
        summary: detection.summary,
        reasons: detection.reasons,
        repeated: detection.repeated,
        focus: detection.focus,
        humanSignals: detection.humanSignals,
        toolsUsed: detection.toolsUsed || [],
        chars: countChars(currentText)
      });

      const roundRecord = {
        round,
        score: detection.score,
        target: threshold,
        passed: detection.score <= threshold,
        confidence: detection.confidence,
        level: detection.level,
        summary: detection.summary,
        reasons: detection.reasons,
        repeated: detection.repeated,
        focus: detection.focus,
        actions: [],
        repeatedHandled: [],
        charsBefore: countChars(currentText),
        charsAfter: countChars(currentText),
        similarity: 1,
        status: detection.score <= threshold ? 'passed' : 'detected',
        detectedAt: nowIso()
      };
      manifest.rounds = [...manifest.rounds.filter((r) => r.round !== round), roundRecord].sort((a, b) => a.round - b.round);
      manifest.updatedAt = nowIso();
      store.saveManifest(runId, manifest);

      if (detection.score <= threshold) {
        passed = true;
        manifest.passed = true;
        roundRecord.status = 'passed';
        store.saveManifest(runId, manifest);
        break;
      }

      if (round === maxRounds) {
        finalStatus = 'max-rounds';
        roundRecord.status = 'max-rounds';
        store.saveManifest(runId, manifest);
        break;
      }

      send('phase', {
        round,
        phase: 'revise',
        message: '按 ' + detection.reasons.length + ' 条线索重写，优先处理重复问题'
      });

      const chunks = splitForRewrite(currentText);
      const chunkResults = [];
      const mergedActions = [];
      const mergedRepeated = [];
      let revisionMeta = null;
      let lastSimilarity = 1;

      for (let c = 0; c < chunks.length; c += 1) {
        checkAbort(signal);
        if (chunks.length > 1) {
          send('phase', {
            round,
            phase: 'revise',
            message: '正在改写第 ' + (c + 1) + ' / ' + chunks.length + ' 段'
          });
        }
        const revision = await callWithRetry(async () => {
          if (demo) {
            await sleep(600);
            return mockRevise({
              text: chunks[c],
              round,
              reasons: detection.reasons,
              repeated: detection.repeated,
              requirements: manifest.requirements
            });
          }
          const messages = [
            { role: 'system', content: revisionSystem(timeText) },
            {
              role: 'user',
              content: revisionUser({
                title: doc.title,
                text: chunks[c],
                round,
                target: threshold,
                score: detection.score,
                reasons: detection.reasons,
                repeated: detection.repeated,
                focus: detection.focus,
                requirements: manifest.requirements,
                profile,
                previousEcho: currentEcho,
                chars: countChars(chunks[c]),
                chunk: { index: c + 1, total: chunks.length },
                outline: headings(currentText).slice(0, 12)
              })
            }
          ];
          const result = await client.chat(messages, {
            tools: false,
            json: false,
            signal,
            maxTokens: Math.min(Number(config.maxTokens || 8192), 12000)
          });
          const parsed = parseRevision(result.text);
          if (!parsed.text || countChars(parsed.text) < 30) throw new Error('AI 返回的改写正文为空');
          return parsed;
        }, {
          signal,
          onRetry: (err, attempt) => send('warning', { round, message: '改写接口返回异常，正在第 ' + attempt + ' 次重试：' + err.message })
        });

        const part = revision.text.trim();
        if (!part) throw new Error('改写结果为空，已停止本轮');
        chunkResults.push(part);
        if (revision.meta) {
          revisionMeta = revisionMeta || revision.meta;
          mergedActions.push(...(revision.meta.actions || []));
          mergedRepeated.push(...(revision.meta.repeated_handled || []));
        }
        lastSimilarity = similarity(chunks[c], part);
      }

      let revisedText = chunkResults.join('\n\n').trim();
      const lenRatio = countChars(revisedText) / Math.max(1, countChars(currentText));
      const wholeSimilarity = similarity(currentText, revisedText);

      if (chunks.length === 1 && (wholeSimilarity < 0.28 || lenRatio < 0.6 || lenRatio > 1.7)) {
        send('warning', { round, message: '改写结果与原稿偏离较大，正在用更保守的方式重写一次' });
        const retryRevision = await callWithRetry(async () => {
          if (demo) {
            await sleep(500);
            return mockRevise({ text: currentText, round, reasons: detection.reasons, repeated: detection.repeated, requirements: manifest.requirements + '\n请更保守地保留原意与篇幅。' });
          }
          const messages = [
            { role: 'system', content: revisionSystem(timeText) },
            {
              role: 'user',
              content: revisionUser({
                title: doc.title,
                text: currentText,
                round,
                target: threshold,
                score: detection.score,
                reasons: detection.reasons,
                repeated: detection.repeated,
                focus: detection.focus,
                requirements: manifest.requirements + '\n【保真优先】上一次改写偏离过大。这次请更保守，严格保留原文信息与篇幅，只做语言层面的调整。',
                profile,
                previousEcho: currentEcho,
                chars: countChars(currentText),
                chunk: { index: 1, total: 1 },
                outline: headings(currentText).slice(0, 12)
              })
            }
          ];
          const result = await client.chat(messages, { tools: false, json: false, signal, maxTokens: Math.min(Number(config.maxTokens || 8192), 12000) });
          const parsed = parseRevision(result.text);
          if (!parsed.text || countChars(parsed.text) < 30) throw new Error('AI 返回的改写正文为空');
          return parsed;
        }, { signal, onRetry: (err, attempt) => send('warning', { round, message: '保守重写返回异常，正在重试：' + err.message }) });
        const retryText = retryRevision.text.trim();
        const retrySim = similarity(currentText, retryText);
        if (retrySim >= wholeSimilarity || countChars(retryText) > countChars(revisedText) * 0.75) {
          revisedText = retryText;
          if (retryRevision.meta) {
            revisionMeta = retryRevision.meta;
            mergedActions.push(...(retryRevision.meta.actions || []));
            mergedRepeated.push(...(retryRevision.meta.repeated_handled || []));
          }
        }
      }

      const actions = cleanActions(mergedActions.length ? mergedActions : ['调整句长与段落节奏', '替换模板化过渡', '保留原意与事实']);
      const repeatedHandled = [...new Set(mergedRepeated.map((x) => String(x).slice(0, 80)))].slice(0, 4);

      fs.writeFileSync(store.runPath(runId, 'rounds/round-' + round + '.md'), revisedText, 'utf8');
      store.writeJson(runId, 'rounds/round-' + round + '.revise.json', {
        meta: revisionMeta || { actions, repeated_handled: repeatedHandled },
        actions,
        repeatedHandled,
        chunks: chunks.length,
        charsBefore: countChars(currentText),
        charsAfter: countChars(revisedText),
        similarity: similarity(currentText, revisedText),
        at: nowIso()
      });

      roundRecord.actions = actions;
      roundRecord.repeatedHandled = repeatedHandled;
      roundRecord.charsAfter = countChars(revisedText);
      roundRecord.similarity = Number(similarity(currentText, revisedText).toFixed(3));
      roundRecord.status = 'revised';
      roundRecord.revisedAt = nowIso();
      manifest.rounds = manifest.rounds.map((r) => (r.round === round ? roundRecord : r));
      manifest.updatedAt = nowIso();
      store.saveManifest(runId, manifest);

      send('round:revised', {
        round,
        actions,
        repeatedHandled,
        charsBefore: roundRecord.charsBefore,
        charsAfter: roundRecord.charsAfter,
        similarity: roundRecord.similarity,
        chunks: chunks.length,
        preserved: revisionMeta?.preserved !== false
      });

      currentText = revisedText;
    }

    if (!best) {
      best = { score: 100, text: currentText, round: 0 };
    }
    if (!passed && currentText && (!best || best.text !== currentText)) {
      // 保留“分数最低”的版本作为交付；若最后一轮还没被重新检测，则交给下一轮判断。
    }

    checkAbort(signal);
    send('phase', { round: roundsRun, phase: 'finalize', message: '整理最终文档与过程包' });

    const finalText = passed ? currentText : (best?.text || currentText);
    const finalScore = passed ? Math.min(best?.score ?? 0, threshold) : (best?.score ?? null);
    const title = doc.title || '未命名文档';
    const primaryFormat = primaryFormatFor(doc.ext);
    const base = safeFilename(title, 'document') + '-aidown-' + (finalScore ?? 'draft');
    const mdPath = store.runPath(runId, 'final', 'final.md');
    fs.writeFileSync(mdPath, finalText, 'utf8');
    let primaryPath = mdPath;
    if (primaryFormat !== 'md') {
      primaryPath = store.runPath(runId, 'final', base + '.' + primaryFormat);
      await exportDocument({
        text: finalText,
        title,
        format: primaryFormat,
        outPath: primaryPath,
        workDir: store.runPath(runId, 'final')
      });
    } else {
      primaryPath = store.runPath(runId, 'final', base + '.md');
      if (primaryPath !== mdPath) fs.copyFileSync(mdPath, primaryPath);
    }

    manifest.final = {
      score: finalScore,
      format: primaryFormat,
      primaryPath,
      mdPath,
      name: path.basename(primaryPath),
      chars: countChars(finalText)
    };
    manifest.finalScore = finalScore;
    manifest.passed = passed;
    manifest.status = passed ? 'completed' : (finalStatus === 'max-rounds' ? 'max-rounds' : finalStatus);
    manifest.durationMs = Date.now() - startedAt;
    manifest.updatedAt = nowIso();
    store.saveManifest(runId, manifest);

    send('phase', { round: roundsRun, phase: 'package', message: '压缩过程资料（最终文档单独保留）' });
    let bundlePath = '';
    try {
      bundlePath = await store.makeBundle(runId);
      const refreshed = store.readJson(runId, 'run.json');
      if (refreshed) { manifest = refreshed; }
    } catch (err) {
      send('warning', { message: '过程包压缩失败，但最终文档已保存：' + err.message });
    }

    send('run:complete', {
      status: manifest.status,
      passed,
      finalScore,
      initialScore: manifest.initialScore,
      threshold,
      rounds: manifest.rounds.map((r) => ({
        round: r.round,
        score: r.score,
        reasons: r.reasons,
        repeated: r.repeated,
        actions: r.actions,
        status: r.status
      })),
      final: {
        format: primaryFormat,
        name: path.basename(primaryPath),
        primaryPath,
        mdPath,
        chars: countChars(finalText),
        textPreview: finalText.slice(0, 1500)
      },
      bundlePath,
      title,
      dir: store.dir(runId),
      durationMs: manifest.durationMs
    });

    return { ok: true, runId, passed, finalScore, status: manifest.status };
  } catch (err) {
    const aborted = err?.code === 'ABORTED' || signal?.aborted;
    const message = aborted ? '已停止本次处理' : (err?.message || String(err));
    manifest.error = message;
    manifest.durationMs = Date.now() - startedAt;
    manifest.updatedAt = nowIso();

    if (aborted && doc && best && best.text) {
      try {
        send('phase', { round: roundsRun, phase: 'finalize', message: '已停止。正在保留当前最好的一版…' });
        const finalText = best.text;
        const finalScore = best.score;
        const title = doc.title || '未命名文档';
        const primaryFormat = primaryFormatFor(doc.ext || 'md');
        const base = safeFilename(title, 'document') + '-aidown-' + finalScore;
        const mdPath = store.runPath(runId, 'final', 'final.md');
        fs.mkdirSync(store.runPath(runId, 'final'), { recursive: true });
        fs.writeFileSync(mdPath, finalText, 'utf8');
        let primaryPath = mdPath;
        if (primaryFormat !== 'md') {
          primaryPath = store.runPath(runId, 'final', base + '.' + primaryFormat);
          await exportDocument({ text: finalText, title, format: primaryFormat, outPath: primaryPath, workDir: store.runPath(runId, 'final') });
        } else {
          primaryPath = store.runPath(runId, 'final', base + '.md');
          if (primaryPath !== mdPath) fs.copyFileSync(mdPath, primaryPath);
        }
        manifest.final = { score: finalScore, format: primaryFormat, primaryPath, mdPath, name: path.basename(primaryPath), chars: countChars(finalText) };
        manifest.finalScore = finalScore;
        manifest.passed = false;
        manifest.status = 'cancelled';
        manifest.updatedAt = nowIso();
        store.saveManifest(runId, manifest);
        let bundlePath = '';
        try {
          bundlePath = await store.makeBundle(runId);
          const refreshed = store.readJson(runId, 'run.json');
          if (refreshed) manifest = refreshed;
        } catch { /* ignore bundle errors */ }
        send('run:complete', {
          status: 'cancelled', cancelled: true, passed: false, finalScore,
          initialScore: manifest.initialScore, threshold,
          rounds: manifest.rounds.map((r) => ({ round: r.round, score: r.score, reasons: r.reasons, repeated: r.repeated, actions: r.actions, status: r.status })),
          final: { format: primaryFormat, name: path.basename(primaryPath), primaryPath, mdPath, chars: countChars(finalText), textPreview: finalText.slice(0, 1500) },
          bundlePath, title, dir: store.dir(runId), durationMs: manifest.durationMs
        });
        return { ok: true, runId, passed: false, finalScore, status: 'cancelled' };
      } catch (finalizeErr) {
        manifest.status = 'cancelled';
        manifest.error = message + '；最终稿保存失败：' + finalizeErr.message;
      }
    }

    manifest.status = aborted ? 'cancelled' : 'error';
    try { store.saveManifest(runId, manifest); } catch { /* ignore */ }
    try { appendLog('run:error', { message, aborted }); } catch { /* ignore */ }
    send('run:error', {
      message: aborted ? '已停止。已完成的部分已保存在历史记录中。' : message,
      aborted,
      status: manifest.status,
      rounds: manifest.rounds
    });
    return { ok: false, runId, error: message, status: manifest.status };
  }
}

module.exports = { runPipeline, splitForRewrite, MAX_DOC_CHARS, CHUNK_CHARS };
