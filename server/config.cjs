const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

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
  rewritePrompt: '',
  keepHistory: true
};

const PRESETS = [
  { id: 'deepseek', name: 'DeepSeek', apiBase: 'https://api.deepseek.com/v1', model: 'deepseek-chat', hint: '性价比高，中文改写稳定' },
  { id: 'openai', name: 'OpenAI', apiBase: 'https://api.openai.com/v1', model: 'gpt-4o-mini', hint: '兼容 OpenAI Chat Completions' },
  { id: 'moonshot', name: 'Moonshot', apiBase: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k', hint: '月之暗面，中文长文友好' },
  { id: 'zhipu', name: '智谱 GLM', apiBase: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', hint: '国内直连，速度快' },
  { id: 'openrouter', name: 'OpenRouter', apiBase: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini', hint: '一个 Key 调用多种模型' },
  { id: 'siliconflow', name: '硅基流动', apiBase: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct', hint: '国产模型聚合' },
  { id: 'custom', name: '自定义接口', apiBase: '', model: '', hint: '任意 OpenAI 兼容地址' },
  { id: 'demo', name: '离线演示', apiBase: '', model: 'aidown-demo', hint: '无需 API Key，用于体验完整流程' }
];

function writable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.write-test-' + process.pid);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function defaultDataRoot() {
  if (process.env.AIDOWN_DATA_DIR) {
    fs.mkdirSync(process.env.AIDOWN_DATA_DIR, { recursive: true });
    return process.env.AIDOWN_DATA_DIR;
  }
  const appRoot = path.resolve(__dirname, '..');
  const candidates = [
    path.join(appRoot, 'data'),
    path.join(process.env.APPDATA || os.homedir(), 'aidown'),
    path.join(os.tmpdir(), 'aidown-data')
  ];
  for (const dir of candidates) {
    if (writable(dir)) return dir;
  }
  return candidates[candidates.length - 1];
}

class ConfigStore {
  constructor(root = defaultDataRoot()) {
    this.root = root;
    this.file = path.join(root, 'settings.json');
    this.keyFile = path.join(root, '.legacy-key');
    this.data = { ...DEFAULTS };
    fs.mkdirSync(root, { recursive: true });
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { ...DEFAULTS, ...parsed };
    } catch {
      this.data = { ...DEFAULTS };
    }
  }

  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 });
  }

  protect(secret) {
    const script = [
      'Add-Type -AssemblyName System.Security;',
      '$b=[Text.Encoding]::UTF8.GetBytes($env:AIDOWN_SECRET);',
      '$p=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);',
      '[Convert]::ToBase64String($p)'
    ].join(' ');
    try {
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, AIDOWN_SECRET: secret },
        encoding: 'utf8', windowsHide: true, timeout: 15000
      }).trim();
      if (out) return 'dpapi:' + out;
    } catch { /* fallback below */ }
    return this.protectAes(secret);
  }

  unprotect(stored) {
    if (!stored) return '';
    if (String(stored).startsWith('dpapi:')) {
      const data = String(stored).slice(6);
      const script = [
        'Add-Type -AssemblyName System.Security;',
        '$b=[Convert]::FromBase64String($env:AIDOWN_SECRET);',
        '$p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);',
        '[Text.Encoding]::UTF8.GetString($p)'
      ].join(' ');
      try {
        return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
          env: { ...process.env, AIDOWN_SECRET: data },
          encoding: 'utf8', windowsHide: true, timeout: 15000
        }).trim();
      } catch {
        return '';
      }
    }
    if (String(stored).startsWith('aes:')) return this.unprotectAes(stored);
    return '';
  }

  aesKey() {
    try {
      return fs.readFileSync(this.keyFile);
    } catch {
      const key = crypto.randomBytes(32);
      fs.mkdirSync(this.root, { recursive: true });
      fs.writeFileSync(this.keyFile, key, { mode: 0o600 });
      return key;
    }
  }

  protectAes(secret) {
    const key = this.aesKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return 'aes:' + Buffer.concat([iv, tag, enc]).toString('base64');
  }

  unprotectAes(stored) {
    try {
      const raw = Buffer.from(String(stored).slice(4), 'base64');
      const key = this.aesKey();
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const enc = raw.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    } catch {
      return '';
    }
  }

  publicSettings() {
    return {
      ...this.data,
      apiKeyEnc: undefined,
      hasKey: Boolean(this.data.apiKeyEnc),
      apiKeyMasked: this.data.apiKeyEnc ? '••••••••••••' : '',
      presets: PRESETS,
      settingsPath: this.file,
      encryption: String(this.data.apiKeyEnc || '').startsWith('dpapi:') ? 'Windows DPAPI' : '本机 AES-256'
    };
  }

  runtimeSettings() {
    return {
      ...this.data,
      apiKey: this.unprotect(this.data.apiKeyEnc)
    };
  }

  save(patch = {}) {
    const allowed = [
      'provider', 'apiBase', 'model', 'temperature', 'maxTokens', 'toolEnabled',
      'demoMode', 'defaultThreshold', 'defaultRounds', 'extraHeaders', 'rewritePrompt', 'keepHistory'
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) this.data[key] = patch[key];
    }
    if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      this.data.apiKeyEnc = this.protect(patch.apiKey.trim());
    }
    if (patch.clearKey) this.data.apiKeyEnc = '';
    this.persist();
    return this.publicSettings();
  }
}

module.exports = { ConfigStore, PRESETS, DEFAULTS, defaultDataRoot };
