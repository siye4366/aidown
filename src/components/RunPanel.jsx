import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ScanSearch, Gauge, Repeat2, PenLine, ArrowRight, Square, Check, AlertTriangle,
  FolderOpen, Download, ChevronDown, Package, History, RotateCcw, Sparkles,
  FileDown, Clock3, ArrowUpRight, ListChecks, CircleCheck, CircleAlert, Search, ChevronRight
} from 'lucide-react';
import { ScoreRing, SectionLabel, Spinner, FileGlyph, EmptyMark } from './ui.jsx';
import { formatDuration, formatChars, formatDate, finalFormatLabel, statusLabel } from '../lib/format.js';

const FORMATS = ['docx', 'pdf', 'md', 'html', 'txt', 'rtf'];

export function SaveMenu({ onSaveAs, label = '另存为' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  // 菜单用 fixed 定位挂到 body 上，避免被卡片的 overflow:hidden 裁掉，也不受层级影响
  const place = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuH = 30 + FORMATS.length * 31;
    const gap = 6;
    const below = rect.bottom + gap;
    const above = rect.top - menuH - gap;
    const top = below + menuH > window.innerHeight - 8 && above > 8 ? above : below;
    const right = Math.max(8, window.innerWidth - rect.right);
    setPos({ top: Math.round(top), right: Math.round(right) });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    place();
    const onPointerDown = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const onReflow = () => place();
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
    };
  }, [open, place]);

  const menu = open ? createPortal(
    <div
      className="save-menu-list portal"
      ref={menuRef}
      role="menu"
      style={{ top: pos.top, right: pos.right }}
    >
      <div className="save-menu-title">保存为</div>
      {FORMATS.map((fmt) => (
        <button key={fmt} role="menuitem" onClick={() => { setOpen(false); onSaveAs(fmt); }}>
          <span className={'fmt-dot fmt-' + fmt} />
          <span>{finalFormatLabel(fmt)}</span>
          <small>.{fmt}</small>
        </button>
      ))}
    </div>,
    document.body
  ) : null;

  return (
    <div className="save-menu" ref={wrapRef}>
      <button
        ref={btnRef}
        className="btn btn-ghost sm"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Download size={14} /> {label} <ChevronDown size={13} />
      </button>
      {menu}
    </div>
  );
}

function FlowCard() {
  return (
    <div className="flow-strip">
      <span><ScanSearch size={15} /> 无记忆评估</span>
      <ChevronRight size={13} />
      <span><Repeat2 size={15} /> 回声比对</span>
      <ChevronRight size={13} />
      <span><PenLine size={15} /> 克制改写</span>
    </div>
  );
}

function ReasonChip({ reason }) {
  const severity = Number(reason?.severity || 3);
  return (
    <span className={'reason-chip sev-' + severity} title={reason?.evidence || ''}>
      <i />
      {reason?.label}
    </span>
  );
}

function RoundCard({ round, threshold, running, phase, isCurrent }) {
  const done = round.score !== undefined && round.score !== null;
  const passed = done && round.score <= threshold;
  const hasActions = round.actions && round.actions.length;
  return (
    <article className={'round-card ' + (passed ? 'passed ' : '') + (isCurrent ? 'current' : '')}>
      <div className="round-rail">
        <span className="round-dot">{done ? (passed ? <Check size={13} /> : round.round) : round.round}</span>
        <span className="round-line" />
      </div>
      <div className="round-body">
        <div className="round-top">
          <div>
            <div className="round-kicker">
              第 {round.round} 轮
              {passed ? <span className="round-verdict good">已达标</span> : done ? <span className="round-verdict">高于目标</span> : null}
              {round.repeated?.length ? <span className="round-verdict repeat"><Repeat2 size={11} /> 有重复</span> : null}
            </div>
            <h3>{done ? (passed ? '这一版已经足够像人写的了。' : round.summary || '找到了一些可以放下来的地方。') : '正在重新阅读这份文档…'}</h3>
          </div>
          {done ? <ScoreRing score={round.score} threshold={threshold} size={66} /> : (
            <div className="score-placeholder"><Spinner size={16} /><span>评估中</span></div>
          )}
        </div>

        {done ? (
          <>
            <div className="reason-row">
              {(round.reasons || []).slice(0, 5).map((r, i) => <ReasonChip reason={r} key={(r.label || '') + i} />)}
            </div>
            {round.repeated?.length ? (
              <div className="repeat-row">
                <Repeat2 size={13} />
                <span>重复重点</span>
                {round.repeated.map((r, i) => <b key={(r.label || '') + i}>{r.label}</b>)}
              </div>
            ) : null}
          </>
        ) : (
          <div className="round-skeleton"><span /><span /><span /></div>
        )}

        {hasActions ? (
          <div className="action-line">
            <span className="action-label"><PenLine size={13} /> 处理</span>
            <span>{round.actions.join(' · ')}</span>
          </div>
        ) : running && isCurrent && phase === 'revise' ? (
          <div className="action-line working"><Spinner size={13} /><span>正在按这些线索重写…</span></div>
        ) : done && !passed ? (
          <div className="action-line pending"><Clock3 size={13} /><span>等待进入改写</span></div>
        ) : null}

        {round.charsAfter && round.charsBefore ? (
          <div className="round-foot">
            <span>{formatChars(round.charsBefore)} → {formatChars(round.charsAfter)}</span>
            <span>保真度 {Math.round((round.similarity || 0) * 100)}%</span>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function FinalCard({ run, onOpenFinal, onReveal, onSaveAs, onSaveBundle, onGoHistory, onNewWork }) {
  const done = run.complete;
  if (!done) return null;
  const final = done.final || {};
  const passed = done.passed;
  const cancelled = done.status === 'cancelled';
  const diff = done.initialScore != null && done.finalScore != null ? done.initialScore - done.finalScore : null;
  return (
    <div className={'final-card ' + (passed ? 'success' : 'partial')}>
      <div className="final-glow" />
      <div className="final-head">
        <div className="final-badge">{passed ? <CircleCheck size={17} /> : <CircleAlert size={17} />}</div>
        <div>
          <span className="final-eyebrow">{cancelled ? '已停止' : passed ? '目标达成' : done.status === 'plateau' ? '到平台期了' : '本次到达上限'}</span>
          <h2>{cancelled ? '停下了，但最好的这一版已经留下。' : passed ? 'AI 的痕迹，已经降到目标线以下。' : done.status === 'plateau' ? '这段文本已经接近模型估算的较低区间。' : '给出了目前最好的一版。'}</h2>
        </div>
        <div className="final-score">
          <span>{done.initialScore ?? '—'}</span>
          <ArrowRight size={16} />
          <strong>{done.finalScore ?? '—'}</strong>
          <em>目标 ≤ {done.threshold}</em>
        </div>
      </div>

      <div className="final-file">
        <div className="final-file-icon"><FileGlyph ext={final.format} size={28} /></div>
        <div className="final-file-copy">
          <strong>{final.name || '最终文档'}</strong>
          <span>{finalFormatLabel(final.format)} · {formatChars(final.chars)} · 与过程包分开保存</span>
        </div>
        <div className="final-actions">
          <button className="btn btn-primary sm" onClick={() => onOpenFinal(final.primaryPath)}><ArrowUpRight size={14} /> 打开</button>
          <button className="btn btn-ghost sm" onClick={() => onReveal(final.primaryPath)}><FolderOpen size={14} /> 文件夹</button>
          <SaveMenu onSaveAs={onSaveAs} label="另存" />
        </div>
      </div>

      <div className="final-footer">
        <span className="final-note"><Package size={14} /> {done.status === 'plateau' ? '连续 3 轮未刷新最佳分，已保留最佳版本；过程资料在单独 ZIP 中' : '过程资料已压缩为单独的 ZIP'}</span>
        <div className="final-links">
          {done.bundlePath ? <button onClick={onSaveBundle}><Download size={13} /> 过程包</button> : null}
          <button onClick={onGoHistory}><History size={13} /> 查看记录</button>
          <button onClick={onNewWork}><RotateCcw size={13} /> 新工作</button>
        </div>
      </div>
    </div>
  );
}

export default function RunPanel({
  run, threshold, onStop, onNewWork, onOpenFinal, onReveal, onSaveAs,
  onSaveBundle, onGoHistory
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!run || (run.status !== 'running' && run.status !== 'starting')) return undefined;
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [run?.status]);

  if (!run) return <FlowCard />;

  const running = run.status === 'running' || run.status === 'starting';
  const rounds = run.rounds || [];
  const completed = rounds.filter((r) => r.score !== undefined && r.score !== null).length;
  const progress = !running ? 100 : Math.min(100, Math.round((completed / Math.max(1, run.maxRounds || 5)) * 100));
  const phaseText = run.message || (run.status === 'starting' ? '准备文档…' : running ? '正在处理…' : '');
  const statusText = run.status === 'complete'
    ? (run.complete?.status === 'cancelled' ? '已停止' : run.complete?.passed ? '已达标' : '已结束')
    : statusLabel(run.status);

  return (
    <section className="panel run-panel">
      <div className="run-head">
        <div className="run-head-copy">
          <SectionLabel index="03">结果</SectionLabel>
          <div className="run-title-line">
            <h2>{run.title || '正在打开文档'}</h2>
            <span className={'run-status status-' + run.status}>{running ? <span className="live-dot" /> : null}{statusText}</span>
          </div>
          <p>{phaseText || '每一轮都从空白对话重新开始。'}</p>
        </div>
        <div className="run-kpis">
          <div><strong>{completed}<small> / {run.maxRounds >= 999 ? '∞' : (run.maxRounds || 5)}</small></strong><span>已完成轮次</span></div>
          <div><strong>{run.startedAt ? formatDuration((run.endedAt || Date.now()) - run.startedAt) : '—'}</strong><span>用时</span></div>
          <div><strong>{run.threshold ?? threshold}</strong><span>目标线</span></div>
        </div>
      </div>

      <div className="run-progress-track"><div style={{ width: progress + '%' }} className={run.complete?.passed ? 'done' : ''} /></div>

      {run.toolLabel && running ? <div className="tool-strip"><Search size={13} /> {run.toolLabel}</div> : null}
      {run.warnings?.length ? <div className="run-warning">{run.warnings[run.warnings.length - 1]}</div> : null}

      {run.status === 'error' ? (
        <div className="run-error">
          <AlertTriangle size={18} />
          <div>
            <strong>这一趟没有走完</strong>
            <p>{run.error || '发生了未知错误'}</p>
          </div>
          <button className="btn btn-ghost sm" onClick={onNewWork}>重新开始</button>
        </div>
      ) : null}

      <div className="rounds">
        {rounds.map((round, i) => (
          <RoundCard
            key={round.round}
            round={round}
            threshold={run.threshold ?? threshold}
            running={running}
            phase={run.phase}
            isCurrent={round.round === run.currentRound}
          />
        ))}
        {run.end ? (
          <RoundCard
            round={{
              round: 'end',
              score: run.end.score,
              passed: run.end.passed,
              reasons: run.end.reasons || [],
              repeated: run.end.repeated || [],
              summary: run.end.summary,
              actions: [],
              status: run.end.passed ? 'passed' : 'max-rounds'
            }}
            threshold={run.threshold ?? threshold}
            running={false}
            phase="done"
          />
        ) : null}
        {running && !rounds.some((r) => r.round === (run.currentRound || 1)) ? (
          <RoundCard
            round={{ round: run.currentRound || 1 }}
            threshold={run.threshold ?? threshold}
            running
            phase={run.phase}
            isCurrent
          />
        ) : null}
      </div>

      {running ? (
        <div className="run-controls">
          <button className="btn btn-stop" onClick={onStop}><Square size={13} fill="currentColor" /> 停止本次处理</button>
          <span>停止后会保留已完成的部分。</span>
        </div>
      ) : null}

      {run.status === 'cancelled' ? (
        <div className="run-cancel-note">已停止。最终稿保留了当前最好的一版；过程资料仍在历史记录里。</div>
      ) : null}

      <FinalCard
        run={run}
        onOpenFinal={onOpenFinal}
        onReveal={onReveal}
        onSaveAs={onSaveAs}
        onSaveBundle={onSaveBundle}
        onGoHistory={onGoHistory}
        onNewWork={onNewWork}
      />
    </section>
  );
}
