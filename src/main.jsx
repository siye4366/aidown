import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { installWebBridge } from './lib/bridge.js';
import './styles.css';
import './styles-web.css';
import './styles-refine.css';

function showFatal(err) {
  const root = document.getElementById('root');
  if (!root) return;
  const text = (err && (err.stack || err.message)) || String(err);
  root.innerHTML = '<div style="padding:28px;font:13px/1.6 ui-monospace,Consolas,monospace;color:#7a2f2a;background:#fdf6f2;min-height:100vh;white-space:pre-wrap">'
    + '页面启动失败\n\n' + String(text).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))
    + '</div>';
}

window.addEventListener('error', (e) => showFatal(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => showFatal(e.reason));

try {
  installWebBridge();
  createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
} catch (err) {
  showFatal(err);
}
