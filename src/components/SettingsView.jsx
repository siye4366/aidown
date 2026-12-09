import React, { useEffect, useState } from 'react';
import { Save, WandSparkles, FolderOpen, ShieldCheck, FileText } from 'lucide-react';
import { SectionLabel, Spinner } from './ui.jsx';

export default function SettingsView({ settings, meta, onSave, onOpenPath, onToast }) {
  const [prompt, setPrompt] = useState('');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setPrompt(settings?.rewritePrompt || '');
    setDirty(false);
  }, [settings]);

  const save = async () => {
    setSaving(true);
    try {
      await onSave({ rewritePrompt: prompt.trim() });
      setDirty(false);
      onToast('降重提示词已保存', 'success');
    } catch (err) {
      onToast(err.message || '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page settings-page settings-functional">
      <header className="page-head">
        <div>
          <h1>设置</h1>
          <p>降重提示词与本机数据。API 配置在左下角的接口卡片里。</p>
        </div>
        <div className="page-head-actions">
          <span className={'settings-saved ' + (dirty ? 'dirty' : '')}>{dirty ? '有未保存的修改' : '已同步'}</span>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? <Spinner size={15} /> : <Save size={15} />} 保存设置
          </button>
        </div>
      </header>

      <div className="settings-grid">
        <section className="settings-main">
          <div className="panel prompt-panel">
            <SectionLabel index="01">降重提示词</SectionLabel>
            <div className="prompt-intro">
              <div className="prompt-icon"><WandSparkles size={16} /></div>
              <div>
                <strong>每次改写都会带上这段要求</strong>
                <p>它会和本轮检测出的问题、重复问题、单次写作要求一起交给改写模型；检测阶段不会看到它。</p>
              </div>
            </div>
            <textarea
              className="prompt-textarea"
              rows={12}
              maxLength={4000}
              value={prompt}
              onChange={(e) => { setPrompt(e.target.value); setDirty(true); }}
              placeholder={'例如：\n- 不要用“首先/其次/最后”，不要总分总\n- 保留所有脚注、数字、人名和引文\n- 句子长短要明显错开，允许短句和停顿\n- 不要口语化，不要写“作为 AI”'}
            />
            <div className="prompt-foot">
              <span><FileText size={12} /> {prompt.length} / 4000 字</span>
              <span className="prompt-hint">留空也可以；留空时不额外注入。</span>
            </div>
          </div>

          <div className="panel settings-note">
            <strong>写作要求仍是单次设置</strong>
            <p>工作台里的「写作要求」只对当前文档生效；这里的降重提示词对所有文档生效。两者同时存在时，模型会一起遵守。</p>
          </div>
        </section>

        <aside className="settings-side">
          <div className="panel data-card">
            <SectionLabel index="02">本机数据</SectionLabel>
            <div className="data-row">
              <span>记录目录</span>
              <button className="text-btn" onClick={() => onOpenPath(meta?.runsDir)}><FolderOpen size={13} /> 打开</button>
            </div>
            <div className="data-row">
              <span>设置文件</span>
              <button className="text-btn" onClick={() => onOpenPath(meta?.settingsPath)}><FolderOpen size={13} /> 打开</button>
            </div>
            <div className="data-path" title={meta?.runsDir}>{meta?.runsDir}</div>
            <div className="about-line">AIdown v{meta?.version || '1.2.0'}</div>
          </div>
          <div className="privacy-note"><ShieldCheck size={14} /> 提示词只保存在本机 settings.json，不会单独上传。</div>
        </aside>
      </div>
    </div>
  );
}
