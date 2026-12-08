const { countChars, countWords, headings, clamp } = require('./util.cjs');

const CONNECTORS = ['首先', '其次', '再次', '最后', '综上所述', '总而言之', '值得注意的是', '不难发现', '与此同时', '总而言之', '由此可见', '换句话说'];
const ABSTRACT = ['重要意义', '重要作用', '深远影响', '不断发展', '日益增长', '有效提升', '全面推进', '充分发挥', '有机结合', '相互促进'];

function countHits(text, words) {
  return words.reduce((n, w) => n + (String(text).split(w).length - 1), 0);
}

function paragraphStats(text) {
  const paragraphs = String(text).split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p.length > 20);
  if (!paragraphs.length) return { uniform: false, avg: 0, count: 0 };
  const lens = paragraphs.map((p) => countChars(p));
  const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
  const variance = lens.reduce((a, b) => a + (b - avg) ** 2, 0) / lens.length;
  return { uniform: paragraphs.length >= 3 && Math.sqrt(variance) / Math.max(1, avg) < 0.28, avg, count: paragraphs.length };
}

function mockDetect({ text, round = 1, previousEcho = null, target = 65 }) {
  const connectors = countHits(text, CONNECTORS);
  const abstract = countHits(text, ABSTRACT);
  const ps = paragraphStats(text);
  const reasons = [];
  if (ps.uniform) reasons.push({ label: '段落长度过于整齐', evidence: '各段字数接近，缺少自然的长短错落', severity: 4 });
  if (connectors >= 2) reasons.push({ label: '模板化过渡词偏多', evidence: '出现“首先 / 其次 / 综上所述”等路标词', severity: 4 });
  if (abstract >= 2) reasons.push({ label: '抽象概括多于具体细节', evidence: '“重要意义 / 有效提升”等空泛表达较集中', severity: 3 });
  const sentences = String(text).split(/[。！？.!?]/).map((s) => s.trim()).filter((s) => s.length > 4);
  if (sentences.length >= 5) {
    const lens = sentences.map((s) => countChars(s));
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    const sd = Math.sqrt(lens.reduce((a, b) => a + (b - avg) ** 2, 0) / lens.length);
    if (sd / Math.max(1, avg) < 0.38) reasons.push({ label: '句长起伏不足', evidence: '多数句子长度相近，节奏偏机械', severity: 3 });
  }
  if (reasons.length < 2) reasons.push({ label: '语气过于平稳', evidence: '缺少作者自己的停顿、判断和取舍', severity: 2 });
  if (reasons.length < 2) reasons.push({ label: '收束方式偏套路', evidence: '结尾以概括和展望收束，缺少具体落点', severity: 2 });

  const previousPoints = Array.isArray(previousEcho?.points) ? previousEcho.points : [];
  const repeated = reasons
    .filter((r) => previousPoints.some((p) => p.includes(r.label.slice(0, 4)) || r.label.includes(String(p).slice(0, 4))))
    .map((r) => ({ label: r.label, from_previous: r.label, note: '与上一轮属于同一底层问题' }))
    .slice(0, 3);
  if (round >= 2 && !repeated.length && previousPoints.length) {
    repeated.push({ label: reasons[0].label, from_previous: previousPoints[0], note: '同类痕迹再次出现' });
  }

  const base = 87 - (round - 1) * 11;
  const chars = countChars(text);
  const adjustment = chars > 12000 ? 2 : chars < 300 ? 2 : 0;
  const score = Math.round(clamp(base + adjustment + (ps.uniform ? 1 : 0), 18, 96));
  const level = score >= 70 ? '高' : score >= 45 ? '中' : '低';
  const lines = String(text).split(/\n/).map((l) => l.replace(/^#{1,4}\s*/, '').trim()).filter(Boolean);
  const profile = {
    genre: '通用文档',
    tone: '平稳、说明性',
    audience: '普通读者',
    core_points: lines.slice(0, 4).map((l) => l.slice(0, 50)),
    structure: headings(text).length ? headings(text) : lines.filter((l) => l.length < 30).slice(0, 6),
    facts_to_preserve: [...new Set((text.match(/\d+(?:\.\d+)?%?/g) || []).slice(0, 6))],
    language: /[\u4e00-\u9fff]/.test(text) ? 'zh' : 'en'
  };

  return {
    aigc_rate: score,
    confidence: 72,
    level,
    summary: '文本整体清晰，但节奏与过渡仍偏整齐，像一份被反复润色过的说明。',
    reasons: reasons.slice(0, 5),
    repeated_reasons: repeated,
    focus: [...new Set([...repeated.map((r) => '重点改：' + r.label), ...reasons.slice(0, 2).map((r) => r.label)])].slice(0, 3),
    human_signals: ['主题集中', '核心信息完整'],
    document_profile: profile
  };
}

function replaceTemplates(text) {
  let s = text;
  const map = [
    ['首先，', '起先，'], ['首先', '一开始'], ['其次，', '再往下，'], ['其次', '接着'],
    ['最后，', '末了，'], ['最后', '到最后'], ['综上所述，', '把这些放在一起看，'], ['综上所述', '合起来看'],
    ['总而言之，', '说到底，'], ['总而言之', '说到底'], ['值得注意的是，', '这里要留意的是，'],
    ['值得注意的是', '这里要留意'], ['由此可见，', '这样看下来，'], ['由此可见', '这样看下来'],
    ['与此同时，', '也是在这时，'], ['换句话说，', '换个说法，'], ['不难发现，', '看得出来，'],
    ['随着社会的不断发展，', '这些年里，'], ['随着时代的发展，', '这些年里，'],
    ['具有重要的意义', '有它实在的分量'], ['具有重要作用', '确实派得上用场'],
    ['产生深远影响', '留下的影响并不轻'], ['有效提升', '确实抬高了一些'],
    ['全面推进', '一步步往前推'], ['充分发挥', '把该用的地方用起来']
  ];
  for (const [from, to] of map) s = s.split(from).join(to);
  return s;
}

function varySentences(text) {
  const lines = String(text).split(/\n/);
  return lines.map((line) => {
    if (/^\s*#{1,6}\s/.test(line) || line.length < 80) return line;
    const parts = line.split(/(?<=[。！？])/).filter(Boolean);
    if (parts.length < 3) return line;
    return parts.map((p, i) => {
      if (i === 0 || i === parts.length - 1) return p;
      if (p.length > 28 && i % 2 === 0) return p.replace('，', '。');
      if (i % 3 === 1) return p.replace(/^(.{4,10})，/, '$1——');
      return p;
    }).join('');
  }).join('\n');
}

function mockRevise({ text, round = 1, reasons = [], repeated = [], requirements = '' }) {
  const originalLen = countChars(text);
  let next = replaceTemplates(text);
  next = varySentences(next);
  if (round >= 2) {
    next = next.split('\n\n').map((p, i) => {
      if (i % 3 !== 1 || p.length < 40) return p;
      return p.replace(/。([^。]{6,18})。/g, '。$1。');
    }).join('\n\n');
  }
  if (requirements && /保留|不要/.test(requirements)) {
    // Demo 模式不改动硬性约束，保持文本完整。
  }
  if (countChars(next) < originalLen * 0.9) next = text;
  const actions = [
    '替换模板化过渡词',
    '打散过于均齐的句长',
    '让段落长短错落'
  ];
  if (repeated.length) actions.unshift('重点处理重复问题：' + repeated[0].label);
  actions.push('核对核心事实与篇幅');
  return {
    text: next.trim(),
    meta: {
      actions: [...new Set(actions)].slice(0, 5),
      repeated_handled: repeated.map((r) => r.label + '：换用不同手法处理').slice(0, 3),
      preserved: true,
      length_note: '篇幅与原文接近',
      self_check: '主旨、事实和章节结构均已保留'
    }
  };
}

async function mockTest() {
  await new Promise((resolve) => setTimeout(resolve, 550));
  return { ok: true, latency: 550, model: 'aidown-demo', reply: '演示模式运行正常' };
}

module.exports = { mockDetect, mockRevise, mockTest };
