const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } = require('docx');
const { escapeHtml } = require('./util.cjs');

function cleanInline(s = '') {
  return String(s)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1');
}

function parseBlocks(text = '') {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { i += 1; continue; }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: cleanInline(heading[2]) });
      i += 1;
      continue;
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\S]*$/.test(line)) { i += 1; continue; }
    if (/^\s*>\s?/.test(line)) {
      const parts = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        parts.push(cleanInline(lines[i].replace(/^\s*>\s?/, '')));
        i += 1;
      }
      blocks.push({ type: 'quote', text: parts.join('\n') });
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(cleanInline(lines[i].replace(/^\s*[-*+]\s+/, '')));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(cleanInline(lines[i].replace(/^\s*\d+[.)]\s+/, '')));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }
    if (/^\s*`{3}/.test(line)) {
      i += 1;
      const code = [];
      while (i < lines.length && !/^\s*`{3}/.test(lines[i])) { code.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    blocks.push({ type: 'paragraph', text: cleanInline(line.trim()) });
    i += 1;
  }
  return blocks;
}

function inlineRuns(text, opts = {}) {
  const runs = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) runs.push(new TextRun({ text: text.slice(last, match.index), ...opts }));
    const token = match[0];
    if (token.startsWith('**')) runs.push(new TextRun({ text: token.slice(2, -2), bold: true, ...opts }));
    else if (token.startsWith('`')) runs.push(new TextRun({ text: token.slice(1, -1), font: 'Consolas', ...opts }));
    else runs.push(new TextRun({ text: token.slice(1, -1), italics: true, ...opts }));
    last = pattern.lastIndex;
  }
  if (last < text.length) runs.push(new TextRun({ text: text.slice(last), ...opts }));
  return runs.length ? runs : [new TextRun({ text: '', ...opts })];
}

async function makeDocx(text, title) {
  const blocks = parseBlocks(text);
  const children = [];
  for (const block of blocks) {
    if (block.type === 'heading') {
      const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
      children.push(new Paragraph({
        heading: levels[Math.min(block.level, 6) - 1],
        spacing: { before: 260, after: 140 },
        children: [new TextRun({ text: block.text, bold: true })]
      }));
    } else if (block.type === 'list') {
      for (const item of block.items) {
        children.push(new Paragraph({
          bullet: block.ordered ? undefined : { level: 0 },
          numbering: block.ordered ? { reference: 'aidown-numbering', level: 0 } : undefined,
          spacing: { after: 70 },
          children: inlineRuns(item)
        }));
      }
    } else if (block.type === 'quote') {
      children.push(new Paragraph({
        indent: { left: 420 },
        spacing: { before: 100, after: 100 },
        border: { left: { color: 'B9C7C0', space: 12, style: 'single', size: 12 } },
        children: inlineRuns(block.text, { italics: true, color: '4C5B55' })
      }));
    } else if (block.type === 'code') {
      children.push(new Paragraph({
        spacing: { before: 120, after: 120 },
        shading: { fill: 'F1F0EA' },
        children: [new TextRun({ text: block.text, font: 'Consolas', size: 18 })]
      }));
    } else {
      children.push(new Paragraph({
        spacing: { after: 160, line: 360 },
        alignment: AlignmentType.JUSTIFIED,
        children: inlineRuns(block.text)
      }));
    }
  }
  if (!children.length) {
    children.push(new Paragraph({ children: [new TextRun({ text: text || '', size: 22 })] }));
  }

  const doc = new Document({
    creator: 'AIdown',
    title: title || 'AIdown 文档',
    description: '由 AIdown 优化并导出',
    numbering: {
      config: [{
        reference: 'aidown-numbering',
        levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 420, hanging: 260 } } } }]
      }]
    },
    styles: {
      default: {
        document: {
          run: { font: 'Microsoft YaHei', size: 22, color: '1B2421' },
          paragraph: { spacing: { line: 360 } }
        }
      },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 34, bold: true, color: '182521', font: 'Microsoft YaHei' }, paragraph: { spacing: { before: 320, after: 160 } } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 28, bold: true, color: '20342D', font: 'Microsoft YaHei' }, paragraph: { spacing: { before: 260, after: 130 } } }
      ]
    },
    sections: [{
      properties: {
        page: {
          margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 }
        }
      },
      children
    }]
  });
  return Packer.toBuffer(doc);
}

function makeHtml(text, title) {
  const blocks = parseBlocks(text);
  const body = blocks.map((block) => {
    if (block.type === 'heading') return '<h' + block.level + '>' + escapeHtml(block.text) + '</h' + block.level + '>';
    if (block.type === 'list') {
      const tag = block.ordered ? 'ol' : 'ul';
      return '<' + tag + '>' + block.items.map((i) => '<li>' + escapeHtml(i) + '</li>').join('') + '</' + tag + '>';
    }
    if (block.type === 'quote') return '<blockquote>' + escapeHtml(block.text).replace(/\n/g, '<br>') + '</blockquote>';
    if (block.type === 'code') return '<pre><code>' + escapeHtml(block.text) + '</code></pre>';
    return '<p>' + escapeHtml(block.text) + '</p>';
  }).join('\n');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>' + escapeHtml(title || 'AIdown 文档') + '</title>' +
    '<style>@page{size:A4;margin:22mm 20mm}body{max-width:760px;margin:0 auto;padding:32px;font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#1b2421;line-height:1.9;font-size:15px;background:#fff}h1,h2,h3{font-family:"Songti SC","Microsoft YaHei",serif;line-height:1.45;color:#17211f}h1{font-size:28px;margin-top:1.6em}h2{font-size:22px;margin-top:1.5em}h3{font-size:18px}p{margin:0 0 1em;text-align:justify}blockquote{border-left:3px solid #2f7d69;margin:1.2em 0;padding:.6em 1.2em;background:#f4f7f4;color:#40524b}li{margin:.35em 0}pre{background:#f4f3ed;padding:1em;overflow:auto;border-radius:8px}code{font-family:Consolas,monospace}footer{margin-top:3em;padding-top:1em;border-top:1px solid #e5e1d6;color:#879189;font-size:12px}</style></head><body>' +
    body + '<footer>由 AIdown 优化 · ' + escapeHtml(new Date().toLocaleString('zh-CN')) + '</footer></body></html>';
}

function htmlToPlain(text) {
  return String(text)
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/^\s*>\s?/gm, '')
    .replace(/`{1,3}/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim();
}

function makeRtf(text, title) {
  const escapeRtf = (s) => String(s).replace(/\\/g, '\\\\').replace(/[{}]/g, (m) => '\\' + m)
    .replace(/[^\x00-\x7f]/g, (ch) => '\\u' + ch.charCodeAt(0) + '?');
  const blocks = parseBlocks(text);
  const parts = [];
  for (const block of blocks) {
    if (block.type === 'heading') {
      const size = block.level === 1 ? 36 : block.level === 2 ? 30 : 26;
      parts.push('\\par\\pard\\sa160\\sb240\\b\\fs' + size + ' ' + escapeRtf(block.text) + '\\b0\\fs24\\par');
    } else if (block.type === 'list') {
      for (const item of block.items) parts.push('\\par\\pard\\li420\\fi-220 \\u8226? ' + escapeRtf(item) + '\\par');
    } else if (block.type === 'quote') {
      parts.push('\\par\\pard\\li420\\ri420\\i ' + escapeRtf(block.text) + '\\i0\\par');
    } else {
      parts.push('\\par\\pard\\qj ' + escapeRtf(block.text) + '\\par');
    }
  }
  return '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Microsoft YaHei;}{\\f1 SimSun;}}\\viewkind4\\uc1\\f0\\fs24 ' +
    escapeRtf(title || '') + parts.join('\n') + '}';
}

function findEdge() {
  const candidates = [
    process.env.AIDOWN_EDGE,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  ].filter(Boolean);
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch { /* ignore */ }
  }
  return '';
}

async function makePdfWithEdge(html, workDir) {
  const edge = findEdge();
  if (!edge) throw new Error('PDF 导出需要本机安装 Microsoft Edge 或 Google Chrome');
  const os = require('os');
  const { execFile } = require('child_process');
  const baseDir = workDir && fs.existsSync(workDir) ? workDir : os.tmpdir();
  const tempDir = fs.mkdtempSync(path.join(baseDir, '.aidown-pdf-'));
  const input = path.join(tempDir, 'document.html');
  const output = path.join(tempDir, 'document.pdf');
  fs.writeFileSync(input, html, 'utf8');
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--test-type',
    '--no-first-run',
    '--no-default-browser-check',
    '--no-pdf-header-footer',
    '--user-data-dir=' + path.join(tempDir, 'profile'),
    '--print-to-pdf=' + output,
    pathToFileURL(input).href
  ];
  try {
    await new Promise((resolve, reject) => {
      execFile(edge, args, { timeout: 90000, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) reject(new Error('PDF 渲染失败：' + String(stderr || err.message).slice(0, 300)));
        else resolve();
      });
    });
    if (!fs.existsSync(output)) throw new Error('PDF 渲染没有生成文件');
    return fs.readFileSync(output);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function makePdf(text, title, workDir) {
  const html = makeHtml(text, title);
  fs.mkdirSync(workDir || '.', { recursive: true });
  let BrowserWindow = null;
  try {
    const electron = require('electron');
    if (electron && typeof electron.BrowserWindow === 'function' && process.versions.electron) {
      BrowserWindow = electron.BrowserWindow;
    }
  } catch { /* not running inside Electron */ }

  if (BrowserWindow) {
    const temp = path.join(workDir, '.print-' + Date.now() + '.html');
    fs.writeFileSync(temp, html, 'utf8');
    const win = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    try {
      await win.loadURL(pathToFileURL(temp).href);
      await new Promise((resolve) => setTimeout(resolve, 250));
      return await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0.6, bottom: 0.6, left: 0.55, right: 0.55 },
        preferCSSPageSize: true
      });
    } finally {
      if (!win.isDestroyed()) win.destroy();
      try { fs.unlinkSync(temp); } catch { /* ignore */ }
    }
  }
  return makePdfWithEdge(html, workDir);
}

function primaryFormatFor(ext = '') {
  if (['doc', 'docx'].includes(ext)) return 'docx';
  if (['md', 'markdown'].includes(ext)) return 'md';
  if (['html', 'htm'].includes(ext)) return 'html';
  if (['txt'].includes(ext)) return 'txt';
  if (['rtf'].includes(ext)) return 'rtf';
  return 'docx';
}

const FORMAT_LABELS = { docx: 'Word (.docx)', pdf: 'PDF (.pdf)', md: 'Markdown (.md)', html: '网页 (.html)', txt: '纯文本 (.txt)', rtf: 'RTF (.rtf)' };

async function exportDocument({ text, title, format, outPath, workDir }) {
  const fmt = format || 'docx';
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  if (fmt === 'docx') {
    fs.writeFileSync(outPath, await makeDocx(text, title));
  } else if (fmt === 'pdf') {
    fs.writeFileSync(outPath, await makePdf(text, title, workDir || path.dirname(outPath)));
  } else if (fmt === 'html') {
    fs.writeFileSync(outPath, makeHtml(text, title), 'utf8');
  } else if (fmt === 'txt') {
    fs.writeFileSync(outPath, htmlToPlain(text), 'utf8');
  } else if (fmt === 'md') {
    fs.writeFileSync(outPath, String(text), 'utf8');
  } else if (fmt === 'rtf') {
    fs.writeFileSync(outPath, makeRtf(text, title), 'utf8');
  } else {
    throw new Error('不支持的导出格式：' + fmt);
  }
  return outPath;
}

module.exports = { exportDocument, primaryFormatFor, FORMAT_LABELS, makeDocx, makeHtml, makePdf, parseBlocks };
