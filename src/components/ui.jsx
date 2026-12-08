import React from 'react';
import {
  X, Check, AlertTriangle, Info, Loader2, FileText, FileSpreadsheet,
  Presentation, BookOpen, File, CheckCircle2, XCircle
} from 'lucide-react';

export function Logo({ size = 34, className = '' }) {
  return (
    <span className={'logo ' + className} style={{ width: size, height: size }}>
      <svg viewBox="0 0 40 40" width={size * 0.66} height={size * 0.66} fill="none" aria-hidden="true">
        <path d="M9.5 29.5 18.2 10h3.6L30.5 29.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M13.8 23.4h12.4" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M20 28.8v6.6m0 0-3.1-3.1M20 35.4l3.1-3.1" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" opacity=".62" />
      </svg>
    </span>
  );
}

export function ScoreRing({ score, size = 64, threshold, muted = false }) {
  const safe = Math.max(0, Math.min(100, Number(score) || 0));
  const passed = threshold !== undefined && safe <= threshold;
  const color = passed ? '#2f7d69' : safe >= 75 ? '#c55a3e' : '#bf8934';
  const ring = muted ? '#ded9cc' : color;
  return (
    <div
      className={'score-ring' + (muted ? ' muted' : '')}
      style={{
        width: size,
        height: size,
        background: 'conic-gradient(' + ring + ' ' + safe * 3.6 + 'deg, #e9e4d8 0deg)'
      }}
    >
      <div className="score-ring-inner" style={{ color: muted ? '#8d8b80' : color }}>
        <strong>{Math.round(safe)}</strong>
        <span>%</span>
      </div>
    </div>
  );
}

export function Spinner({ size = 16, className = '' }) {
  return <Loader2 size={size} className={'spin ' + className} />;
}

export function FileGlyph({ ext = '', size = 30 }) {
  const map = {
    xlsx: [FileSpreadsheet, '#2f7d52'], xls: [FileSpreadsheet, '#2f7d52'], csv: [FileSpreadsheet, '#2f7d52'],
    pptx: [Presentation, '#b45f3d'],
    pdf: [FileText, '#b34b42'],
    doc: [FileText, '#376d9d'], docx: [FileText, '#376d9d'],
    md: [FileText, '#5b5f66'], markdown: [FileText, '#5b5f66'],
    epub: [BookOpen, '#7a5f9e'], txt: [File, '#777b73'],
    html: [FileText, '#a56b26'], htm: [FileText, '#a56b26'], rtf: [FileText, '#6c7b73'],
    odt: [FileText, '#376d9d'], json: [FileText, '#6a735b']
  };
  const [Icon, color] = map[String(ext).toLowerCase()] || [File, '#777b73'];
  return <Icon size={size} strokeWidth={1.7} style={{ color }} />;
}

export function ToastStack({ toasts, dismiss }) {
  if (!toasts.length) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => {
        const Icon = t.tone === 'success' ? CheckCircle2 : t.tone === 'error' ? XCircle : t.tone === 'warn' ? AlertTriangle : Info;
        return (
          <div className={'toast toast-' + (t.tone || 'info')} key={t.id}>
            <Icon size={17} />
            <span>{t.message}</span>
            <button onClick={() => dismiss(t.id)} aria-label="关闭提示"><X size={14} /></button>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmDialog({ dialog, onClose }) {
  if (!dialog) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card" role="dialog" aria-modal="true">
        <div className="modal-symbol"><AlertTriangle size={22} /></div>
        <h3>{dialog.title}</h3>
        <p>{dialog.message}</p>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>取消</button>
          <button
            className={'btn ' + (dialog.danger ? 'btn-danger' : 'btn-primary')}
            onClick={async () => { await dialog.onConfirm?.(); onClose(); }}
          >
            {dialog.confirmText || '确认'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SectionLabel({ index, children, aside }) {
  return (
    <div className="section-label">
      <span className="section-index">{index}</span>
      <span>{children}</span>
      {aside ? <span className="section-aside">{aside}</span> : null}
    </div>
  );
}

export function EmptyMark({ icon: Icon = Check, title, children }) {
  return (
    <div className="empty-mark">
      <div className="empty-icon"><Icon size={24} /></div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
    </div>
  );
}
