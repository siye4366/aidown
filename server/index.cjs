const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execFile } = require('child_process');
const express = require('express');
const { ConfigStore, defaultDataRoot } = require('./config.cjs');
const { RunStore } = require('./store.cjs');
const { extractFile, publicFileInfo, ACCEPT_EXTENSIONS } = require('../electron/lib/doc.cjs');
const { runPipeline } = require('./pipeline.cjs');
const { exportDocument, FORMAT_LABELS } = require('../electron/lib/exporter.cjs');
const { createClient } = require('../electron/lib/ai.cjs');
const { mockTest } = require('../electron/lib/mock.cjs');
const { safeId, safeFilename } = require('../electron/lib/util.cjs');
const { currentTimeText } = require('../electron/lib/search.cjs');
const { checkForUpdates, prepareUpdate, REPO } = require('./update.cjs');

const ROOT = path.resolve(__dirname, '..');
const RENDERER = path.join(ROOT, 'dist', 'renderer');
const DATA_ROOT = defaultDataRoot();
const RUNS_ROOT = path.join(DATA_ROOT, 'runs');
const UPLOAD_ROOT = path.join(DATA_ROOT, 'uploads');
const TEMP_ROOT = path.join(DATA_ROOT, 'tmp');
const PORT = Number(process.env.AIDOWN_PORT || 0);

for (const dir of [DATA_ROOT, RUNS_ROOT, UPLOAD_ROOT, TEMP_ROOT]) fs.mkdirSync(dir, { recursive: true });

const configStore = new ConfigStore(DATA_ROOT);
const runStore = new RunStore(RUNS_ROOT);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '90mb' }));
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

let activeRun = null;
let activeEvents = [];
const clients = new Set();

function broadcast(event) {
  const payload = 'data: ' + JSON.stringify(event) + '\n\n';
  for (const res of clients) {
    try { res.write(payload); } catch { clients.delete(res); }
  }
}

function isInside(root, target) {
  const r = path.resolve(root).toLowerCase();
  const t = path.resolve(target).toLowerCase();
  return t === r || t.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

function openTarget(target, reveal = false) {
  if (!fs.existsSync(target)) throw new Error('文件或文件夹不存在');
  if (reveal) {
    spawn('explorer.exe', ['/select,' + target], { detached: true, stdio: 'ignore' }).unref();
  } else if (fs.statSync(target).isDirectory()) {
    spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref();
  } else {
    execFile('cmd.exe', ['/c', 'start', '', target], { windowsHide: true }, () => {});
  }
}

function cleanOldUploads() {
  try {
    const now = Date.now();
    for (const name of fs.readdirSync(UPLOAD_ROOT)) {
      const full = path.join(UPLOAD_ROOT, name);
      const st = fs.statSync(full);
      if (now - st.mtimeMs > 48 * 3600 * 1000) fs.rmSync(full, { recursive: true, force: true });
    }
    for (const name of fs.readdirSync(TEMP_ROOT)) fs.rmSync(path.join(TEMP_ROOT, name), { recursive: true, force: true });
  } catch { /* ignore */ }
}
cleanOldUploads();

app.get('/api/update/check', async (_req, res) => {
  try {
    const info = await checkForUpdates(require('../package.json').version);
    res.json({ ...info, repo: REPO });
  } catch (err) {
    res.status(400).json({ ok: false, available: false, error: err.message });
  }
});

app.post('/api/update/install', async (_req, res) => {
  try {
    const result = await prepareUpdate({
      dataRoot: DATA_ROOT,
      appRoot: path.resolve(__dirname, '..'),
      currentVersion: require('../package.json').version
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/health', (_req, res) => res.json({ ok: true, pid: process.pid, version: require('../package.json').version }));

app.get('/api/meta', (_req, res) => {
  res.json({
    version: require('../package.json').version,
    platform: process.platform,
    userData: DATA_ROOT,
    runsDir: RUNS_ROOT,
    settingsPath: configStore.file,
    maxDocChars: 60000,
    mode: 'web',
    now: currentTimeText()
  });
});

app.get('/api/settings', (_req, res) => res.json(configStore.publicSettings()));

app.post('/api/settings', (req, res) => {
  try { res.json(configStore.save(req.body || {})); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/api/settings/test', async (req, res) => {
  try {
    const patch = req.body || {};
    const merged = { ...configStore.runtimeSettings(), ...patch };
    if (patch.apiKey) merged.apiKey = String(patch.apiKey).trim();
    if (patch.clearKey) merged.apiKey = '';
    if (merged.demoMode) return res.json(await mockTest());
    if (!merged.apiBase || !merged.model) return res.status(400).json({ error: '请先填写 API 地址与模型名称' });
    res.json(await createClient(merged).test());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/inspect', async (req, res) => {
  try {
    const { name, data } = req.body || {};
    if (!name || !data) return res.status(400).json({ error: '缺少文件内容' });
    const original = path.basename(String(name));
    const ext = path.extname(original).replace('.', '').toLowerCase();
    if (!ACCEPT_EXTENSIONS.includes(ext)) return res.status(400).json({ error: '暂不支持 .' + ext + ' 格式' });
    let buffer;
    try { buffer = Buffer.from(String(data).replace(/^data:[^;]+;base64,/, ''), 'base64'); }
    catch { return res.status(400).json({ error: '文件内容损坏' }); }
    if (!buffer.length) return res.status(400).json({ error: '文件为空' });
    if (buffer.length > 40 * 1024 * 1024) return res.status(400).json({ error: '文件超过 40 MB，暂不支持' });
    const folder = path.join(UPLOAD_ROOT, safeId());
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, safeFilename(original, 'document.' + ext));
    fs.writeFileSync(target, buffer);
    const info = await extractFile(target);
    res.json({ ...publicFileInfo(info), uploaded: true });
  } catch (err) {
    res.status(400).json({ error: err.message || '读取文件失败' });
  }
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write('retry: 1500\n\n');
  clients.add(res);
  if (activeRun) {
    for (const ev of activeEvents) {
      try { res.write('data: ' + JSON.stringify(ev) + '\n\n'); } catch { /* ignore */ }
    }
  }
  req.on('close', () => clients.delete(res));
});

const heartbeat = setInterval(() => {
  for (const res of clients) {
    try { res.write(': keep-alive\n\n'); } catch { clients.delete(res); }
  }
}, 20000);
heartbeat.unref?.();

app.post('/api/run/start', (req, res) => {
  try {
    if (activeRun) return res.status(409).json({ error: '已有一个任务在运行，请先停止它' });
    const payload = req.body || {};
    if (!payload.source || (!payload.source.path && !payload.source.text)) return res.status(400).json({ error: '请先选择文档' });
    if (payload.source.path && !fs.existsSync(payload.source.path)) return res.status(400).json({ error: '上传的文件已失效，请重新选择' });
    const runId = safeId();
    const controller = new AbortController();
    activeRun = { runId, controller, startedAt: Date.now() };
    activeEvents = [];
    const emit = (event) => {
      activeEvents.push(event);
      if (activeEvents.length > 1500) activeEvents.shift();
      broadcast(event);
    };
    const config = configStore.runtimeSettings();
    setImmediate(async () => {
      try {
        await runPipeline({
          runId,
          source: payload.source,
          options: {
            threshold: payload.threshold,
            maxRounds: payload.maxRounds,
            requirements: payload.requirements,
            carryoverRunId: payload.carryoverRunId,
            seedEcho: payload.seedEcho
          },
          config,
          store: runStore,
          emit,
          signal: controller.signal
        });
      } catch (err) {
        emit({ runId, type: 'run:error', message: err?.message || String(err), at: new Date().toISOString() });
      } finally {
        if (activeRun?.runId === runId) activeRun = null;
      }
    });
    res.json({ runId });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/run/cancel', (_req, res) => {
  if (!activeRun) return res.json({ stopped: false });
  activeRun.controller.abort();
  res.json({ stopped: true, runId: activeRun.runId });
});

app.get('/api/history', (_req, res) => {
  try { res.json(runStore.list()); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/history/:id', (req, res) => {
  try { res.json(runStore.get(req.params.id)); }
  catch (err) { res.status(404).json({ error: err.message }); }
});

app.delete('/api/history/:id', (req, res) => {
  try {
    if (activeRun?.runId === req.params.id) return res.status(409).json({ error: '任务正在进行中，不能删除' });
    runStore.remove(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/history/:id/openfolder', (req, res) => {
  try {
    const dir = runStore.dir(req.params.id);
    openTarget(dir);
    res.json({ ok: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/api/open', (req, res) => {
  try {
    const target = String(req.body?.target || '');
    if (!target || !isInside(DATA_ROOT, target)) throw new Error('只能打开 AIdown 数据目录中的文件');
    openTarget(target, Boolean(req.body?.reveal));
    res.json({ ok: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/api/open-external', (req, res) => {
  try {
    const url = String(req.body?.url || '');
    if (!/^https?:\/\//i.test(url)) throw new Error('只允许打开 http(s) 链接');
    spawn('cmd.exe', ['/c', 'start', '', url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    res.json({ ok: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/api/export', async (req, res) => {
  let temp = '';
  try {
    const { runId, format } = req.body || {};
    const fmt = String(format || 'docx');
    if (!FORMAT_LABELS[fmt]) throw new Error('不支持的导出格式');
    const rec = runStore.get(runId);
    if (!rec.finalText) throw new Error('这条记录还没有最终文档');
    const filename = safeFilename(rec.title, 'aidown') + '-aidown.' + fmt;
    temp = path.join(TEMP_ROOT, safeId() + '.' + fmt);
    await exportDocument({ text: rec.finalText, title: rec.title, format: fmt, outPath: temp, workDir: TEMP_ROOT });
    res.download(temp, filename, () => { try { fs.unlinkSync(temp); } catch { /* ignore */ } });
  } catch (err) {
    if (temp) { try { fs.unlinkSync(temp); } catch { /* ignore */ } }
    if (!res.headersSent) res.status(400).json({ error: err.message });
  }
});

app.get('/api/bundle/:id', async (req, res) => {
  try {
    const rec = runStore.get(req.params.id);
    let bundle = rec.artifactsPath;
    if (!bundle || !fs.existsSync(bundle)) bundle = await runStore.makeBundle(req.params.id);
    const filename = safeFilename(rec.title, 'aidown') + '-过程包.zip';
    res.download(bundle, filename);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.use(express.static(RENDERER, { index: false, maxAge: 0 }));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  const index = path.join(RENDERER, 'index.html');
  if (!fs.existsSync(index)) return res.status(503).send('Renderer not built. Run npm run build:renderer.');
  res.sendFile(index);
});
app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, _next) => {
  if (res.headersSent) return;
  res.status(500).json({ error: err.message || '服务器错误' });
});

const server = http.createServer(app);
server.listen(PORT, '127.0.0.1', () => {
  const address = server.address();
  const port = address.port;
  try { fs.writeFileSync(path.join(DATA_ROOT, 'server.json'), JSON.stringify({ port, pid: process.pid, at: new Date().toISOString() }, null, 2)); } catch { /* ignore */ }
  process.stdout.write('AIDOWN_PORT=' + port + '\n');
  console.log('AIdown server: http://127.0.0.1:' + port);
});

function shutdown() {
  try { clearInterval(heartbeat); } catch { /* ignore */ }
  try { if (activeRun) activeRun.controller.abort(); } catch { /* ignore */ }
  try { server.close(); } catch { /* ignore */ }
  try { fs.unlinkSync(path.join(DATA_ROOT, 'server.json')); } catch { /* ignore */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('uncaughtException', (err) => {
  try { fs.appendFileSync(path.join(DATA_ROOT, 'server-error.log'), new Date().toISOString() + ' ' + (err.stack || err) + '\n'); } catch { /* ignore */ }
});
process.on('unhandledRejection', (err) => {
  try { fs.appendFileSync(path.join(DATA_ROOT, 'server-error.log'), new Date().toISOString() + ' UNHANDLED ' + (err?.stack || err) + '\n'); } catch { /* ignore */ }
});
