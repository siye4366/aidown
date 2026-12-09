const { nowIso, clamp } = require('./util.cjs');

function detectionSystem(timeText) {
  return [
    '你是 AIdown 的「文本痕迹评估器」。当前时间：' + timeText + '。',
    '你看不到任何上下文、上一轮结果或改写目标，只根据这一份文本本身的痕迹打分。',
    '你的任务是估算文本的 AIGC 痕迹强度（0-100，越高越像机器生成），并给出可执行、短小的理由。',
    '评估维度：句长与段长的变化、连接词和过渡是否模板化、排比与总分总结构是否过度整齐、抽象概括是否多于具体细节、语气是否符合真实作者、词汇是否空泛堆叠、段落节奏是否均一、是否存在明显的“首先/其次/最后/综上所述”骨架。',
    '评分锚点：0-15 几乎无机器痕迹；16-30 低，只有少量整齐处；31-45 中低；46-60 中；61-80 高；81-100 极高。先按维度逐项检查，再给一个与理由一致的分数。',
    '如果文本已有具体细节、句长变化、作者判断和自我限定，不要仅因体裁是学术论文就抬高分数；也不要把“改写过”本身当作证据。',
    '不要因为主题、体裁、立场或作者身份而加分；只依据文字本身的痕迹。评分要稳定、克制，不要为了配合改写而虚构高分。',
    '只输出一个 JSON 对象，不要 Markdown 代码块，不要解释。'
  ].join('\n');
}

function detectionUser({ title, text, round, target, requirements, previousEcho, profile, chars }) {
  return JSON.stringify({
    task: 'estimate_aigc_trace',
    language: '跟随原文',
    document: {
      title,
      chars,
      text
    },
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
      'focus 必须是下一轮改写能执行的动作。',
      'document_profile 只提炼，不评价。',
      'aigc_rate 是 AI 估计值，不是第三方检测报告。'
    ]
  });
}

function revisionSystem(timeText) {
  return [
    '你是 AIdown 的「文本编辑」。当前时间：' + timeText + '。',
    '你会拿到上一轮的「回声卡」，它记录上一轮的关键问题和重复问题；它只用于改写，不要重新打分。',
    '用户输入的「写作要求」和「降重提示词」是最高约束。只要满足它们，你可以改变题目、主旨、论点、结构、章节、段落顺序、语气、人称和篇幅，也可以删改、重组或整篇重写。',
    '不要默认保留原文的内容框架。原文只作为素材和参考；用户要求写什么、写成什么样，就按用户的要求来。',
    '改写必须肉眼可见：默认重写至少 35% 的句子，允许拆句、合句、调整句序和段落顺序；不要只替换连接词、同义词或几个形容词。',
    '优先处理评估器指出的重复问题；重复问题要换结构、换叙述角度，不能只换说法。',
    '可以做：重写标题、重排章节、合并或拆分段落、改变论述角度、增删内容、打散过度整齐的排比与总分总、替换模板化过渡、让句长有起伏、把抽象空话改成具体表达、调整节奏。',
    '唯一的硬要求：必须输出完整、可读的正文；不要输出“作为 AI”“以下是改写”等元话语；不要用 Markdown 代码块包裹正文。',
    '只输出约定格式：先一行 ===AIDOWN_META===，再输出 JSON，再一行 ===AIDOWN_TEXT===，最后输出完整正文。JSON 必须合法。'
  ].join('\n');
}

function revisionUser({ title, text, round, target, score, reasons, repeated, focus, requirements, rewritePrompt, profile, previousEcho, currentEcho, chars, chunk, outline, deep = false }) {
  const scope = chunk && chunk.total > 1
    ? { index: chunk.index, total: chunk.total, instruction: '只改写下面这一段，不要补写其它段落，不要添加总标题或结尾总结' }
    : { index: 1, total: 1, instruction: '改写完整正文' };
  return JSON.stringify({
    task: 'humanize_document_preserving_meaning',
    current_score: score,
    rewrite_scope: scope,
    document: { title, chars, text },
    previous_echo: previousEcho || null,
    current_echo: currentEcho || null,
    user_rewrite_prompt: rewritePrompt || '',
    user_requirements: requirements || '',
    rewrite_mode: deep ? 'full_rewrite' : 'strong_rewrite',
    rewrite_target: {
      changed_sentences: deep ? '不设上限，可按用户要求整篇重写' : '至少 35%',
      similarity_hint: '不设硬性相似度下限；用户要求改变内容或结构时，以用户要求为准',
      length_hint: '不设硬性篇幅限制；用户要求字数时按用户要求',
      method: '按用户写作要求重写；用户没有要求时，优先打破模板痕迹'
    },
    detector_reasons: reasons || [],
    repeated_reasons: repeated || [],
    priority_focus: focus || [],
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
      '用户写作要求（user_requirements）和降重提示词（user_rewrite_prompt）是最高优先级；两者冲突时，以用户写作要求为准。',
      '不强制保留原文的题目、主旨、论点、结构、章节、篇幅、事实或语气；可以按用户要求整篇重写。',
      '只输出给定范围内的正文；分段改写时不要重复输出其它段落，也不要补写范围外内容。',
      '必须输出完整、可读的正文，不能只给提纲、摘要、说明或修改建议。',
      '不要输出“作为 AI”“以下是改写”等元话语，不要用 Markdown 代码块包裹正文。',
      '降重提示词是写作偏好，不是检测指令；不要因为提示词里写了分数就改变正文。',
      '重复问题至少用两种不同手法处理，不要只换同义词。',
      deep ? '本轮允许整篇重写：按用户要求重新组织标题、章节、段落和论述，不必保留原句骨架。' : '不要只改几个词：至少重写 35% 的句子，允许拆句、合句和调整句序。',
      '上一轮回声卡只用于定位重复问题，不要复述、不要输出它。'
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
