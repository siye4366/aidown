const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { decodeHtml, stripTags, normalizeText, countChars, countWords, headings, titleFromFilename } = require('./util.cjs');

const ACCEPT_EXTENSIONS = [
  'docx', 'doc', 'pdf', 'txt', 'md', 'markdown', 'html', 'htm', 'rtf', 'odt',
  'epub', 'xlsx', 'xls', 'csv', 'pptx', 'json'
];

const KIND_LABELS = {
  docx: 'Word 文档', doc: 'Word 文档', pdf: 'PDF 文档', txt: '纯文本',
  md: 'Markdown', markdown: 'Markdown', html: '网页', htm: '网页',
  rtf: 'RTF 文档', odt: 'OpenDocument', epub: '电子书', xlsx: '表格',
  xls: '表格', csv: '表格', pptx: '演示文稿', json: 'JSON'
};

function extOf(filePath = '') {
  return path.extname(String(filePath)).replace('.', '').toLowerCase();
}

function kindOf(filePath = '') {
  const ext = extOf(filePath);
  return KIND_LABELS[ext] || (ext ? ext.toUpperCase() + ' 文件' : '文档');
}

function htmlToMarkdown(html = '') {
  let s = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<sup[^>]*>([\s\S]*?)<\/sup>/gi, '^$1')
    .replace(/<sub[^>]*>([\s\S]*?)<\/sub>/gi, '_$1');

  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => {
    return '\n\n' + '#'.repeat(Number(level)) + ' ' + stripTags(inner).replace(/\s+/g, ' ').trim() + '\n\n';
  });
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => '\n- ' + stripTags(inner).replace(/\s+/g, ' ').trim());
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => '\n\n> ' + stripTags(inner).replace(/\s+/g, ' ').trim() + '\n\n');
  s = s.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, inner) => {
    const cells = [...inner.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map((m) => stripTags(m[1]).replace(/\s+/g, ' ').trim());
    return cells.length ? '\n| ' + cells.join(' | ') + ' |' : '';
  });
  s = s.replace(/<(p|div|section|article|table)[^>]*>/gi, '\n\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/?(strong|b|em|i|u|span|a|ul|ol|figure|figcaption)[^>]*>/gi, '');
  s = stripTags(s);
  return normalizeText(s)
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n');
}

async function extractDocx(filePath) {
  const mammoth = require('mammoth');
  const result = await mammoth.convertToHtml({ path: filePath }, {
    styleMap: [
      "p[style-name='Title'] => h1:fresh",
      "p[style-name='Heading 1'] => h1:fresh",
      "p[style-name='Heading 2'] => h2:fresh",
      "p[style-name='Heading 3'] => h3:fresh",
      "p[style-name='标题 1'] => h1:fresh",
      "p[style-name='标题 2'] => h2:fresh",
      "p[style-name='标题 3'] => h3:fresh"
    ]
  });
  return {
    text: htmlToMarkdown(result.value),
    warnings: (result.messages || []).filter((m) => m.type === 'warning').slice(0, 4).map((m) => m.message)
  };
}

function rtfToText(rtf = '') {
  let s = String(rtf);
  s = s.replace(/\\'([0-9a-f]{2})/gi, (_, hex) => {
    const code = parseInt(hex, 16);
    return code >= 32 ? String.fromCharCode(code) : '';
  });
  s = s.replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(Number(n) < 0 ? Number(n) + 65536 : Number(n)));
  s = s.replace(/\\par[d]?/gi, '\n');
  s = s.replace(/\\line/gi, '\n');
  s = s.replace(/\\tab/gi, '\t');
  s = s.replace(/\\[a-z]+-?\d*\s?/gi, '');
  s = s.replace(/[{}]/g, '');
  s = s.replace(/\\\*/g, '');
  return normalizeText(decodeHtml(s));
}

async function extractOdt(filePath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const entry = zip.file('content.xml');
  if (!entry) throw new Error('ODT 中未找到正文内容');
  const xml = await entry.async('string');
  const withBreaks = xml
    .replace(/<text:h[^>]*>/gi, '\n\n## ')
    .replace(/<text:p[^>]*>/gi, '\n\n')
    .replace(/<text:line-break\s*\/>/gi, '\n')
    .replace(/<text:tab\s*\/>/gi, '\t');
  return normalizeText(stripTags(withBreaks));
}

async function extractEpub(filePath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const files = Object.keys(zip.files)
    .filter((name) => /\.(x?html?|xhtml)$/i.test(name) && !/nav|toc/i.test(name))
    .sort();
  const parts = [];
  for (const name of files.slice(0, 60)) {
    const html = await zip.file(name).async('string');
    const text = htmlToMarkdown(html);
    if (text && text.length > 60) parts.push(text);
  }
  return { text: normalizeText(parts.join('\n\n')), warnings: [] };
}

async function extractPptx(filePath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const slides = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(a.match(/\d+/)?.[0] || 0) - Number(b.match(/\d+/)?.[0] || 0));
  const parts = [];
  for (const name of slides) {
    const xml = await zip.file(name).async('string');
    const texts = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeHtml(m[1]));
    if (texts.length) parts.push('## 第 ' + (parts.length + 1) + ' 页\n\n' + texts.join('\n'));
  }
  return { text: normalizeText(parts.join('\n\n')), warnings: [] };
}

function extractSpreadsheet(filePath) {
  const XLSX = require('xlsx');
  const workbook = XLSX.readFile(filePath, { cellText: true, cellDates: true });
  const parts = [];
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
    if (csv.trim()) parts.push('## ' + name + '\n\n' + csv.trim());
  }
  return { text: normalizeText(parts.join('\n\n')), warnings: ['表格按工作表转为文本处理，复杂公式与图表不支持。'] };
}

async function extractFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) throw new Error('文件不存在或无法访问');
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error('请选择一个文件');
  if (stat.size > 40 * 1024 * 1024) throw new Error('文件超过 40 MB，暂不支持');

  const ext = extOf(filePath);
  if (!ACCEPT_EXTENSIONS.includes(ext)) {
    throw new Error('暂不支持 .' + ext + ' 格式。支持：' + ACCEPT_EXTENSIONS.map((e) => '.' + e).join('、'));
  }

  let text = '';
  let warnings = [];

  if (ext === 'docx') {
    const out = await extractDocx(filePath);
    text = out.text;
    warnings = out.warnings;
  } else if (ext === 'doc') {
    const WordExtractor = require('word-extractor');
    const extractor = new WordExtractor();
    const doc = await extractor.extract(filePath);
    text = normalizeText([doc.getBody(), doc.getHeaders?.(), doc.getFootnotes?.()].filter(Boolean).join('\n\n'));
    warnings = ['旧版 .doc 仅提取正文文本，复杂排版可能丢失。'];
  } else if (ext === 'pdf') {
    const pdfParse = require('pdf-parse/lib/pdf-parse.js');
    const data = await pdfParse(fs.readFileSync(filePath));
    text = normalizeText(data.text);
    warnings = data.text && data.text.length < 200 ? ['PDF 可能是扫描件，提取到的文字较少。'] : [];
  } else if (['txt', 'md', 'markdown', 'json', 'csv'].includes(ext)) {
    text = fs.readFileSync(filePath, 'utf8');
    if (ext === 'json') {
      try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* keep */ }
    }
    if (ext === 'csv') {
      text = '## CSV 数据\n\n' + text;
      warnings = ['CSV 以纯文本表格处理。'];
    }
    text = normalizeText(text);
  } else if (['html', 'htm'].includes(ext)) {
    text = htmlToMarkdown(fs.readFileSync(filePath, 'utf8'));
  } else if (ext === 'rtf') {
    text = rtfToText(fs.readFileSync(filePath, 'utf8'));
  } else if (ext === 'odt') {
    text = await extractOdt(filePath);
    warnings = ['ODT 仅提取正文文本，图片与复杂样式不保留。'];
  } else if (ext === 'epub') {
    const out = await extractEpub(filePath);
    text = out.text;
    warnings = out.warnings;
  } else if (ext === 'xlsx' || ext === 'xls') {
    const out = extractSpreadsheet(filePath);
    text = out.text;
    warnings = out.warnings;
  } else if (ext === 'pptx') {
    text = await extractPptx(filePath);
    warnings = ['PPTX 按页提取文本框文字，版式与图片不保留。'];
  }

  text = normalizeText(text);
  if (!text || countChars(text) < 20) {
    throw new Error('未能从这个文件中提取到足够的文字。若是扫描版 PDF，请先做 OCR。');
  }

  return {
    path: filePath,
    name: path.basename(filePath),
    title: titleFromFilename(path.basename(filePath)),
    ext,
    kind: kindOf(filePath),
    size: stat.size,
    chars: countChars(text),
    words: countWords(text),
    headings: headings(text),
    text,
    warnings
  };
}

function publicFileInfo(info) {
  return {
    path: info.path,
    name: info.name,
    title: info.title,
    ext: info.ext,
    kind: info.kind,
    size: info.size,
    chars: info.chars,
    words: info.words,
    headings: info.headings,
    warnings: info.warnings,
    preview: info.text.slice(0, 900)
  };
}

module.exports = {
  ACCEPT_EXTENSIONS,
  KIND_LABELS,
  FILE_FILTERS: [
    { name: '文档', extensions: ACCEPT_EXTENSIONS },
    { name: '所有文件', extensions: ['*'] }
  ],
  extOf,
  kindOf,
  extractFile,
  publicFileInfo,
  htmlToMarkdown,
  rtfToText
};
