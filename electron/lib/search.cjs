const { decodeHtml, stripTags, normalizeText } = require('./util.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isPrivateHost(hostname = '') {
  const h = hostname.toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h === '0.0.0.0' || h === '::1' || h === '[::1]') return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  const m = h.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

function htmlToReadable(html = '') {
  return normalizeText(
    decodeHtml(
      String(html)
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    )
  );
}

function parseBing(html) {
  const results = [];
  const blocks = String(html).split(/<li class="b_algo"/i).slice(1);
  for (const raw of blocks) {
    const block = raw.slice(0, 30000);
    const link = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    let url = decodeHtml(link[1]);
    if (url.startsWith('//')) url = 'https:' + url;
    if (!/^https?:\/\//i.test(url)) continue;
    const title = stripTags(link[2]).replace(/\s+/g, ' ').trim();
    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i) || block.match(/<div class="b_caption"[^>]*>([\s\S]*?)<\/div>/i);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]).replace(/\s+/g, ' ').trim().slice(0, 360) : '';
    if (title && !results.some((r) => r.url === url)) results.push({ title, url, snippet });
    if (results.length >= 8) break;
  }
  return results;
}

function parseDuckDuckGo(html) {
  const results = [];
  const re = /<a[^>]+class="result-link"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<td[^>]*class="result-snippet"[^>]*>([\s\S]*?)<\/td>/gi;
  let m;
  while ((m = re.exec(String(html))) !== null) {
    const url = decodeHtml(m[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    results.push({
      title: stripTags(m[2]).replace(/\s+/g, ' ').trim(),
      url,
      snippet: stripTags(m[3]).replace(/\s+/g, ' ').trim().slice(0, 360)
    });
    if (results.length >= 6) break;
  }
  return results;
}

async function webSearch(query, { limit = 5, signal } = {}) {
  const q = String(query || '').trim();
  if (!q) throw new Error('搜索词为空');
  const timeout = AbortSignal.timeout(18000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let results = [];
  try {
    const url = 'https://www.bing.com/search?q=' + encodeURIComponent(q) + '&setlang=zh-Hans&count=8';
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7' },
      signal: combined
    });
    if (res.ok) results = parseBing(await res.text());
  } catch { /* try fallback */ }
  if (!results.length) {
    try {
      const url = 'https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q);
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: combined });
      if (res.ok) results = parseDuckDuckGo(await res.text());
    } catch { /* ignore */ }
  }
  return results.slice(0, limit);
}

async function fetchReadable(url, { signal, maxChars = 16000 } = {}) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('无效链接'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('只支持 http/https 链接');
  if (isPrivateHost(parsed.hostname)) throw new Error('出于安全考虑，不读取本地或内网地址');
  const timeout = AbortSignal.timeout(20000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const res = await fetch(parsed.href, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
    redirect: 'follow',
    signal: combined
  });
  if (!res.ok) throw new Error('网页返回 HTTP ' + res.status);
  const type = res.headers.get('content-type') || '';
  if (!/text|html|json|xml/i.test(type)) throw new Error('该链接不是可读文本网页');
  const raw = await res.text();
  const text = /html/i.test(type) ? htmlToReadable(raw) : normalizeText(raw);
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return {
    title: titleMatch ? stripTags(titleMatch[1]).trim() : parsed.hostname,
    url: res.url,
    text: text.slice(0, maxChars),
    truncated: text.length > maxChars
  };
}

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: '联网搜索最新信息。需要核实事实、日期、数据、引文或时事时使用。返回标题、链接和摘要。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词，尽量具体' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description: '读取一个公开网页的正文。用于打开搜索结果或已知链接。不能访问内网、localhost 或非 http(s) 地址。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '完整网页地址' }
        },
        required: ['url']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_current_time',
      description: '获取本机当前的日期、时间和时区。写作涉及“今天、今年、最近”时必须先调用。',
      parameters: { type: 'object', properties: {} }
    }
  }
];

async function runTool(name, args = {}, { signal } = {}) {
  if (name === 'web_search') {
    const results = await webSearch(args.query, { signal });
    return JSON.stringify({ query: args.query, results }, null, 2);
  }
  if (name === 'fetch_url') {
    return JSON.stringify(await fetchReadable(args.url, { signal }), null, 2);
  }
  if (name === 'get_current_time') {
    return JSON.stringify({
      iso: new Date().toISOString(),
      local: new Date().toLocaleString('zh-CN', { dateStyle: 'full', timeStyle: 'long' }),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
    }, null, 2);
  }
  return JSON.stringify({ error: '未知工具：' + name });
}

function currentTimeText() {
  return new Date().toLocaleString('zh-CN', {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    dateStyle: 'full',
    timeStyle: 'medium'
  }) + '（' + Intl.DateTimeFormat().resolvedOptions().timeZone + '）';
}

module.exports = { TOOL_DEFINITIONS, runTool, webSearch, fetchReadable, currentTimeText, isPrivateHost };
