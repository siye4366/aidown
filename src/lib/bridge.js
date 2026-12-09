const ACCEPT = '.docx,.doc,.pdf,.txt,.md,.markdown,.html,.htm,.rtf,.odt,.epub,.xlsx,.xls,.csv,.pptx,.json';

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  if (!res.ok) {
    let message = '请求失败（HTTP ' + res.status + '）';
    try { const data = await res.json(); message = data.error || data.message || message; } catch { /* ignore */ }
    throw new Error(message);
  }
  const type = res.headers.get('content-type') || '';
  return type.includes('application/json') ? res.json() : res;
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    if (file.size > 40 * 1024 * 1024) { reject(new Error('文件超过 40 MB，暂不支持')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

async function uploadFile(file) {
  const data = await readBase64(file);
  return api('/api/inspect', {
    method: 'POST',
    body: JSON.stringify({ name: file.name, data })
  });
}

function pickWithInput() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ACCEPT;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    document.body.appendChild(input);
    input.onchange = () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) { resolve(null); return; }
      uploadFile(file).then(resolve).catch(reject);
    };
    input.oncancel = () => { input.remove(); resolve(null); };
    input.click();
  });
}

// 是否运行在 aidown 的桌面宿主（WebView2）里
function hasHostBridge() {
  return Boolean(window.chrome && window.chrome.webview && window.chrome.webview.postMessage);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取导出内容失败'));
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(blob);
  });
}

// 让桌面进程弹保存框并自己写盘：绕过 WebView2 的下载通道，
// 避免“此位置没有权限保存”，也不会给文件留下 Zone.Identifier 标记
async function saveViaHost(blob, filename) {
  const base64 = await blobToBase64(blob);
  return new Promise((resolve, reject) => {
    const id = 'sv-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    const timer = window.setTimeout(() => {
      window.chrome.webview.removeEventListener('message', onMessage);
      reject(new Error('保存超时，请重试'));
    }, 120000);
    function onMessage(event) {
      const data = event.data;
      if (!data || data.id !== id) return;
      window.chrome.webview.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
      if (data.ok) resolve({ canceled: false, path: data.path });
      else if (data.canceled) resolve({ canceled: true });
      else reject(new Error(data.error || '保存失败'));
    }
    window.chrome.webview.addEventListener('message', onMessage);
    window.chrome.webview.postMessage({ cmd: 'saveFile', id, name: filename, base64 });
  });
}

async function saveBlob(blob, filename, description, accept) {
  let handle = null;
  if (window.showSaveFilePicker) {
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: accept ? [{ description, accept }] : undefined
      });
    } catch (err) {
      if (err.name === 'AbortError') return { canceled: true };
      handle = null;
    }
  }
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return { canceled: false, path: handle.name || filename };
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { canceled: false, path: '下载文件夹' };
}

const TITLE_CACHE = new Map();

function installWebBridge() {
  if (window.aidown) {
    document.body.classList.add('electronapp');
    return;
  }
  document.body.classList.add('webapp');
  const eventSource = { current: null };
  window.aidown = {
    isWeb: true,
    meta: () => api('/api/meta'),
    getSettings: () => api('/api/settings'),
    saveSettings: (patch) => api('/api/settings', { method: 'POST', body: JSON.stringify(patch) }),
    testSettings: (patch) => api('/api/settings/test', { method: 'POST', body: JSON.stringify(patch) }),
    pickFile: () => pickWithInput(),
    pathForFile: () => '',
    inspectFile: async (filePath) => {
      throw new Error('Web 版本请使用文件选择或拖拽上传');
    },
    inspectDroppedFile: (file) => uploadFile(file),
    startRun: (payload) => api('/api/run/start', { method: 'POST', body: JSON.stringify(payload) }),
    cancelRun: () => api('/api/run/cancel', { method: 'POST', body: '{}' }),
    onRunEvent: (cb) => {
      if (eventSource.current) eventSource.current.close();
      const es = new EventSource('/api/events');
      es.onmessage = (event) => {
        try { cb(JSON.parse(event.data)); } catch { /* ignore */ }
      };
      eventSource.current = es;
      return () => { es.close(); if (eventSource.current === es) eventSource.current = null; };
    },
    listHistory: async () => {
      const list = await api('/api/history');
      for (const item of list || []) TITLE_CACHE.set(item.id, item.title);
      return list;
    },
    getHistory: async (id) => {
      const detail = await api('/api/history/' + encodeURIComponent(id));
      TITLE_CACHE.set(id, detail.title);
      return detail;
    },
    deleteHistory: (id) => api('/api/history/' + encodeURIComponent(id), { method: 'DELETE' }),
    openRunFolder: (id) => api('/api/history/' + encodeURIComponent(id) + '/openfolder', { method: 'POST', body: '{}' }),
    openPath: (target) => api('/api/open', { method: 'POST', body: JSON.stringify({ target, reveal: false }) }),
    showItem: (target) => api('/api/open', { method: 'POST', body: JSON.stringify({ target, reveal: true }) }),
    openExternal: (url) => api('/api/open-external', { method: 'POST', body: JSON.stringify({ url }) }),
    exportAs: async (runId, format) => {
      const title = TITLE_CACHE.get(runId) || 'aidown-最终稿';
      if (hasHostBridge()) {
        const res = await fetch('/api/export', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId, format })
        });
        if (!res.ok) {
          let message = '导出失败';
          try { message = (await res.json()).error || message; } catch { /* ignore */ }
          throw new Error(message);
        }
        return saveViaHost(await res.blob(), title + '-aidown.' + format);
      }
      const acceptMap = {
        docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
        pdf: ['application/pdf'],
        md: ['text/markdown'],
        html: ['text/html'],
        txt: ['text/plain'],
        rtf: ['application/rtf']
      };
      let handle = null;
      if (window.showSaveFilePicker) {
        try {
          handle = await window.showSaveFilePicker({
            suggestedName: title + '-aidown.' + format,
            types: [{ description: format.toUpperCase() + ' 文档', accept: { [acceptMap[format]?.[0] || 'application/octet-stream']: ['.' + format] } }]
          });
        } catch (err) {
          if (err.name === 'AbortError') return { canceled: true };
        }
      }
      const res = await fetch('/api/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId, format })
      });
      if (!res.ok) {
        let message = '导出失败';
        try { message = (await res.json()).error || message; } catch { /* ignore */ }
        throw new Error(message);
      }
      const blob = await res.blob();
      if (handle) {
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { canceled: false, path: handle.name || title + '.' + format };
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = title + '-aidown.' + format;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return { canceled: false, path: '下载文件夹' };
    },
    saveBundle: async (id) => {
      const title = TITLE_CACHE.get(id) || 'aidown';
      if (hasHostBridge()) {
        const res = await fetch('/api/bundle/' + encodeURIComponent(id));
        if (!res.ok) {
          let message = '读取过程包失败';
          try { message = (await res.json()).error || message; } catch { /* ignore */ }
          throw new Error(message);
        }
        return saveViaHost(await res.blob(), title + '-过程包.zip');
      }
      let handle = null;
      if (window.showSaveFilePicker) {
        try {
          handle = await window.showSaveFilePicker({
            suggestedName: title + '-过程包.zip',
            types: [{ description: 'ZIP 压缩包', accept: { 'application/zip': ['.zip'] } }]
          });
        } catch (err) {
          if (err.name === 'AbortError') return { canceled: true };
        }
      }
      const res = await fetch('/api/bundle/' + encodeURIComponent(id));
      if (!res.ok) {
        let message = '读取过程包失败';
        try { message = (await res.json()).error || message; } catch { /* ignore */ }
        throw new Error(message);
      }
      const blob = await res.blob();
      if (handle) {
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { canceled: false, path: handle.name || title + '-过程包.zip' };
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = title + '-过程包.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return { canceled: false, path: '下载文件夹' };
    },
    showBundle: async (id) => {
      const detail = await api('/api/history/' + encodeURIComponent(id));
      return api('/api/open', { method: 'POST', body: JSON.stringify({ target: detail.artifactsPath, reveal: true }) });
    },
    minimize: () => {},
    toggleMaximize: () => false,
    close: () => {
      try {
        if (window.chrome && window.chrome.webview) {
          window.chrome.webview.postMessage('app-close');
          return;
        }
      } catch { /* ignore */ }
      window.close();
    },
    isMaximized: () => false,
    onWindowState: () => () => {}
  };
}

export { installWebBridge, uploadFile, saveBlob };
