import React, { useEffect, useMemo, useState } from 'react';
import {
  Search, History, ArrowRight, FolderOpen, Trash2, Download, Package,
  FileText, Clock3, ChevronRight, Sparkles, Repeat2, PenLine, Gauge,
  CircleCheck, CircleAlert, Link2, RefreshCw, Archive, ArrowUpRight,
  Layers, ShieldCheck, FileDown
} from 'lucide-react';
import { ScoreRing, SectionLabel, Spinner, FileGlyph, EmptyMark } from './ui.jsx';
import { SaveMenu } from './RunPanel.jsx';
import {
  formatDate, formatFullDate, formatDuration, formatChars, statusLabel, finalFormatLabel, scoreTone
} from '../lib/format.js';

function HistoryItem({ item, active, onClick }) {
  const tone = scoreTone(item.finalScore, item.threshold);
  return (
    <button className={'history-item' + (active ? ' active' : '')} onClick={onClick}>
      <div className="history-item-top">
        <span className={'status-dot ' + item.status} />
        <strong>{item.title}</strong>
        <span className="history-date">{formatDate(item.createdAt)}</span>
      </div>
      <div className="history-item-mid">
        <div className="history-scoreline">
          <span>{(item.initialScore ?? '—') + '%'}</span>
          <ArrowRight size={12} />
          <b className={tone}>{item.finalScore != null ? item.finalScore + '%' : '—'}</b>
          <em> / 目标 {item.threshold}%</em>
        </div>
        <span className={'status-pill ' + item.status}>{statusLabel(item.status)}</span>
      </div>
      <div className="history-item-foot">
        <span>{item.rounds} 轮</span>
        <span>{item.sourceExt ? '.' + item.sourceExt : '文档'}</span>
        <span>{item.demo ? '演示' : item.model || item.provider}</span>
      </div>
    </button>
  );
}

function HistoryEmpty({ onGoWorkbench }) {
  return (
    <div className="history-empty">
      <div className="empty-orbit"><History size={30} /></div>
      <h2>还没有过往记录</h2>
      <button className="btn btn-primary" onClick={onGoWorkbench}><Sparkles size={15} /> 去工作台</button>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="detail-skeleton">
      <div className="sk-line w40" /><div className="sk-line w70" /><div className="sk-block" />
    </div>
  );
}

export default function HistoryView({
  history, loading, selected, detail, detailLoading, onSelect, onDelete,
  onContinue, onOpenFinal, onReveal, onSaveAs, onSaveBundle, onOpenFolder,
  onRefresh, onGoWorkbench, confirm
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return history;
    return history.filter((h) => [h.title, h.sourceName, h.requirements, h.model, h.provider].join(' ').toLowerCase().includes(q));
  }, [history, query]);

  useEffect(() => {
    if (!loading && history.length && !selected) onSelect(history[0].id);
  }, [history, loading, selected, onSelect]);

  const total = history.length;
  const passed = history.filter((h) => h.passed).length;
  const avgDrop = (() => {
    const pairs = history.filter((h) => h.initialScore != null && h.finalScore != null);
    if (!pairs.length) return null;
    return Math.round(pairs.reduce((n, h) => n + (h.initialScore - h.finalScore), 0) / pairs.length);
  })();

  return (
    <div className="page history-page">
      <header className="page-head">
        <div>
          <h1>历史记录</h1>
          <p>最终稿、回声卡与压缩后的过程资料。</p>
        </div>
        <div className="page-head-actions">
          <button className="btn btn-ghost" onClick={onRefresh}><RefreshCw size={14} /> 刷新</button>
          <button className="btn btn-primary" onClick={onGoWorkbench}><Sparkles size={15} /> 新工作</button>
        </div>
      </header>

      {total > 0 ? (
        <div className="history-stats">
          <div><strong>{total}</strong><span>次工作</span></div>
          <div><strong>{passed}</strong><span>次达标</span></div>
          <div><strong>{avgDrop != null ? '−' + avgDrop : '—'}</strong><span>平均降幅</span></div>
          <div className="history-stat-note"><ShieldCheck size={14} /> 最终稿与过程包分开保存</div>
        </div>
      ) : null}

      {loading ? (
        <div className="history-loading"><Spinner size={20} /> 正在读取记录…</div>
      ) : !total ? (
        <HistoryEmpty onGoWorkbench={onGoWorkbench} />
      ) : (
        <div className="history-layout">
          <aside className="history-list">
            <div className="search-box">
              <Search size={15} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索标题、要求或模型" />
              {query ? <button onClick={() => setQuery('')}>清除</button> : null}
            </div>
            <div className="history-list-head"><span>全部记录</span><span>{filtered.length}</span></div>
            <div className="history-items">
              {filtered.map((item) => (
                <HistoryItem
                  key={item.id}
                  item={item}
                  active={selected === item.id}
                  onClick={() => onSelect(item.id)}
                />
              ))}
              {!filtered.length ? <div className="no-results">没有匹配的记录</div> : null}
            </div>
          </aside>

          <section className="history-detail">
            {detailLoading ? <DetailSkeleton /> : !detail ? (
              <div className="detail-placeholder"><Layers size={22} /><p>从左侧选择一次工作，查看它的来路。</p></div>
            ) : (
              <div className="detail-inner">
                <div className="detail-head">
                  <div>
                    <div className="detail-eyebrow"><span className={'status-dot ' + detail.status} /> {formatFullDate(detail.createdAt)} · {detail.rounds?.length || 0} 轮</div>
                    <h2>{detail.title}</h2>
                    <div className="detail-chips">
                      <span><FileText size={12} /> {detail.sourceName || '文档'}</span>
                      <span><Gauge size={12} /> 目标 ≤ {detail.threshold}%</span>
                      <span>{detail.demo ? '离线演示' : (detail.model || detail.provider)}</span>
                      {detail.durationMs ? <span><Clock3 size={12} /> {formatDuration(detail.durationMs)}</span> : null}
                    </div>
                  </div>
                  <div className="detail-head-actions">
                    <button className="icon-btn" title="打开记录文件夹" onClick={() => onOpenFolder(detail.id)}><FolderOpen size={16} /></button>
                    <button className="icon-btn danger" title="删除记录" onClick={() => confirm({
                      title: '删除这次记录？',
                      message: '最终文档、回声卡和过程包都会从本机删除。这个动作不能撤销。',
                      danger: true,
                      confirmText: '删除记录',
                      onConfirm: () => onDelete(detail.id)
                    })}><Trash2 size={16} /></button>
                  </div>
                </div>

                <div className={'detail-score-card ' + (detail.passed ? 'good' : '')}>
                  <ScoreRing score={detail.finalScore ?? 0} threshold={detail.threshold} size={92} />
                  <div className="detail-score-copy">
                    <span className="tiny-label">最终 AIGC 率估算</span>
                    <div className="detail-score-line">
                      <span>{detail.initialScore ?? '—'}%</span>
                      <ArrowRight size={15} />
                      <strong>{detail.finalScore ?? '—'}%</strong>
                      <em>目标 ≤ {detail.threshold}%</em>
                    </div>
                    <p>{detail.passed ? '已达标。' : '已到达轮次上限，保留最低分版本。'}</p>
                  </div>
                  <span className={'detail-verdict ' + (detail.passed ? 'good' : 'warn')}>
                    {detail.passed ? <><CircleCheck size={13} /> 达标</> : <><CircleAlert size={13} /> 未达标</>}
                  </span>
                </div>

                <div className="detail-grid">
                  <div className="detail-block">
                    <SectionLabel index="A">轮次轨迹</SectionLabel>
                    <div className="mini-chart-wrap">
                      <div className="mini-chart">
                        {(detail.rounds || []).map((r) => (
                          <div className="mini-col" key={r.round} title={'第 ' + r.round + ' 轮：' + r.score + '%'}>
                            <span className="mini-value">{r.score}</span>
                            <div className={'mini-bar ' + (r.score <= detail.threshold ? 'pass' : '')} style={{ height: Math.max(6, r.score) + '%' }} />
                            <span className="mini-label">{r.round}</span>
                          </div>
                        ))}
                        <div className="target-line" style={{ bottom: 'calc(' + detail.threshold + '% + 12px)' }}><span>目标 {detail.threshold}%</span></div>
                      </div>
                    </div>
                    <div className="detail-rounds">
                      {(detail.rounds || []).map((r) => (
                        <div className="detail-round" key={r.round}>
                          <span className={'round-index ' + (r.passed ? 'good' : '')}>{r.round}</span>
                          <div className="detail-round-copy">
                            <div><strong>{r.score}%</strong><span>{r.passed ? '达标' : r.status === 'max-rounds' ? '到达上限' : '已改写'}</span>{r.repeated?.length ? <em><Repeat2 size={10} /> 重复 {r.repeated.length}</em> : null}</div>
                            {r.reasons?.length ? <p>{(r.reasons || []).map((x) => x.label).join(' · ')}</p> : null}
                            {r.actions?.length ? <small><PenLine size={10} /> {r.actions.slice(0, 3).join(' · ')}</small> : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="detail-side">
                    <div className="detail-block final-doc-block">
                      <SectionLabel index="B">最终文档</SectionLabel>
                      <div className="detail-file">
                        <div className="detail-file-icon"><FileGlyph ext={detail.finalFormat} size={26} /></div>
                        <div>
                          <strong>{detail.finalFile || 'final.' + (detail.finalFormat || 'md')}</strong>
                          <span>{finalFormatLabel(detail.finalFormat)} · {formatChars(detail.manifest?.final?.chars || 0)}</span>
                        </div>
                      </div>
                      <div className="detail-file-actions">
                        <button className="btn btn-primary sm" onClick={() => onOpenFinal(detail.manifest?.final?.primaryPath || detail.finalFiles?.[0]?.path)}><ArrowUpRight size={14} /> 打开文档</button>
                        <SaveMenu onSaveAs={(fmt) => onSaveAs(detail.id, fmt)} label="另存" />
                      </div>
                    </div>

                    <div className="continue-card">
                      <div className="continue-icon"><Link2 size={18} /></div>
                      <h3>沿用这次的要求与回声卡</h3>
                      <p>重复问题会优先处理。</p>
                      <button className="btn btn-dark sm" onClick={() => onContinue(detail, true)}>以最终稿继续 <ChevronRight size={13} /></button>
                      <button className="btn btn-ghost sm" onClick={() => onContinue(detail, false)}>选择新文档，带着回声卡</button>
                      {detail.requirements ? <div className="continue-req"><span>底线</span>{detail.requirements.slice(0, 90)}{detail.requirements.length > 90 ? '…' : ''}</div> : null}
                    </div>
                  </div>
                </div>

                <div className="artifacts-bar">
                  <div className="artifacts-copy">
                    <Package size={17} />
                    <div>
                      <strong>过程资料</strong>
                      <span>{detail.artifactsPath ? detail.artifactsPath.split(/[\\/]/).pop() : '尚未生成'} · 原文、每轮版本、回声卡</span>
                    </div>
                  </div>
                  <div className="artifacts-actions">
                    {detail.artifactsPath ? (
                      <>
                        <button className="text-btn" onClick={() => onSaveBundle(detail.id)}><Download size={13} /> 保存 ZIP</button>
                        <button className="text-btn" onClick={() => onReveal(detail.artifactsPath)}><FolderOpen size={13} /> 定位</button>
                      </>
                    ) : <span className="muted-small">无过程包</span>}
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
