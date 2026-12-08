import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { installWebBridge } from './lib/bridge.js';
import './styles.css';
import './styles-web.css';
import './styles-refine.css';

installWebBridge();

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
