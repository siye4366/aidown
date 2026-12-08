const fs = require('fs');
const path = require('path');
try { fs.appendFileSync(path.join(process.cwd(), 'launch-debug.log'), new Date().toISOString() + ' main loaded argv=' + JSON.stringify(process.argv) + '\n'); } catch {}
const {
  app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme
} = require('electron');
const { ConfigStore } = require('./lib/config.cjs');
const { RunStore } = require('./lib/store.cjs');
const { extractFile, publicFileInfo, FILE_FILTERS } = require('./lib/doc.cjs');
const { runPipeline } = require('./lib/pipeline.cjs');
const { exportDocument, FORMAT_LABELS } = require('./lib/exporter.cjs');
const { createClient } = require('./lib/ai.cjs');
const { mockTest } = require('./lib/mock.cjs');
const { safeId, safeFilename } = require('./lib/util.cjs');

try { require('fs').appendFileSync(require('path').join(process.cwd(), 'launch-debug.log'), new Date().toISOString() + ' electron required app=' + typeof app + '\n'); } catch {}
let mainWindow = null;
let configStore = null;
let runStore = null;
let activeRun = null;
let stateSaveTimer = null;

process.on('uncaughtException', (err) => { try { require('fs').appendFileSync(require('path').join(process.cwd(), 'launch-debug.log'), 'UNCAUGHT ' + (err?.stack || err) + '\n'); } catch {} });
try { require('fs').appendFileSync(require('path').join(process.cwd(), 'launch-debug.log'), 'skipping single instance lock\n'); } catch {}

app.setAppUserModelId('com.aidown.app');
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling');

function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    return {
      width: Math.max(1060, Number(s.width) || 1320),
      height: Math.max(700, Number(s.height) || 860),
      x: Number.isFinite(s.x) ? s.x : undefined,
      y: Number.isFinite(s.y) ? s.y : undefined,
      maximized: Boolean(s.maximized)
    };
  } catch {
    return { width: 1320, height: 860, maximized: false };
  }
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  clearTimeout(stateSaveTimer);
  stateSaveTimer = setTimeout(() => {
    try {
      const b = mainWindow.getNormalBounds();
      fs.writeFileSync(windowStateFile(), JSON.stringify({ ...b, maximized: mainWindow.isMaximized() }), 'utf8');
    } catch { /* ignore */ }
  }, 250);
}

function createWindow() {
  const state = loadWindowState();
  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1060,
    minHeight: 700,
    frame: false,
    show: false,
    backgroundColor: '#f6f3ec',
    title: 'aidown',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  Menu.setApplicationMenu(null);
  mainWindow.setMenuBarVisibility(false);

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'renderer', 'index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    if (state.maximized) mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.on('resize', saveWindowState);
  mainWindow.on('move', saveWindowState);
  mainWindow.on('maximize', () => {
    saveWindowState();
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('window:state', { maximized: true });
  });
  mainWindow.on('unmaximize', () => {
    saveWindowState();
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('window:state', { maximized: false });
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL();
    if (url !== current) event.preventDefault();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function emitRun(event) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('run:event', event);
  }
}

function resolveCandidateSettings(patch = {}) {
  const runtime = configStore.runtimeSettings();
  const merged = { ...runtime, ...patch };
  if (patch.apiKey) merged.apiKey = String(patch.apiKey).trim();
  if (patch.clearKey) merged.apiKey = '';
  if (!merged.maxTokens) merged.maxTokens = 8192;
  return merged;
}

function registerIpc() {
  ipcMain.handle('app:meta', () => ({
    version: app.getVersion(),
    platform: process.platform,
    userData: app.getPath('userData'),
    runsDir: runStore.root,
    settingsPath: configStore.file,
    maxDocChars: 60000
  }));

  ipcMain.handle('settings:get', () => configStore.publicSettings());
  ipcMain.handle('settings:save', (_e, patch) => configStore.save(patch || {}));

  ipcMain.handle('settings:test', async (_e, patch = {}) => {
    const merged = resolveCandidateSettings(patch);
    if (merged.demoMode) return mockTest();
    if (!merged.apiBase || !merged.model) throw new Error('请先填写 API 地址与模型名称');
    return createClient(merged).test();
  });

  ipcMain.handle('dialog:pickFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择要优化的文档',
      properties: ['openFile'],
      filters: FILE_FILTERS
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const info = await extractFile(result.filePaths[0]);
    return publicFileInfo(info);
  });

  ipcMain.handle('file:inspect', async (_e, filePath) => {
    if (!filePath || typeof filePath !== 'string') throw new Error('无效的文件路径');
    const info = await extractFile(filePath);
    return publicFileInfo(info);
  });

  ipcMain.handle('run:start', async (_e, payload = {}) => {
    if (activeRun) throw new Error('已有一个任务在运行，请先停止它');
    const source = payload.source;
    if (!source || (!source.path && !source.text)) throw new Error('请先选择文档');
    const runId = safeId();
    const controller = new AbortController();
    activeRun = { runId, controller };
    const config = configStore.runtimeSettings();
    setImmediate(() => {
      runPipeline({
        runId,
        source,
        options: {
          threshold: payload.threshold,
          maxRounds: payload.maxRounds,
          requirements: payload.requirements,
          carryoverRunId: payload.carryoverRunId,
          seedEcho: payload.seedEcho
        },
        config,
        store: runStore,
        emit: emitRun,
        signal: controller.signal
      }).catch((err) => {
        emitRun({ runId, type: 'run:error', message: err?.message || String(err), at: new Date().toISOString() });
      }).finally(() => {
        if (activeRun?.runId === runId) activeRun = null;
      });
    });
    return { runId };
  });

  ipcMain.handle('run:cancel', () => {
    if (!activeRun) return { stopped: false };
    activeRun.controller.abort();
    return { stopped: true, runId: activeRun.runId };
  });

  ipcMain.handle('history:list', () => runStore.list());
  ipcMain.handle('history:get', (_e, id) => runStore.get(id));
  ipcMain.handle('history:delete', (_e, id) => {
    if (activeRun?.runId === id) throw new Error('任务正在进行中，不能删除');
    return runStore.remove(id);
  });
  ipcMain.handle('history:openFolder', (_e, id) => {
    const dir = runStore.dir(id);
    if (!fs.existsSync(dir)) throw new Error('记录目录不存在');
    shell.openPath(dir);
    return true;
  });
  ipcMain.handle('history:showBundle', (_e, id) => {
    const rec = runStore.get(id);
    if (!rec.artifactsPath || !fs.existsSync(rec.artifactsPath)) throw new Error('过程包还没有生成');
    shell.showItemInFolder(rec.artifactsPath);
    return true;
  });

  ipcMain.handle('history:saveBundle', async (_e, id) => {
    const rec = runStore.get(id);
    if (!rec.artifactsPath || !fs.existsSync(rec.artifactsPath)) throw new Error('过程包还没有生成');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存过程包',
      defaultPath: path.join(app.getPath('documents'), safeFilename(rec.title, 'aidown') + '-过程包.zip'),
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    fs.copyFileSync(rec.artifactsPath, result.filePath);
    return { canceled: false, path: result.filePath };
  });

  ipcMain.handle('export:saveAs', async (_e, { runId, format }) => {
    const rec = runStore.get(runId);
    if (!rec.finalText) throw new Error('这条记录还没有最终文档');
    const fmt = String(format || 'docx');
    if (!FORMAT_LABELS[fmt]) throw new Error('不支持的导出格式');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '另存最终文档',
      defaultPath: path.join(app.getPath('documents'), safeFilename(rec.title, 'aidown') + '-aidown.' + fmt),
      filters: [{ name: FORMAT_LABELS[fmt], extensions: [fmt] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    await exportDocument({
      text: rec.finalText,
      title: rec.title,
      format: fmt,
      outPath: result.filePath,
      workDir: path.join(rec.dir, 'final')
    });
    return { canceled: false, path: result.filePath };
  });

  ipcMain.handle('shell:openPath', async (_e, target) => {
    if (!target || typeof target !== 'string') throw new Error('无效路径');
    if (!fs.existsSync(target)) throw new Error('文件或文件夹不存在');
    const error = await shell.openPath(target);
    if (error) throw new Error(error);
    return true;
  });

  ipcMain.handle('shell:showItem', (_e, target) => {
    if (!target || !fs.existsSync(target)) throw new Error('文件不存在');
    shell.showItemInFolder(target);
    return true;
  });

  ipcMain.handle('shell:openExternal', async (_e, url) => {
    if (!/^https?:\/\//i.test(String(url))) throw new Error('只允许打开 http(s) 链接');
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));
}

try { require('fs').appendFileSync(require('path').join(process.cwd(), 'launch-debug.log'), new Date().toISOString() + ' before ready\n'); } catch {}
app.whenReady().then(() => {
  try { require('fs').appendFileSync(require('path').join(process.cwd(), 'launch-debug.log'), new Date().toISOString() + ' ready fired\n'); } catch {}
  nativeTheme.themeSource = 'light';
  configStore = new ConfigStore();
  runStore = new RunStore();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  if (activeRun) activeRun.controller.abort();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
