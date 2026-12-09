import React from 'react';
import { Minus, Square, X, WandSparkles, History, Settings2, ArrowUpRight } from 'lucide-react';
import { Logo } from './ui.jsx';

export function TitleBar({ maximized, onMinimize, onMaximize, onClose, view, onHome }) {
  return (
    <header className="titlebar">
      <button className="titlebar-brand" onClick={onHome} title="回到工作台">
        <Logo size={27} />
        <span className="titlebar-name">aidown</span>
        <span className="titlebar-divider" />
        <span className="titlebar-sub">把痕迹放下来</span>
      </button>
      <div className="titlebar-drag" onDoubleClick={onMaximize} />
      <div className="titlebar-meta">
        {view === 'workbench' ? 'WORKBENCH' : view === 'history' ? 'ARCHIVE' : view === 'api' ? 'API' : 'SETTINGS'}
      </div>
      <div className="window-controls">
        <button onClick={onMinimize} aria-label="最小化"><Minus size={15} /></button>
        <button onClick={onMaximize} aria-label={maximized ? '还原' : '最大化'}>{maximized ? <span className="restore-icon" /> : <Square size={11} />}</button>
        <button className="close" onClick={onClose} aria-label="关闭"><X size={15} /></button>
      </div>
    </header>
  );
}

export function Sidebar({ view, setView, settings, run, historyCount }) {
  const localApi = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(settings?.apiBase || '');
  const apiText = settings?.demoMode ? '离线演示' : settings?.hasKey ? 'API 已连接' : localApi ? '本地接口' : 'API 未配置';
  const model = settings?.demoMode ? 'aidown-demo' : settings?.model || '选择模型';
  const provider = settings?.demoMode ? 'DEMO' : settings?.presets?.find((p) => p.id === settings.provider)?.name || '自定义';
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <Logo size={34} />
        <div><strong>aidown</strong><span>把痕迹放下来</span></div>
      </div>
      <div className="sidebar-top">
        <button className={'nav-item' + (view === 'workbench' ? ' active' : '')} onClick={() => setView('workbench')}>
          <span className="nav-icon"><WandSparkles size={18} /></span>
          <span>工作台</span>
          {run?.status === 'running' ? <span className="live-dot" /> : null}
        </button>
        <button className={'nav-item' + (view === 'history' ? ' active' : '')} onClick={() => setView('history')}>
          <span className="nav-icon"><History size={18} /></span>
          <span>过往记录</span>
          {historyCount > 0 ? <span className="nav-count">{historyCount}</span> : null}
        </button>
        <button className={'nav-item' + (view === 'settings' ? ' active' : '')} onClick={() => setView('settings')}>
          <span className="nav-icon"><Settings2 size={18} /></span>
          <span>设置</span>
        </button>
      </div>

      <div className="sidebar-bottom">
        <button className="api-card" onClick={() => setView('api')}>
          <span className={'api-dot ' + (settings?.demoMode ? 'demo' : settings?.hasKey || localApi ? 'ok' : 'warn')} />
          <span className="api-copy">
            <strong>{apiText}</strong>
            <small>{provider} · {model}</small>
          </span>
          <ArrowUpRight size={14} className="api-arrow" />
        </button>
        <div className="sidebar-foot"><span>v1.2</span></div>
      </div>
    </aside>
  );
}
