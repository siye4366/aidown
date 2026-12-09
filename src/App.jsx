import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Workbench from './components/Workbench.jsx';
import HistoryView from './components/HistoryView.jsx';
import SettingsView from './components/SettingsView.jsx';
import ApiSettingsView from './components/ApiSettingsView.jsx';
import { TitleBar, Sidebar } from './components/layout.jsx';
import { ToastStack, ConfirmDialog, Logo, Spinner } from './components/ui.jsx';

function upsertRound(rounds, round, patch) {
  const arr = Array.isArray(rounds) ? rounds.slice() : [];
  const i = arr.findIndex((r) => r.round === round);
  if (i === -1) arr.push({ round, ...patch });
  else arr[i] = { ...arr[i], ...patch };
  return arr.sort((a, b) => a.round - b.round);
}

function reduceRun(prev, ev) {
  if (prev?.runId && ev.runId && prev.runId !== ev.runId) return prev;
  const base = prev || {
    status: 'starting', runId: ev.runId || null, rounds: [], warnings: [],
    currentRound: 1, phase: 'prepare', message: '', startedAt: Date.now()
  };
  if (ev.type === 'run:started') {
    return {
      ...base,
      runId: ev.runId,
      status: 'running',
      title: ev.title,
      sourceName: ev.sourceName,
      sourceExt: ev.sourceExt,
      chars: ev.chars,
      threshold: ev.threshold,
      maxRounds: ev.maxRounds,
      demo: ev.demo,
      provider: ev.provider,
      model: ev.model,
      startedAt: ev.startedAt || Date.now(),
      currentRound: 1,
      phase: 'detect',
      message: '正在清空记忆，第一次阅读全文…',
      rounds: [],
      warnings: ev.warnings || []
    };
  }
  if (ev.type === 'round:start') {
    return { ...base, status: 'running', currentRound: ev.round, phase: 'detect', toolLabel: '' };
  }
  if (ev.type === 'phase') {
    return {
      ...base,
      status: base.status === 'complete' ? 'complete' : 'running',
      currentRound: ev.round || base.currentRound,
      phase: ev.phase,
      message: ev.message,
      toolLabel: ev.phase === 'detect' ? '' : base.toolLabel
    };
  }
  if (ev.type === 'tool') {
    return { ...base, toolLabel: ev.label };
  }
  if (ev.type === 'warning') {
    return { ...base, warnings: [...(base.warnings || []), ev.message].slice(-4) };
  }
  if (ev.type === 'round:detected') {
    return {
      ...base,
      status: 'running',
      currentRound: ev.round,
      phase: 'detect',
      toolLabel: '',
      message: ev.passed ? '已经降到目标线以下。' : '找到痕迹，准备进入改写…',
      rounds: upsertRound(base.rounds, ev.round, {
        score: ev.score,
        target: ev.target,
        passed: ev.passed,
        level: ev.level,
        confidence: ev.confidence,
        summary: ev.summary,
        reasons: ev.reasons || [],
        repeated: ev.repeated || [],
        focus: ev.focus || [],
        humanSignals: ev.humanSignals || [],
        toolsUsed: ev.toolsUsed || [],
        charsBefore: ev.chars,
        status: ev.passed ? 'passed' : 'detected'
      })
    };
  }
  if (ev.type === 'round:revised') {
    return {
      ...base,
      phase: 'detect',
      message: '改写完成。下一轮会从空白对话重新阅读…',
      rounds: upsertRound(base.rounds, ev.round, {
        actions: ev.actions || [],
        repeatedHandled: ev.repeatedHandled || [],
        charsBefore: ev.charsBefore,
        charsAfter: ev.charsAfter,
        similarity: ev.similarity,
        chunks: ev.chunks,
        status: 'revised'
      })
    };
  }
  if (ev.type === 'end:detected') {
    return {
      ...base,
      phase: 'done',
      message: ev.passed ? '终检通过，已经降到目标线以下。' : '终检完成，交付这一版。',
      end: ev
    };
  }
  if (ev.type === 'run:complete') {
    const cancelled = ev.status === 'cancelled';
    return {
      ...base,
      status: cancelled ? 'cancelled' : 'complete',
      complete: ev,
      end: ev.end || base.end,
      endedAt: Date.now(),
      threshold: ev.threshold,
      phase: 'done',
      toolLabel: '',
      message: cancelled ? '已停止。当前最好的一版已经保存。' : ev.passed ? '已达标。最终文档已单独保存。' : '到达本轮上限，已交付最好的一版。'
    };
  }
  if (ev.type === 'run:error') {
    return {
      ...base,
      status: ev.aborted ? 'cancelled' : 'error',
      error: ev.message,
      endedAt: Date.now(),
      toolLabel: '',
      message: ev.aborted ? '已停止。' : '这一趟没有走完。',
      rounds: ev.rounds?.length ? ev.rounds : base.rounds
    };
  }
  return base;
}

export default function App() {
  const [booted, setBooted] = useState(false);
  const [settings, setSettings] = useState(null);
  const [meta, setMeta] = useState(null);
  const [view, setView] = useState('workbench');
  const [maximized, setMaximized] = useState(false);

  const [file, setFile] = useState(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [threshold, setThreshold] = useState(65);
  const [rounds, setRounds] = useState(5);
  const [requirements, setRequirements] = useState('');
  const [run, setRun] = useState(null);
  const [carryover, setCarryover] = useState(null);

  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [toasts, setToasts] = useState([]);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const toastId = useRef(0);
  const prevStatus = useRef(null);

  const toast = useCallback((message, tone = 'info') => {
    const id = ++toastId.current;
    setToasts((list) => [...list, { id, message, tone }].slice(-4));
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 5200);
  }, []);
  const dismissToast = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  const loadHistory = useCallback(async () => {
    try {
      const list = await window.aidown.listHistory();
      setHistory(list || []);
    } catch (err) {
      toast(err.message || '读取历史记录失败', 'error');
    } finally {
      setHistoryLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let mounted = true;
    const boot = async () => {
      try {
        const [s, m, h] = await Promise.all([
          window.aidown.getSettings(),
          window.aidown.meta(),
          window.aidown.listHistory()
        ]);
        if (!mounted) return;
        setSettings(s);
        setMeta(m);
        setThreshold(Number(s.defaultThreshold) || 65);
        setRounds(Number(s.defaultRounds) || 5);
        setHistory(h || []);
        setMaximized(await window.aidown.isMaximized());
      } catch (err) {
        toast('初始化失败：' + (err.message || '未知错误'), 'error');
      } finally {
        if (mounted) {
          setBooted(true);
          setHistoryLoading(false);
        }
      }
    };
    boot();
    const offState = window.aidown.onWindowState((s) => setMaximized(Boolean(s.maximized)));
    return () => { mounted = false; offState?.(); };
  }, [toast]);

  useEffect(() => {
    const off = window.aidown.onRunEvent((ev) => {
      if (ev.type === 'warning') toast(ev.message, 'warn');
      if (ev.type === 'run:complete') {
        toast(ev.status === 'cancelled' ? '已停止，当前最好的一版已保存' : ev.passed ? '已降到目标线以下，最终文档已保存' : '本次结束，最终文档已保存', ev.status === 'cancelled' ? 'info' : ev.passed ? 'success' : 'info');
        loadHistory();
      }
      if (ev.type === 'run:error') toast(ev.message || '任务停止', ev.aborted ? 'info' : 'error');
      setRun((prev) => reduceRun(prev, ev));
    });
    return () => off?.();
  }, [toast, loadHistory]);

  useEffect(() => {
    if (run?.status === 'running' && prevStatus.current !== 'running') {
      window.setTimeout(() => {
        document.querySelector('.run-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 260);
    }
    prevStatus.current = run?.status;
  }, [run?.status]);

  const pickFile = useCallback(async () => {
    if (run?.status === 'running') return;
    setFileLoading(true);
    try {
      const info = await window.aidown.pickFile();
      if (info) {
        setFile(info);
        setRun(null);
      }
    } catch (err) {
      toast(err.message || '无法读取这个文件', 'error');
    } finally {
      setFileLoading(false);
    }
  }, [run?.status, toast]);

  const pickPath = useCallback(async (filePath) => {
    if (run?.status === 'running') return;
    setFileLoading(true);
    try {
      const info = await window.aidown.inspectFile(filePath);
      if (info) {
        setFile(info);
        setRun(null);
      }
    } catch (err) {
      toast(err.message || '无法读取这个文件', 'error');
    } finally {
      setFileLoading(false);
    }
  }, [run?.status, toast]);

  const inspectDropped = useCallback(async (fileObject) => {
    if (run?.status === 'running') return;
    setFileLoading(true);
    try {
      const info = await window.aidown.inspectDroppedFile(fileObject);
      if (info) {
        setFile(info);
        setRun(null);
      }
    } catch (err) {
      toast(err.message || '无法读取这个文件', 'error');
    } finally {
      setFileLoading(false);
    }
  }, [run?.status, toast]);

  const clearFile = useCallback(() => {
    if (run?.status === 'running') return;
    setFile(null);
    setRun(null);
  }, [run?.status]);

  const startRun = useCallback(async () => {
    if (!file || !settings) return;
    const source = file.path ? { path: file.path } : { text: file.virtualText || '', name: file.name };
    if (!source.path && !source.text) {
      toast('这个文件没有可用的正文，请重新选择', 'warn');
      return;
    }
    setRun({
      status: 'starting', runId: null, rounds: [], warnings: [],
      title: file.title || file.name, sourceName: file.name, chars: file.chars,
      threshold, maxRounds: rounds, startedAt: Date.now(), currentRound: 1,
      phase: 'prepare', message: '正在提取正文，准备第一次无记忆阅读…', demo: settings.demoMode
    });
    try {
      const result = await window.aidown.startRun({
        source,
        threshold,
        maxRounds: rounds,
        requirements,
        carryoverRunId: carryover?.runId,
        seedEcho: carryover?.echo
      });
      setRun((prev) => prev ? { ...prev, runId: prev.runId || result.runId } : prev);
    } catch (err) {
      setRun((prev) => ({ ...(prev || { rounds: [] }), status: 'error', error: err.message || '启动失败', endedAt: Date.now() }));
      toast(err.message || '启动失败', 'error');
    }
  }, [file, settings, threshold, rounds, requirements, carryover, toast]);

  const stopRun = useCallback(async () => {
    try {
      await window.aidown.cancelRun();
      setRun((prev) => prev ? { ...prev, message: '正在停止，保留已完成的部分…' } : prev);
    } catch (err) {
      toast(err.message || '停止失败', 'error');
    }
  }, [toast]);

  const openPath = useCallback(async (target, reveal = false) => {
    if (!target) return;
    try {
      if (reveal) await window.aidown.showItem(target);
      else if (/\.json$/i.test(target)) await window.aidown.showItem(target);
      else await window.aidown.openPath(target);
    } catch (err) {
      toast(err.message || '无法打开', 'error');
    }
  }, [toast]);

  const saveAs = useCallback(async (runId, fmt) => {
    try {
      const result = await window.aidown.exportAs(runId, fmt);
      if (!result?.canceled) toast('已保存：' + result.path, 'success');
    } catch (err) {
      toast(err.message || '导出失败', 'error');
    }
  }, [toast]);

  const saveBundle = useCallback(async (runId) => {
    try {
      const result = await window.aidown.saveBundle(runId);
      if (!result?.canceled) toast('过程包已保存：' + result.path, 'success');
    } catch (err) {
      toast(err.message || '保存过程包失败', 'error');
    }
  }, [toast]);

  const selectHistory = useCallback(async (id) => {
    setSelected(id);
    setDetailLoading(true);
    try {
      const d = await window.aidown.getHistory(id);
      setDetail(d);
    } catch (err) {
      toast(err.message || '读取记录失败', 'error');
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [toast]);

  const deleteHistory = useCallback(async (id) => {
    try {
      await window.aidown.deleteHistory(id);
      toast('记录已删除', 'success');
      if (selected === id) { setSelected(null); setDetail(null); }
      await loadHistory();
    } catch (err) {
      toast(err.message || '删除失败', 'error');
    }
  }, [selected, toast, loadHistory]);

  const continueHistory = useCallback((record, includeDoc) => {
    if (run?.status === 'running') {
      toast('当前还有任务在运行，先停止它再延续记录', 'warn');
      return;
    }
    setCarryover({ runId: record.id, title: record.title, echo: record.echo });
    setRequirements(record.requirements || '');
    setThreshold(Number(record.threshold) || 65);
    if (includeDoc && record.finalText) {
      const name = record.finalFile || (record.title + '.md');
      const ext = (name.split('.').pop() || 'md').toLowerCase();
      setFile({
        name,
        ext,
        kind: '历史续稿',
        chars: record.manifest?.final?.chars || record.finalText.replace(/\s/g, '').length,
        path: null,
        virtualText: record.finalText,
        headings: [],
        warnings: ['这份正文来自历史记录；本轮结束后会重新生成最终文档。'],
        preview: record.finalText.slice(0, 900)
      });
    } else {
      setFile(null);
    }
    setRun(null);
    setView('workbench');
    toast(includeDoc ? '已带入最终稿与回声卡' : '已带入写作底线与回声卡，请选择新文档', 'success');
  }, [run?.status, toast]);

  const newWork = useCallback(() => {
    if (run?.status === 'running') return;
    setFile(null);
    setRun(null);
    setCarryover(null);
    setRequirements('');
    setView('workbench');
  }, [run?.status]);

  const saveSettings = useCallback(async (patch) => {
    const saved = await window.aidown.saveSettings(patch);
    setSettings(saved);
    return saved;
  }, []);

  const testSettings = useCallback(async (patch) => {
    return window.aidown.testSettings(patch);
  }, []);

  const enableDemo = useCallback(async () => {
    try {
      const saved = await window.aidown.saveSettings({ demoMode: true, provider: 'demo', apiBase: '', model: 'aidown-demo' });
      setSettings(saved);
      toast('已切换到离线演示，不会发送任何内容到网络', 'success');
    } catch (err) {
      toast(err.message || '切换演示模式失败', 'error');
    }
  }, [toast]);

  const goHistory = useCallback(() => {
    setView('history');
    loadHistory();
  }, [loadHistory]);

  const historyCount = useMemo(() => history.length, [history]);
  const currentRun = run;

  if (!booted) {
    return (
      <div className="boot-screen">
        <div className="boot-logo"><Logo size={44} /></div>
        <div className="boot-name">aidown</div>
        <div className="boot-line"><Spinner size={14} /> 正在打开工作台</div>
      </div>
    );
  }

  return (
    <div className="app-window">
      <TitleBar
        maximized={maximized}
        view={view}
        onHome={() => setView('workbench')}
        onMinimize={() => window.aidown.minimize()}
        onMaximize={async () => setMaximized(await window.aidown.toggleMaximize())}
        onClose={() => window.aidown.close()}
      />
      <div className="app-shell">
        <Sidebar
          view={view}
          setView={setView}
          settings={settings}
          run={currentRun}
          historyCount={historyCount}
        />
        <main className="content">
          {view === 'workbench' ? (
            <Workbench
              file={file}
              fileLoading={fileLoading}
              onPick={pickFile}
              onPickPath={pickPath}
              onDropFile={inspectDropped}
              onClearFile={clearFile}
              threshold={threshold}
              setThreshold={setThreshold}
              rounds={rounds}
              setRounds={setRounds}
              requirements={requirements}
              setRequirements={setRequirements}
              settings={settings}
              onOpenSettings={() => setView('api')}
              onEnableDemo={enableDemo}
              run={currentRun}
              onStart={startRun}
              onStop={stopRun}
              onNewWork={newWork}
              onClearCarryover={() => setCarryover(null)}
              carryover={carryover}
              onOpenFinal={(p) => openPath(p)}
              onReveal={(p) => openPath(p, true)}
              onSaveAs={(fmt) => currentRun?.runId && saveAs(currentRun.runId, fmt)}
              onSaveBundle={() => currentRun?.runId && saveBundle(currentRun.runId)}
              onGoHistory={goHistory}
            />
          ) : null}
          {view === 'history' ? (
            <HistoryView
              history={history}
              loading={historyLoading}
              selected={selected}
              detail={detail}
              detailLoading={detailLoading}
              onSelect={selectHistory}
              onDelete={deleteHistory}
              onContinue={continueHistory}
              onOpenFinal={(p) => openPath(p)}
              onReveal={(p) => openPath(p, true)}
              onSaveAs={saveAs}
              onSaveBundle={saveBundle}
              onOpenFolder={(id) => window.aidown.openRunFolder(id).catch((e) => toast(e.message, 'error'))}
              onRefresh={loadHistory}
              onGoWorkbench={() => setView('workbench')}
              confirm={setConfirmDialog}
            />
          ) : null}
          {view === 'api' ? (
            <ApiSettingsView
              settings={settings}
              meta={meta}
              onSave={saveSettings}
              onTest={testSettings}
              onToast={toast}
            />
          ) : null}
          {view === 'settings' ? (
            <SettingsView
              settings={settings}
              meta={meta}
              onSave={saveSettings}
              onOpenPath={(p) => openPath(p)}
              onToast={toast}
            />
          ) : null}
        </main>
      </div>
      <ToastStack toasts={toasts} dismiss={dismissToast} />
      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </div>
  );
}
