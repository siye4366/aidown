const { nowIso, clamp } = require('./util.cjs');

function detectionSystem(timeText) {
  return [
    '你是 AIdown 的「文本痕迹评估器」。当前时间：' + timeText + '。',
    '你只面对眼前这一份文本和一张可选的上一轮回声卡，不拥有任何更早的对话记忆。',
    '你的任务是估算文本的 AIGC 痕迹强度（0-100，越高越像机器生成），并给出可执行、短小的理由。',
    '评估维度：句长与段长的变化、连接词和过渡是否模板化、排比与总分总结构是否过度整齐、抽象概括是否多于具体细节、语气是否符合真实作者、词汇是否空泛堆叠、段落节奏是否均一、是否存在明显的“首先/其次/最后/综上所述”骨架。',
    '不要因为主题、体裁、立场或作者身份而加分；只依据文字本身的痕迹。评分要稳定、克制，不要为了配合改写而虚构高分。',
    '如果给了上一轮回声卡，必须逐条与新理由比对：同一底层问题（措辞可不同）算重复，在 repeated_reasons 中列出，并在 focus 中把这些重复项排在最前。',
    '只输出一个 JSON 对象，不要 Markdown 代码块，不要解释。'
  ].join('\n');
}

function detectionUser({ title, text, round, target, requirements, previousEcho, profile, chars }) {
  return JSON.stringify({
    task: 'estimate_aigc_trace',
    round,
    target_score: target,
    language: '跟随原文',
    document: {
      title,
      chars,
      text
    },
    user_requirements: requirements || '',
    previous_round_echo: previousEcho || null,
    known_profile: profile || null,
    output_schema: {
      aigc_rate: '整数 0-100',
      confidence: '整数 0-100',
      level: '低 | 中 | 高',
      summary: '一句话判断，不超过 40 字',
      reasons: [
        {
          label: '短标签，4-14 字',
          evidence: '原文中的简短证据或现象，不超过 40 字',
          severity: '1-5 的整数'
        }
      ],
      repeated_reasons: [
        {
          label: '与上一轮重复的短标签',
          from_previous: '上一轮对应标签',
          note: '为什么算重复，不超过 30 字'
        }
      ],
      focus: ['下一轮最该优先改的 1-3 个点，短句'],
      human_signals: ['文本里已经像真人写作的地方，最多 3 条'],
      document_profile: {
        genre: '文体，如议论文/报告/散文/说明文',
        tone: '语气',
        audience: '目标读者',
        core_points: ['必须保留的核心观点，最多 5 条'],
        structure: ['章节或结构骨架，最多 8 条'],
        facts_to_preserve: ['人名、数字、时间、引文、术语等不可改事实，最多 8 条'],
        language: 'zh 或 en 等'
      }
    },
    rules: [
      'reasons 给 2-5 条，按严重程度排序；不要面面俱到。',
      'repeated_reasons 只列真实重复项；没有就给空数组。',
      'focus 必须是下一轮改写能执行的动作。',
      'document_profile 只提炼，不评价。',
      'aigc_rate 是 AI 估计值，不是第三方检测报告。'
    ]
  });
}

function revisionSystem(timeText) {
  return [
    '你是 AIdown 的「克制型文本编辑」。当前时间：' + timeText + '。',
    '你只面对眼前这一份文本、原文画像和一张上一轮回声卡，不拥有任何更早的对话记忆。',
    '你的工作不是另写一篇，而是把现有文章改得更像一位具体的人在写：保留题目、主旨、事实、论点、章节、语气立场和大致篇幅。',
    '优先处理评估器指出的重复问题；重复问题要重点改，但不能为了降低痕迹而堆砌口语、错别字、无意义细节或伪造经历。',
    '可以做：打散过度整齐的排比与总分总、替换模板化过渡、让句长有起伏、把抽象空话改成原文已有的具体信息、调整段落节奏、减少机械的“首先其次最后”、让连接靠语义而不是标签。',
    '不可以做：新增原文没有的事实、数字、引文、案例、数据；改变核心观点；删除关键论证；写“作为 AI”“以下是改写”等元话语；使用 Markdown 代码块包裹正文。',
    '只输出约定格式：先一行 ===AIDOWN_META===，再输出 JSON，再一行 ===AIDOWN_TEXT===，最后输出完整正文。JSON 必须合法。'
  ].join('\n');
}

function revisionUser({ title, text, round, target, score, reasons, repeated, focus, requirements, profile, previousEcho, chars, chunk, outline }) {
  const scope = chunk && chunk.total > 1
    ? { index: chunk.index, total: chunk.total, instruction: '只改写下面这一段，不要补写其它段落，不要添加总标题或结尾总结' }
    : { index: 1, total: 1, instruction: '改写完整正文' };
  return JSON.stringify({
    task: 'humanize_document_preserving_meaning',
    round,
    target_score: target,
    current_score: score,
    rewrite_scope: scope,
    global_outline: outline || [],
    document: { title, chars, text },
    must_keep: profile || {},
    detector_reasons: reasons || [],
    repeated_reasons: repeated || [],
    priority_focus: focus || [],
    previous_round_echo: previousEcho || null,
    user_requirements: requirements || '',
    output_format: {
      meta_marker: '===AIDOWN_META===',
      meta_schema: {
        actions: ['本轮实际采取的改写动作，2-5 条，每条不超过 24 字'],
        repeated_handled: ['本轮如何重点处理重复问题，1-3 条'],
        preserved: true,
        length_note: '篇幅变化说明，不超过 30 字',
        self_check: '一句话自检：主旨与事实是否保留'
      },
      text_marker: '===AIDOWN_TEXT===',
      text: '改写后的完整正文，不要摘要，不要省略，不要代码块'
    },
    hard_rules: [
      '篇幅保持在原文的 85%-115%；原文很短时不要扩写成另一篇。',
      '只输出给定范围内的正文；分段改写时不要重复输出其它段落。',
      '保留一级/二级标题的数量和顺序；没有标题就不要硬加。',
      '保留所有人名、机构、数字、日期、引文和术语。',
      '用户要求在下方，必须遵守；若与事实冲突，以事实为先。',
      '重复问题至少用两种不同手法处理，不要只换同义词。',
      '不要输出任何解释性前言或后记。'
    ]
  });
}

function parseRevision(text = '') {
  const s = String(text).replace(/\r\n?/g, '\n').trim();
  const metaMarker = '===AIDOWN_META===';
  const textMarker = '===AIDOWN_TEXT===';
  let meta = null;
  let body = s;
  const ti = s.indexOf(textMarker);
  const mi = s.indexOf(metaMarker);
  if (ti !== -1) {
    const metaPart = mi !== -1 ? s.slice(mi + metaMarker.length, ti) : s.slice(0, ti);
    try { meta = JSON.parse(metaPart.replace(/^`{3}(?:json)?\s*/i, '').replace(/`{3}$/i, '').trim()); } catch { meta = null; }
    body = s.slice(ti + textMarker.length).trim();
  } else if (mi !== -1) {
    const rest = s.slice(mi + metaMarker.length).trim();
    const brace = rest.indexOf('{');
    const end = rest.lastIndexOf('}');
    if (brace !== -1 && end > brace) {
      try { meta = JSON.parse(rest.slice(brace, end + 1)); body = rest.slice(end + 1).trim(); } catch { /* ignore */ }
    }
  } else if (s.startsWith('{')) {
    const end = s.lastIndexOf('}');
    if (end > 0) {
      try {
        const candidate = JSON.parse(s.slice(0, end + 1));
        if (candidate.revised_text || candidate.text) {
          meta = candidate;
          body = candidate.revised_text || candidate.text;
        }
      } catch { /* ignore */ }
    }
  }
  body = body.replace(/^`{3}(?:markdown|text)?\s*/i, '').replace(/`{3}$/i, '').trim();
  return { meta: meta || {}, text: body };
}

function normalizeReasons(reasons) {
  if (!Array.isArray(reasons)) return [];
  return reasons.map((r) => {
    if (typeof r === 'string') return { label: r.slice(0, 30), evidence: '', severity: 3 };
    return {
      label: String(r?.label || r?.reason || '').slice(0, 30),
      evidence: String(r?.evidence || '').slice(0, 80),
      severity: clamp(Number(r?.severity || 3), 1, 5)
    };
  }).filter((r) => r.label);
}

function normalizeRepeated(reasons) {
  if (!Array.isArray(reasons)) return [];
  return reasons.map((r) => {
    if (typeof r === 'string') return { label: r.slice(0, 30), from_previous: '', note: '' };
    return {
      label: String(r?.label || '').slice(0, 30),
      from_previous: String(r?.from_previous || '').slice(0, 30),
      note: String(r?.note || '').slice(0, 60)
    };
  }).filter((r) => r.label);
}

function normalizeDetection(raw, { round, scoreCap } = {}) {
  const reasons = normalizeReasons(raw?.reasons);
  const repeated = normalizeRepeated(raw?.repeated_reasons);
  let score = Number(raw?.aigc_rate ?? raw?.score ?? raw?.rate);
  if (!Number.isFinite(score)) throw new Error('AI 没有给出有效的 AIGC 率');
  score = Math.round(clamp(score, 0, 100));
  if (scoreCap !== undefined) score = Math.min(score, scoreCap);
  return {
    round,
    score,
    confidence: Math.round(clamp(Number(raw?.confidence ?? 60), 0, 100)),
    level: String(raw?.level || (score >= 70 ? '高' : score >= 45 ? '中' : '低')),
    summary: String(raw?.summary || '').slice(0, 120),
    reasons,
    repeated,
    focus: Array.isArray(raw?.focus) ? raw.focus.map((x) => String(x).slice(0, 60)).slice(0, 4) : reasons.slice(0, 2).map((r) => r.label),
    humanSignals: Array.isArray(raw?.human_signals) ? raw.human_signals.map((x) => String(x).slice(0, 60)).slice(0, 3) : [],
    profile: raw?.document_profile || null,
    at: nowIso()
  };
}

function buildEcho(detection) {
  const points = [];
  for (const r of detection.reasons.slice(0, 5)) {
    if (r.label) points.push(r.label);
  }
  const repeated = detection.repeated.map((r) => r.label).filter(Boolean).slice(0, 3);
  const focus = detection.focus.filter(Boolean).slice(0, 3);
  return {
    round: detection.round,
    score: detection.score,
    points: [...new Set(points)],
    repeated: [...new Set(repeated)],
    focus: [...new Set(focus)],
    updatedAt: detection.at
  };
}

function echoToMarkdown(echo) {
  if (!echo) return '';
  const lines = [
    '# 回声卡 · 第 ' + echo.round + ' 轮',
    '',
    'AIGC 率估算：' + echo.score,
    '',
    '## 本轮关键问题',
    ...(echo.points || []).map((p) => '- ' + p),
    '',
    '## 与上一轮重复',
    ...(echo.repeated?.length ? echo.repeated.map((p) => '- ' + p) : ['- 无']),
    '',
    '## 下一轮优先',
    ...(echo.focus || []).map((p) => '- ' + p)
  ];
  return lines.join('\n') + '\n';
}

module.exports = {
  detectionSystem, detectionUser, revisionSystem, revisionUser,
  parseRevision, normalizeDetection, normalizeReasons, buildEcho, echoToMarkdown
};
