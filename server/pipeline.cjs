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
const TOPIC_GROUPS = [
  ['结构', '骨架', '章节', '分节', '标题', '总分总', '框架', '推进'],
  ['过渡', '连接', '套话', '模板', '首先', '其次', '最后', '收束', '总结', '总结化'],
  ['抽象', '概括', '空泛', '概念', '细节', '案例', '数据', '具体'],
  ['句长', '段落', '节奏', '长短', '排比', '均一', '匀整', '起伏'],
  ['语气', '口吻', '格调', '书面', '口语', '腔'],
  ['开头', '起笔', '收尾', '结论', '结尾', '摘要'],
  ['编号', '列举', '序数', '一层', '另一层', '二是', '一是']
];

function foldLabel(value) {
  return String(value || '')
    .replace(/[\s，。；：、,.!?！？：；（）()\[\]【】"“”'']/g, '')
    .replace(/略|偏|过于|有点|稍|较|非常|明显|过度|较为|比较/g, '');
}

function topicMask(label) {
  const text = foldLabel(label);
  return TOPIC_GROUPS.map((group, index) => group.some((word) => text.includes(word)) ? index : -1).filter((x) => x >= 0);
}

function isRepeatedReason(label, previous) {
  const a = foldLabel(label);
  const b = foldLabel(previous);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  if (similarity(a, b) >= 0.42) return true;
  const ta = topicMask(a);
  const tb = topicMask(b);
  return ta.some((x) => tb.includes(x)) && similarity(a, b) >= 0.22;
}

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
  const maxRounds = clamp(Number(options.maxRounds ?? config.defaultRounds ?? 5), 1, 999);
  const requirements = String(options.requirements || '').slice(0, 8000).trim();
  const rewritePrompt = String(config.rewritePrompt || '').slice(0, 4000).trim();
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
  let noImprove = 0;
  let plateau = false;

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
    // 统一的检测调用：普通轮次与最后的终检共用
    async function detectWith(roundValue, currentText, previousEchoForThisRound, signalOverride) {
      const sig = signalOverride || signal;
      return await callWithRetry(async (attempt) => {
          checkAbort(sig);
          if (demo) {
            await sleep(520);
            return normalizeDetection(mockDetect({
              text: currentText,
              round: roundValue,
              previousEcho: previousEchoForThisRound,
              target: threshold
            }), { round: roundValue });
          }
          const messages = [
            { role: 'system', content: detectionSystem(timeText) },
            {
              role: 'user',
              content: detectionUser({
                title: doc.title,
                text: currentText,
                round: roundValue,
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
            temperature: 0,
            sig,
            onTool: ({ name, args }) => {
              send('tool', {
                round: roundValue,
                name,
                label: name === 'web_search' ? ('联网搜索：' + String(args.query || '').slice(0, 80))
                  : name === 'fetch_url' ? ('读取网页：' + String(args.url || '').slice(0, 80))
                  : '核对当前时间'
              });
            }
          });
          const normalized = normalizeDetection(result.data, { round: roundValue });
          normalized.toolsUsed = (result.toolsUsed || []).map((t) => t.name);
          normalized.model = result.model;
          return normalized;
      }, {
        signal: sig,
        onRetry: (err, attempt) => send('warning', { round: roundValue, message: '评估接口返回异常，正在第 ' + attempt + ' 次重试：' + err.message })
      });
    }

    let endRecord = null;
    function buildEndRecord(detection, roundNo, textForChars) {
      return {
        round: 'end',
        label: 'end',
        sourceRound: roundNo,
        score: detection.score,
        target: threshold,
        passed: detection.score <= threshold,
        level: detection.level,
        confidence: detection.confidence,
        summary: detection.summary,
        reasons: detection.reasons || [],
        repeated: detection.repeated || [],
        focus: detection.focus || [],
        chars: countChars(textForChars || currentText),
        at: nowIso()
      };
    }

    let cancelled = false;
    try {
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

      const textAtDetect = currentText;
      const charsBefore = countChars(textAtDetect);
      const previousEchoForThisRound = round === 1 ? seedEcho : currentEcho;
      const detection = await detectWith(round, textAtDetect, previousEchoForThisRound);
      if (previousEchoForThisRound) {
        // 检测本身是盲测，回来后再用代码和上一轮回声比对，重复项只影响改写提示
        const prevLabels = [
          ...(previousEchoForThisRound.points || []),
          ...(previousEchoForThisRound.reasons || []).map((r) => (r && (r.label || r))),
          ...(previousEchoForThisRound.repeated || []).map((r) => (r && (r.label || r.from_previous || r)))
        ].filter(Boolean);
        const repeat = (detection.reasons || []).filter((r) => r && r.label && prevLabels.some((l) => isRepeatedReason(r.label, l)));
        detection.repeated = repeat.map((r) => {
          const from = prevLabels.find((l) => isRepeatedReason(r.label, l)) || r.label;
          return { label: r.label, from_previous: String(from), note: '与上一轮同类问题' };
        }).slice(0, 4);
      } else {
        // 没有上一张回声卡时，检测结果里不允许带任何重复项（检测本身是盲测）。
        detection.repeated = [];
      }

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
        best = { score: detection.score, text: textAtDetect, round, detection };
        noImprove = 0;
      } else {
        noImprove += 1;
        // 同分时优先采用较新的改写版本；不再用篇幅/相似度限制最终选择。
        if (detection.score === best.score && round > best.round) {
          best = { score: detection.score, text: textAtDetect, round, detection };
        }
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
        chars: charsBefore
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
        charsBefore,
        charsAfter: charsBefore,
        similarity: 1,
        status: detection.score <= threshold ? 'passed' : 'detected',
        detectedAt: nowIso()
      };
      manifest.rounds = [...manifest.rounds.filter((r) => r.round !== round), roundRecord].sort((a, b) => a.round - b.round);
      manifest.updatedAt = nowIso();
      store.saveManifest(runId, manifest);

      if (detection.score <= threshold) {
        passed = true;
        endRecord = buildEndRecord(detection, round, textAtDetect);
        manifest.end = endRecord;
        manifest.passed = true;
        roundRecord.status = 'passed';
        store.saveManifest(runId, manifest);
        break;
      }

      // 连续 3 轮没有刷新最佳分，且最佳分本就很低：继续改写收益很小，保留最佳版退出。
      if (noImprove >= 3 && best && best.score <= 30) {
        plateau = true;
        finalStatus = 'plateau';
        endRecord = buildEndRecord(best.detection || detection, best.round, best.text);
        manifest.end = endRecord;
        send('warning', {
          message: '连续 3 轮没有刷新最佳分，模型估算已接近这段文本的较低区间，停止继续改写；最终交付最佳版本。'
        });
        break;
      }

      // 本轮分数比已有最佳版本差：下一轮从最佳版本继续，避免越改越差。
      if (best && detection.score > best.score + 1 && currentText !== best.text) {
        send('warning', {
          message: '本轮分数高于已有最佳版本，已回退到最佳版本继续改写，避免把稿子改坏。'
        });
        currentText = best.text;
        if (best.detection) currentEcho = buildEcho(best.detection);
      }

      const deepRewrite = noImprove >= 2;
      send('phase', {
        round,
        phase: 'revise',
        message: (deepRewrite ? '连续两轮没有进步，本轮做结构性重写：' : '按 ' + detection.reasons.length + ' 条线索重写：') + '优先处理重复问题'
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
                previousEcho: previousEchoForThisRound,
                currentEcho,
                rewritePrompt,
                chars: countChars(chunks[c]),
                chunk: { index: c + 1, total: chunks.length },
                outline: headings(currentText).slice(0, 12),
                deep: deepRewrite
              })
            }
          ];
          const result = await client.chat(messages, {
            tools: false,
            json: false,
            signal,
            temperature: deepRewrite ? 0.9 : 0.7,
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
      const wholeSimilarity = similarity(currentText, revisedText);

      if (chunks.length === 1 && wholeSimilarity > 0.965) {
        send('warning', { round, message: '改写与原文过于接近，正在做一次结构性重写。' });
        try {
          const deeper = await callWithRetry(async () => {
            if (demo) {
              await sleep(450);
              return mockRevise({ text: currentText, round, reasons: detection.reasons, repeated: detection.repeated, requirements: manifest.requirements + '\n请做结构性重写，不要只替换连接词。' });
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
                  requirements: manifest.requirements + '\n【结构性重写】上一版和原文太接近。请按用户写作要求重排标题、章节、段落和论述，可以整篇重写，不必保留原句骨架。',
                  profile,
                  previousEcho: previousEchoForThisRound,
                  currentEcho,
                  rewritePrompt,
                  chars: countChars(currentText),
                  chunk: { index: 1, total: 1 },
                  outline: headings(currentText).slice(0, 12),
                  deep: true
                })
              }
            ];
            const result = await client.chat(messages, { tools: false, json: false, signal, temperature: 0.95, maxTokens: Math.min(Number(config.maxTokens || 8192), 12000) });
            const parsed = parseRevision(result.text);
            if (!parsed.text || countChars(parsed.text) < 30) throw new Error('AI 返回的结构性重写正文为空');
            return parsed;
          }, { signal, onRetry: (err, attempt) => send('warning', { round, message: '结构性重写返回异常，正在重试：' + err.message }) });
          const deeperText = deeper.text.trim();
          const deeperSim = similarity(currentText, deeperText);
          const deeperRatio = countChars(deeperText) / Math.max(1, countChars(currentText));
          if (deeperSim < wholeSimilarity - 0.005 && deeperRatio > 0.6 && deeperRatio < 1.5) {
            revisedText = deeperText;
            if (deeper.meta) {
              revisionMeta = deeper.meta;
              mergedActions.push(...(deeper.meta.actions || []));
              mergedRepeated.push(...(deeper.meta.repeated_handled || []));
            }
          }
        } catch (err) {
          send('warning', { round, message: '结构性重写没有成功，继续使用当前版本：' + err.message });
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
    } catch (err) {
      if (!(err?.code === 'ABORTED' || signal?.aborted)) throw err;
      cancelled = true;
      send('warning', { message: '已停止，正在对最后一版补一次检测…' });
    }

    if (!endRecord) {
      send('phase', { round: roundsRun, phase: 'detect', message: '终检 · 把改完的全文再测一次' });
      const endSignal = cancelled ? new AbortController().signal : undefined;
      const endDetection = await detectWith(roundsRun + 1, currentText, currentEcho, endSignal);
      endRecord = buildEndRecord(endDetection, roundsRun + 1);
      passed = endDetection.score <= threshold;
      if (passed) manifest.passed = true;
      if (manifest.initialScore === null) manifest.initialScore = endDetection.score;
      if (!best || endDetection.score < best.score) best = { score: endDetection.score, text: currentText, round: roundsRun + 1, detection: endDetection };
      manifest.end = endRecord;
      manifest.updatedAt = nowIso();
      store.saveManifest(runId, manifest);
      send('end:detected', endRecord);
    }
    if (!passed && !plateau) finalStatus = 'max-rounds';

    if (!best) {
      best = { score: endRecord?.score ?? 100, text: currentText, round: 0, detection: null };
    }

    // 最终交付始终取“已测得的最高分版本”，而不是最后一版；避免越改越差后交付坏稿。
    if (best && (!endRecord || best.score <= endRecord.score)) {
      endRecord = buildEndRecord(best.detection || {}, best.round, best.text);
    }
    if (!endRecord) endRecord = buildEndRecord(best.detection || {}, best.round, best.text);
    const finalText = best?.text || currentText || '';
    const finalScore = best?.score ?? endRecord?.score ?? null;
    passed = finalScore !== null && finalScore <= threshold;
    manifest.passed = passed;
    if (passed) finalStatus = 'completed';

    checkAbort(signal);
    send('phase', { round: roundsRun, phase: 'finalize', message: '整理最终文档与过程包' });

    // finalText/finalScore 已在上面按最佳版本确定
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
    manifest.status = cancelled ? 'cancelled' : (passed ? 'completed' : (finalStatus === 'max-rounds' ? 'max-rounds' : finalStatus));
    manifest.end = endRecord;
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
      cancelled,
      end: endRecord,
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
