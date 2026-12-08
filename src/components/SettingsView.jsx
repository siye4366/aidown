import React, { useEffect, useState } from 'react';
import {
  KeyRound, Globe2, Cpu, ShieldCheck, Save, PlugZap, Eye, EyeOff, Database,
  FolderOpen, Info, CheckCircle2, XCircle, Loader2, Sparkles, Server,
  SlidersHorizontal, WandSparkles, Wifi, Key, ArrowUpRight, RefreshCw, Download
} from 'lucide-react';
import { SectionLabel, Spinner } from './ui.jsx';

const EMPTY_FORM = {
  provider: 'deepseek', apiBase: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
  temperature: 0.65, maxTokens: 8192, toolEnabled: true, demoMode: false,
  extraHeaders: '', apiKey: '', clearKey: false
};

function fromSettings(s) {
  if (!s) return { ...EMPTY_FORM };
  return {
    provider: s.provider || 'deepseek',
    apiBase: s.demoMode ? '' : s.apiBase || '',
    model: s.demoMode ? 'aidown-demo' : s.model || '',
    temperature: Number(s.temperature ?? 0.65),
    maxTokens: Number(s.maxTokens ?? 8192),
    toolEnabled: Boolean(s.toolEnabled),
    demoMode: Boolean(s.demoMode),
    extraHeaders: s.extraHeaders || '',
    apiKey: '',
    clearKey: false
  };
}

function Toggle({ checked, onChange, disabled }) {
  return (
    <button
      type="button"
      className={'switch' + (checked ? ' on' : '')}
      onClick={() => !disabled && onChange(!checked)}
      role="switch"
      aria-checked={checked}
      disabled={disabled}
    >
      <span />
    </button>
  );
}

export default function SettingsView({ settings, meta, onSave, onTest, onOpenPath, onToast }) {
  const [form, setForm] = useState(() => fromSettings(settings));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [showKey, setShowKey] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);

  useEffect(() => { setForm(fromSettings(settings)); setDirty(false); }, [settings]);
  useEffect(() => {
    let live = true;
    window.aidown.checkUpdate().then((info) => { if (live) setUpdateInfo(info); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const update = (patch) => { setForm((f) => ({ ...f, ...patch })); setDirty(true); };
  const providerChanged = settings && form.provider !== settings.provider;
  const willClearKey = form.clearKey || (!form.demoMode && providerChanged && !form.apiKey && Boolean(settings?.hasKey));
  const activePreset = settings?.presets?.find((p) => p.id === form.provider);

  const choosePreset = (preset) => {
    if (preset.id === 'demo') {
      update({ provider: 'demo', demoMode: true, apiBase: '', model: 'aidown-demo', apiKey: '', clearKey: false });
    } else {
      update({ provider: preset.id, demoMode: false, apiBase: preset.apiBase, model: preset.model, apiKey: '', clearKey: false });
    }
    setTestResult(null);
  };

  const buildPatch = () => ({
    provider: form.provider,
    apiBase: form.demoMode ? '' : form.apiBase.trim(),
    model: form.demoMode ? 'aidown-demo' : form.model.trim(),
    temperature: Number(form.temperature),
    maxTokens: Math.max(1024, Math.min(64000, Number(form.maxTokens) || 8192)),
    toolEnabled: Boolean(form.toolEnabled),
    demoMode: Boolean(form.demoMode),
    extraHeaders: form.extraHeaders,
    apiKey: form.apiKey.trim() || undefined,
    clearKey: willClearKey
  });

  const handleSave = async () => {
    if (!form.demoMode && (!form.apiBase.trim() || !form.model.trim())) {
      onToast('请填写 API 地址与模型名称', 'warn');
      return;
    }
    setSaving(true);
    try {
      await onSave(buildPatch());
      setForm((f) => ({ ...f, apiKey: '', clearKey: false }));
      setDirty(false);
      onToast('设置已保存', 'success');
    } catch (err) {
      onToast(err.message || '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const checkUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const info = await window.aidown.checkUpdate();
      setUpdateInfo(info);
      if (!info.available) onToast(info.ok ? '已是最新版本' : ('检查更新失败：' + (info.error || '未知错误')), info.ok ? 'success' : 'warn');
    } catch (err) {
      onToast(err.message || '检查更新失败', 'error');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const installUpdate = async () => {
    if (!updateInfo?.available) return;
    setUpdating(true);
    try {
      await window.aidown.installUpdate();
      onToast('正在安装 v' + updateInfo.latestVersion + '，程序即将重启', 'success');
      window.setTimeout(() => window.aidown.close(), 1600);
    } catch (err) {
      onToast(err.message || '更新失败', 'error');
      setUpdating(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await onTest(buildPatch());
      setTestResult({ ok: true, ...result });
    } catch (err) {
      setTestResult({ ok: false, message: err.message || '连接失败' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="page settings-page">
      <header className="page-head">
        <div>
          <h1>模型设置</h1>
          <p>OpenAI 兼容接口。密钥仅保存在本机。</p>
        </div>
        <div className="page-head-actions">
          <span className={'settings-saved ' + (dirty ? 'dirty' : '')}>{dirty ? '有未保存的修改' : '已同步'}</span>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? <Spinner size={15} /> : <Save size={15} />} 保存设置
          </button>
        </div>
      </header>

      <div className="settings-grid">
        <section className="settings-main">
          <div className="panel">
            <SectionLabel index="01">接口</SectionLabel>
            <div className="preset-grid">
              {(settings?.presets || []).map((p) => (
                <button
                  key={p.id}
                  className={'preset-card' + (form.provider === p.id ? ' active' : '') + (p.id === 'demo' ? ' demo' : '')}
                  onClick={() => choosePreset(p)}
                >
                  <span className="preset-mark">{p.id === 'demo' ? <Sparkles size={15} /> : <Server size={15} />}</span>
                  <strong>{p.name}</strong>
                  <small>{p.id === 'demo' ? '无需 Key' : p.model}</small>
                  <span className="preset-dot" />
                </button>
              ))}
            </div>
          </div>

          <div className="panel">
            <SectionLabel index="02">参数</SectionLabel>

            {form.demoMode ? (
              <div className="demo-panel">
                <div className="demo-orbit"><WandSparkles size={24} /></div>
                <div>
                  <h3>离线演示模式</h3>
                  <p>不发送内容到网络，用本地规则模拟完整流程。</p>
                </div>
              </div>
            ) : (
              <>
                <div className="field-row two">
                  <label className="field">
                    <span>API 地址 <em>Base URL</em></span>
                    <div className="input-with-icon">
                      <Globe2 size={15} />
                      <input value={form.apiBase} onChange={(e) => update({ apiBase: e.target.value })} placeholder="https://api.example.com/v1" spellCheck={false} />
                    </div>
                    
                  </label>
                  <label className="field">
                    <span>模型名称 <em>Model</em></span>
                    <div className="input-with-icon">
                      <Cpu size={15} />
                      <input value={form.model} onChange={(e) => update({ model: e.target.value })} placeholder="deepseek-chat" spellCheck={false} />
                    </div>
                    
                  </label>
                </div>

                <label className="field">
                  <span>API Key <em>仅保存在本机</em></span>
                  <div className="input-with-icon">
                    <KeyRound size={15} />
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={form.apiKey}
                      onChange={(e) => update({ apiKey: e.target.value, clearKey: false })}
                      placeholder={settings?.hasKey && !form.clearKey ? '已保存密钥，留空则继续使用' : 'sk-…'}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    <button type="button" className="input-action" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? '隐藏密钥' : '显示密钥'}>
                      {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <div className="field-foot">
                    {settings?.hasKey && !form.clearKey ? <span className="key-saved"><ShieldCheck size={12} /> 本机已保存密钥</span> : <span>还没有保存密钥</span>}
                    {settings?.hasKey && !form.clearKey ? <button type="button" className="text-btn danger-text" onClick={() => update({ clearKey: true, apiKey: '' })}>清除密钥</button> : null}
                    {form.clearKey ? <span className="key-warn">保存后将清除旧密钥</span> : null}
                  </div>
                </label>

                <div className="test-row">
                  <button className="btn btn-dark" onClick={handleTest} disabled={testing}>
                    {testing ? <Spinner size={15} /> : <PlugZap size={15} />} 测试连接
                  </button>
                  <div className="test-result">
                    {testResult?.ok ? (
                      <span className="test-ok"><CheckCircle2 size={14} /> 连接成功 · {testResult.latency} ms · {testResult.model}</span>
                    ) : testResult && !testResult.ok ? (
                      <span className="test-bad"><XCircle size={14} /> {testResult.message}</span>
                    ) : null}
                  </div>
                </div>
              </>
            )}
          </div>

          <details className="advanced panel">
            <summary>
              <div><SlidersHorizontal size={15} /><span>高级参数</span><small>温度、输出上限、联网工具、附加请求头</small></div>
              <span className="summary-chevron">展开</span>
            </summary>
            <div className="advanced-body">
              <div className="field-row two">
                <label className="field">
                  <span>温度 <em>{Number(form.temperature).toFixed(2)}</em></span>
                  <input type="range" min="0" max="1.2" step="0.05" value={form.temperature} onChange={(e) => update({ temperature: Number(e.target.value) })} className="range" />
                  
                </label>
                <label className="field">
                  <span>单次输出上限 <em>tokens</em></span>
                  <input type="number" min="1024" max="64000" step="512" value={form.maxTokens} onChange={(e) => update({ maxTokens: Number(e.target.value) })} className="plain-input" />
                  
                </label>
              </div>
              <div className="setting-row">
                <div>
                  <span className="field-label">允许联网工具</span>
                  <p>需要接口支持 tool calls。</p>
                </div>
                <Toggle checked={form.toolEnabled} onChange={(v) => update({ toolEnabled: v })} />
              </div>
              <label className="field">
                <span>附加请求头 <em>JSON，可选</em></span>
                <textarea rows={3} value={form.extraHeaders} onChange={(e) => update({ extraHeaders: e.target.value })} placeholder={'{"HTTP-Referer": "https://example.com"}'} spellCheck={false} />
                
              </label>
            </div>
          </details>
        </section>

        <aside className="settings-side">
          <div className="panel update-card">
            <SectionLabel index="03">更新</SectionLabel>
            <div className="update-current"><span>当前版本</span><strong>v{meta?.version || '1.1.1'}</strong></div>
            <button className="btn btn-ghost sm update-check" onClick={checkUpdate} disabled={checkingUpdate || updating}>
              {checkingUpdate ? <Spinner size={13} /> : <RefreshCw size={13} />} 检查更新
            </button>
            {updateInfo ? (
              updateInfo.ok && updateInfo.available ? (
                <div className="update-found">
                  <div><strong>v{updateInfo.latestVersion}</strong><span>有新版本</span></div>
                  {updateInfo.notes ? <p>{updateInfo.notes.slice(0, 160)}</p> : null}
                  <button className="btn btn-primary sm" onClick={installUpdate} disabled={updating}>
                    {updating ? <Spinner size={13} /> : <Download size={13} />} 一键更新
                  </button>
                </div>
              ) : (
                <div className={'update-note ' + (updateInfo.ok ? 'ok' : 'warn')}>
                  {updateInfo.ok ? '已是最新版本' : (updateInfo.error || '暂时无法检查更新')}
                </div>
              )
            ) : null}
          </div>

          <div className="panel data-card">
            <SectionLabel index="04">本机数据</SectionLabel>
            <div className="data-row">
              <span>记录目录</span>
              <button className="text-btn" onClick={() => onOpenPath(meta?.runsDir)}><FolderOpen size={13} /> 打开</button>
            </div>
            <div className="data-row">
              <span>设置文件</span>
              <button className="text-btn" onClick={() => onOpenPath(meta?.settingsPath)}><FolderOpen size={13} /> 打开</button>
            </div>
            <div className="data-path" title={meta?.runsDir}>{meta?.runsDir}</div>
            <div className="about-line">AIdown v{meta?.version || '1.1.1'}</div>
          </div>
          <div className="privacy-note"><ShieldCheck size={14} /> 密钥使用 Windows DPAPI 加密，文档仅发送到你配置的接口。</div>
        </aside>
      </div>
    </div>
  );
}
