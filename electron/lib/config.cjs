const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

const DEFAULTS = {
  provider: 'deepseek',
  apiBase: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  temperature: 0.65,
  maxTokens: 8192,
  toolEnabled: true,
  demoMode: false,
  defaultThreshold: 65,
  defaultRounds: 5,
  extraHeaders: '',
  keepHistory: true
};

const PRESETS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    apiBase: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    hint: '性价比高，中文改写稳定'
  },
  {
    id: 'openai',
    name: 'OpenAI',
    apiBase: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    hint: '兼容 OpenAI Chat Completions'
  },
  {
    id: 'moonshot',
    name: 'Moonshot',
    apiBase: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    hint: '月之暗面，中文长文友好'
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    apiBase: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    hint: '国内直连，速度快'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    apiBase: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    hint: '一个 Key 调用多种模型'
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    apiBase: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-72B-Instruct',
    hint: '国产模型聚合'
  },
  {
    id: 'demo',
    name: '离线演示',
    apiBase: '',
    model: 'aidown-demo',
    hint: '无需 API Key，用于体验完整流程'
  }
];

class ConfigStore {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'settings.json');
    this.data = { ...DEFAULTS };
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = { ...DEFAULTS, ...parsed };
    } catch {
      this.data = { ...DEFAULTS };
    }
  }

  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
  }

  publicSettings() {
    return {
      ...this.data,
      apiKeyEnc: undefined,
      hasKey: Boolean(this.data.apiKeyEnc),
      apiKeyMasked: this.data.apiKeyEnc ? '••••••••••••' : '',
      presets: PRESETS,
      settingsPath: this.file
    };
  }

  runtimeSettings() {
    let apiKey = '';
    if (this.data.apiKeyEnc) {
      try {
        const buf = Buffer.from(this.data.apiKeyEnc, 'base64');
        apiKey = safeStorage.decryptString(buf);
      } catch {
        apiKey = '';
      }
    }
    return { ...this.data, apiKey };
  }

  save(patch = {}) {
    const allowed = [
      'provider', 'apiBase', 'model', 'temperature', 'maxTokens', 'toolEnabled',
      'demoMode', 'defaultThreshold', 'defaultRounds', 'extraHeaders', 'keepHistory'
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) this.data[key] = patch[key];
    }
    if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统无法安全保存密钥，请检查系统凭据服务。');
      }
      this.data.apiKeyEnc = safeStorage.encryptString(patch.apiKey.trim()).toString('base64');
    }
    if (patch.clearKey) this.data.apiKeyEnc = '';
    this.persist();
    return this.publicSettings();
  }
}

module.exports = { ConfigStore, PRESETS, DEFAULTS };
