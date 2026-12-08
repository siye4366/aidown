const path = require('path');

function nowIso() {
  return new Date().toISOString();
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function safeFilename(name, fallback = 'document') {
  const base = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  return (base || fallback).slice(0, 80);
}

function safeId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return [
    d.getFullYear(),
    pad(d.getMonth() + 1),
    pad(d.getDate())
  ].join('-') + '-' + [
    pad(d.getHours()),
    pad(d.getMinutes()),
    pad(d.getSeconds())
  ].join('') + '-' + Math.random().toString(36).slice(2, 7);
}

function decodeHtml(s = '') {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–');
}

function stripTags(html = '') {
  return decodeHtml(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  );
}

function normalizeText(text = '') {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

function countChars(text = '') {
  return String(text).replace(/\s/g, '').length;
}

function countWords(text = '') {
  const s = String(text);
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (s.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || []).length;
  return cjk + latin;
}

function bigrams(text = '') {
  const clean = String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const set = new Set();
  for (let i = 0; i < clean.length - 1; i += 1) set.add(clean.slice(i, i + 2));
  return set;
}

function similarity(a = '', b = '') {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let overlap = 0;
  for (const item of A) if (B.has(item)) overlap += 1;
  return (2 * overlap) / (A.size + B.size);
}

function headings(text = '') {
  const lines = String(text).split(/\n/);
  const out = [];
  for (const line of lines) {
    const m = line.match(/^\s{0,3}#{1,4}\s+(.+)$/);
    if (m) out.push(m[1].trim());
    if (out.length >= 8) break;
  }
  return out;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const sec = Math.round(ms / 1000);
  if (sec < 60) return sec + ' 秒';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m + ' 分 ' + s + ' 秒';
}

function titleFromFilename(name = '') {
  return String(name).replace(/\.[^.]+$/, '').trim() || '未命名文档';
}

function escapeHtml(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateMiddle(text, max = 3000) {
  const s = String(text);
  if (s.length <= max) return s;
  const head = Math.floor(max * 0.6);
  const tail = max - head;
  return s.slice(0, head) + '\n\n……（中间省略）……\n\n' + s.slice(-tail);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  nowIso, clamp, safeFilename, safeId, decodeHtml, stripTags, normalizeText,
  countChars, countWords, bigrams, similarity, headings, formatDuration,
  titleFromFilename, escapeHtml, truncateMiddle, sleep
};
