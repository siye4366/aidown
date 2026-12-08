const { TOOL_DEFINITIONS, runTool } = require('./search.cjs');

class AIClient {
  constructor(config) {
    this.config = config || {};
    this.base = String(this.config.apiBase || '').trim().replace(/\/+$/, '');
    this.apiKey = String(this.config.apiKey || '').trim();
    this.model = String(this.config.model || '').trim();
  }

  endpoint() {
    if (!this.base) throw new Error('尚未配置 API 地址');
    if (/\/chat\/completions$/i.test(this.base)) return this.base;
    return this.base + '/chat/completions';
  }

  headers() {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };
    if (this.apiKey) headers.Authorization = 'Bearer ' + this.apiKey;
    if (this.config.extraHeaders && String(this.config.extraHeaders).trim()) {
      try {
        const extra = JSON.parse(this.config.extraHeaders);
        for (const [k, v] of Object.entries(extra)) headers[k] = String(v);
      } catch {
        throw new Error('附加请求头不是合法 JSON');
      }
    }
    return headers;
  }

  async rawChat(messages, { json = false, tools = false, signal, temperature, maxTokens } = {}) {
    const body = {
      model: this.model,
      messages,
      temperature: temperature === undefined ? Number(this.config.temperature ?? 0.65) : temperature,
      max_tokens: maxTokens || Number(this.config.maxTokens || 8192),
      stream: false
    };
    if (json) body.response_format = { type: 'json_object' };
    if (tools) body.tools = TOOL_DEFINITIONS;
    const timeout = AbortSignal.timeout(240000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response;
    try {
      response = await fetch(this.endpoint(), {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: combined
      });
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'TimeoutError') {
        throw new Error('AI 请求超时或已取消');
      }
      throw new Error('无法连接 AI 接口：' + err.message);
    }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* handled below */ }
    if (!response.ok) {
      const detail = data?.error?.message || data?.message || text.slice(0, 400) || ('HTTP ' + response.status);
      const error = new Error('AI 接口错误：' + detail);
      error.status = response.status;
      error.detail = detail;
      throw error;
    }
    if (!data) throw new Error('AI 返回了无法解析的响应');
    return data;
  }

  contentOf(data) {
    const message = data?.choices?.[0]?.message;
    let content = message?.content;
    if (Array.isArray(content)) content = content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('');
    if (typeof content !== 'string') content = '';
    return { message, content: content.trim(), finish: data?.choices?.[0]?.finish_reason, usage: data?.usage };
  }

  async chat(messages, opts = {}) {
    const { onTool, onRequest, signal } = opts;
    let useJson = Boolean(opts.json);
    let useTools = Boolean(opts.tools && this.config.toolEnabled);
    let messagesNow = messages.slice();
    const collectedTools = [];
    const maxToolRounds = 4;

    for (let round = 0; round <= maxToolRounds; round += 1) {
      if (signal?.aborted) throw new Error('已停止');
      if (onRequest) onRequest({ json: useJson, tools: useTools, round });
      let data;
      try {
        data = await this.rawChat(messagesNow, { ...opts, json: useJson, tools: useTools });
      } catch (err) {
        const msg = String(err.detail || err.message || '');
        if (err.status === 400 || err.status === 422) {
          let retried = false;
          if (useJson && /response_format|json_object|json mode/i.test(msg)) {
            useJson = false; retried = true;
          }
          if (useTools && /tool|function|tool_choice/i.test(msg)) {
            useTools = false; retried = true;
          }
          if (retried) {
            round -= 1;
            continue;
          }
        }
        throw err;
      }

      const { message, content, finish, usage } = this.contentOf(data);
      const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
      if (useTools && toolCalls.length) {
        messagesNow.push({ role: 'assistant', content: content || null, tool_calls: toolCalls });
        for (const call of toolCalls.slice(0, 4)) {
          const name = call.function?.name || '';
          let args = {};
          try { args = JSON.parse(call.function?.arguments || '{}'); } catch { args = {}; }
          if (onTool) onTool({ name, args });
          let result;
          try {
            result = await runTool(name, args, { signal });
          } catch (err) {
            result = JSON.stringify({ error: err.message });
          }
          collectedTools.push({ name, args, result: result.slice(0, 2000) });
          messagesNow.push({ role: 'tool', tool_call_id: call.id, content: result.slice(0, 20000) });
        }
        continue;
      }

      return {
        text: content,
        finish,
        usage,
        toolsUsed: collectedTools,
        model: data?.model || this.model
      };
    }
    throw new Error('AI 连续调用工具次数过多，已停止本轮');
  }

  async chatJson(messages, opts = {}) {
    const result = await this.chat(messages, { ...opts, json: true });
    return { ...result, data: parseJsonLoose(result.text) };
  }

  async test() {
    const started = Date.now();
    const res = await this.chat([
      { role: 'system', content: '你是接口连通性测试助手。只输出两个汉字：在线' },
      { role: 'user', content: '测试连接。现在请回复：在线' }
    ], { json: false, tools: false, maxTokens: 20, temperature: 0 });
    return {
      ok: true,
      latency: Date.now() - started,
      model: res.model,
      reply: res.text.slice(0, 80)
    };
  }
}

function parseJsonLoose(text = '') {
  let s = String(text).trim();
  s = s.replace(/^`{3}(?:json)?\s*/i, '').replace(/\s*`{3}$/i, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('AI 没有返回可解析的 JSON');
  let candidate = s.slice(start, end + 1);
  try {
    return JSON.parse(candidate);
  } catch {
    candidate = candidate
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/\u00a0/g, ' ');
    try {
      return JSON.parse(candidate);
    } catch {
      throw new Error('AI 返回的 JSON 格式不完整，请重试本轮');
    }
  }
}

function createClient(config) {
  return new AIClient(config);
}

module.exports = { AIClient, createClient, parseJsonLoose, AIClientError: Error };
