import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  UploadCloud, FileText, X, SlidersHorizontal, Minus, Plus, Play, Square,
  AlertTriangle, ArrowRight, ShieldCheck, WifiOff, Settings2, ChevronRight,
  CloudOff, Link2
} from 'lucide-react';
import { SectionLabel, Spinner, FileGlyph } from './ui.jsx';
import RunPanel from './RunPanel.jsx';
import { formatChars } from '../lib/format.js';

const ACCEPT = '.docx,.doc,.pdf,.txt,.md,.markdown,.html,.htm,.rtf,.odt,.epub,.xlsx,.xls,.csv,.pptx,.json';

export default function Workbench({
  file, fileLoading, onPick, onPickPath, onDropFile, onClearFile,
  threshold, setThreshold, rounds, setRounds, requirements, setRequirements,
  settings, onOpenSettings, onEnableDemo,
  run, onStart, onStop, onNewWork, onClearCarryover, carryover,
  onOpenFinal, onReveal, onSaveAs, onSaveBundle, onGoHistory
}) {
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const localApi = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(settings?.apiBase || '');
  const needsApi = settings && !settings.demoMode && !settings.hasKey && !localApi;
  const running = run?.status === 'running' || run?.status === 'starting';
  const tooLong = file && file.chars > 60000;
  const providerName = settings?.demoMode ? '离线演示' : (settings?.presets?.find((p) => p.id === settings.provider)?.name || '自定义接口');
  const headings = useMemo(() => (file?.headings || []).slice(0, 3), [file]);

  // 拖到窗口任意位置都算“指定这个文件”
  useEffect(() => {
    let depth = 0;
    const onDragEnter = (e) => { e.preventDefault(); depth += 1; setDragging(true); };
    const onDragOver = (e) => { e.preventDefault(); };
    const onDragLeave = (e) => { e.preventDefault(); depth = Math.max(0, depth - 1); if (depth === 0) setDragging(false); };
    const onDropWindow = (e) => { e.preventDefault(); depth = 0; handleDrop(e); };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDropWindow);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDropWindow);
    };
  }, [running, onPickPath, onDropFile]);

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setDragging(false);
    if (running) return;
    const dropped = e.dataTransfer.files?.[0];
    if (!dropped) return;
    const p = window.aidown.pathForFile(dropped);
    if (p) await onPickPath(p);
    else if (window.aidown.inspectDroppedFile) await onDropFile(dropped);
  };

  return (
    <div className="page workbench">
      {needsApi ? (
        <div className="connect-strip">
          <span className="connect-icon"><CloudOff size={16} /></span>
          <strong>未连接 AI 模型</strong>
          <div className="connect-actions">
            <button className="btn btn-ghost sm" onClick={onEnableDemo}>离线演示</button>
            <button className="btn btn-primary sm" onClick={onOpenSettings}>去设置 <ChevronRight size={13} /></button>
          </div>
        </div>
      ) : null}

      <header className="workbench-head">
        <div>
          <h1>把 AI 的痕迹，慢慢放下来。</h1>
          <p>同一篇文档，每轮从空白对话重新评估、改写。主旨与事实保持不变。</p>
        </div>
        <div className="head-note"><ShieldCheck size={14} /> 每轮无记忆 · 只保留回声卡</div>
      </header>

      <div className="setup-grid">
        <section className="panel doc-panel">
          <div className="panel-head">
            <SectionLabel index="01">文档</SectionLabel>
            {file ? <span className="soft-badge">{file.kind || file.ext?.toUpperCase()}</span> : null}
          </div>

          {carryover ? (
            <div className="carry-banner">
              <Link2 size={14} />
              <span>承接「{carryover.title}」的回声卡</span>
              <button onClick={onClearCarryover} aria-label="取消承接"><X size={13} /></button>
            </div>
          ) : null}

          <div
            className={'dropzone' + (dragging ? ' dragging' : '') + (file ? ' has-file' : '')}
            onClick={() => { if (!fileLoading && !running) onPick(); }}

            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !running) onPick(); }}
          >
            {fileLoading ? (
              <div className="drop-loading"><Spinner size={20} /><span>读取文档…</span></div>
            ) : file ? (
              <div className="file-card">
                <div className="file-main">
                  <div className="file-glyph"><FileGlyph ext={file.ext} size={32} /></div>
                  <div className="file-copy">
                    <strong title={file.name}>{file.name}</strong>
                    <span>{formatChars(file.chars)}{file.ext ? ' · .' + file.ext : ''}{file.headings?.length ? ' · ' + file.headings.length + ' 个标题' : ''}</span>
                  </div>
                  <button className="icon-btn" onClick={(e) => { e.stopPropagation(); onClearFile(); }} aria-label="移除文档"><X size={15} /></button>
                </div>
                {file.warnings?.length ? <div className="file-warning"><AlertTriangle size={13} /> {file.warnings[0]}</div> : null}
                {tooLong ? <div className="file-warning strong"><AlertTriangle size={13} /> 超过 6 万字，请拆分</div> : null}
                {file.preview ? <div className="file-snippet">{file.preview.replace(/^#{1,6}\s*/gm, '').replace(/\n{2,}/g, '\n').slice(0, 620)}</div> : null}
                <div className="file-foot">
                  {headings.map((h) => <span key={h} className="heading-chip">{h}</span>)}
                  <span className="file-change">更换 <ChevronRight size={12} /></span>
                </div>
              </div>
            ) : (
              <div className="drop-empty">
                <div className="upload-mark"><UploadCloud size={24} /></div>
                <strong>拖入文档，或点击选择</strong>
                <span>DOCX · DOC · PDF · MD · TXT · HTML · ODT · RTF · EPUB · XLSX · PPTX</span>
                <small>单次不超过 6 万字</small>
              </div>
            )}
          </div>
        </section>

        <section className="panel config-panel">
          <div className="panel-head">
            <SectionLabel index="02">目标</SectionLabel>
          </div>

          <div className="threshold-block">
            <div className="threshold-top">
              <div>
                <span className="tiny-label">AIGC 率上限</span>
                <div className="threshold-value">{threshold}<em>%</em></div>
              </div>
              <div className="threshold-copy">
                <strong>{threshold >= 75 ? '宽松' : threshold >= 55 ? '均衡' : '严格'}</strong>
                <span>检测值 ≤ 目标即停止</span>
              </div>
            </div>
            <input
              type="range" min="10" max="90" step="1" value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              aria-label="目标 AIGC 率"
              className="range"
            />
            <div className="range-labels"><span>10%</span><span>90%</span></div>
            {threshold <= 15 ? <p className="threshold-hint">10% 属于极低目标；模型估算通常会停在 20–30%，到平台期会自动交付最佳版本。</p> : null}
          </div>

          <div className="setting-row rounds-row">
            <div>
              <span className="tiny-label">最多循环</span>
              <p>{rounds >= 999 ? '不限轮数 · 达标前一直改（最多 999 轮，可能消耗大量 token）' : rounds + ' 轮后停止'}</p>
            </div>
            <div className="rounds-slider">
              <input
                type="range"
                min="1"
                max="11"
                step="1"
                disabled={running}
                value={rounds >= 999 ? 11 : rounds}
                aria-label="最多循环轮数"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (v >= 11) {
                    if (window.confirm('拉到“不限轮数”会一直改写到达标为止（最多 999 轮），可能消耗大量 token。确定吗？')) setRounds(999);
                    return;
                  }
                  setRounds(v);
                }}
              />
              <span className="rounds-slider-value">{rounds >= 999 ? '不限轮数' : rounds + ' 轮'}</span>
            </div>
          </div>

          <div className="requirements-block">
            <div className="requirements-head">
              <span className="tiny-label">写作要求</span>
              <span className="char-count">{requirements.length} / 1000</span>
            </div>
            <textarea
              value={requirements}
              maxLength={1000}
              onChange={(e) => setRequirements(e.target.value)}
              placeholder="保留原观点与案例；专业术语不改；不要使用“首先 / 其次 / 最后”……"
              rows={3}
              disabled={running}
            />
          </div>

          <div className="api-line">
            <span className={'api-dot ' + (settings?.demoMode ? 'demo' : settings?.hasKey || localApi ? 'ok' : 'warn')} />
            <span className="api-line-text">
              <strong>{providerName}</strong>
              <small>{settings?.demoMode ? '不调用真实模型' : settings?.model || '未选择模型'}</small>
            </span>
            <button className="text-btn" onClick={onOpenSettings}><Settings2 size={13} /> 设置</button>
          </div>

          {running ? (
            <button className="start-btn stop" onClick={onStop}>
              <span><Square size={14} fill="currentColor" /> 停止</span>
            </button>
          ) : needsApi ? (
            <button className="start-btn setup" onClick={onOpenSettings}>
              <span><WifiOff size={15} /> 配置 API 后开始</span><ChevronRight size={16} />
            </button>
          ) : (
            <button className="start-btn" onClick={onStart} disabled={!file || tooLong || fileLoading}>
              <span><Play size={14} fill="currentColor" /> {file ? '开始下行' : '先选择文档'}</span><ArrowRight size={16} />
            </button>
          )}
          <p className="start-note">AIGC 率为 AI 估算 · 非第三方检测报告</p>
        </section>
      </div>

      <RunPanel
        run={run}
        threshold={threshold}
        onStop={onStop}
        onNewWork={onNewWork}
        onOpenFinal={onOpenFinal}
        onReveal={onReveal}
        onSaveAs={onSaveAs}
        onSaveBundle={onSaveBundle}
        onGoHistory={onGoHistory}
      />
    </div>
  );
}
