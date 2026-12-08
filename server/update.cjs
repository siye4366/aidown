const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const JSZip = require('jszip');

const REPO = process.env.AIDOWN_REPO || 'siye4366/aidown';
const LATEST_JSON = 'https://github.com/' + REPO + '/releases/latest/download/latest.json';

function parts(version) {
  return String(version || '').replace(/^v/i, '').split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
}

function isNewer(latest, current) {
  const a = parts(latest);
  const b = parts(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

function validAssetUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)github\.com$|(^|\.)githubusercontent\.com$/.test(u.hostname) && /\.zip$/i.test(u.pathname);
  } catch {
    return false;
  }
}

function checkViaPowerShell() {
  const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; $wc=New-Object System.Net.WebClient; $wc.Encoding=[System.Text.Encoding]::UTF8; $wc.DownloadString($env:AIDOWN_UPDATE_URL)";
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      env: { ...process.env, AIDOWN_UPDATE_URL: LATEST_JSON + '?t=' + Date.now() },
      encoding: 'utf8', windowsHide: true, timeout: 50000
    }).trim();
    return out ? JSON.parse(out) : null;
  } catch {
    return null;
  }
}

async function checkForUpdates(currentVersion) {
  let info = checkViaPowerShell();
  if (!info) {
    try {
      const res = await fetch(LATEST_JSON + '?t=' + Date.now(), {
        headers: { 'User-Agent': 'aidown/' + currentVersion, Accept: 'application/json' },
        signal: AbortSignal.timeout(25000)
      });
      if (res.ok) info = await res.json();
    } catch { /* handled below */ }
  }
  if (!info) {
    return { ok: false, available: false, currentVersion, error: '暂时无法连接 GitHub，请稍后重试' };
  }
  const latestVersion = String(info.version || '').trim();
  if (!latestVersion) return { ok: false, available: false, currentVersion, error: '更新信息缺少版本号' };
  return {
    ok: true,
    available: isNewer(latestVersion, currentVersion),
    currentVersion,
    latestVersion,
    notes: String(info.notes || '').slice(0, 1200),
    assetUrl: info.assetUrl || '',
    sha256: String(info.sha256 || '').toLowerCase(),
    publishedAt: info.publishedAt || '',
    repo: REPO
  };
}

async function downloadTo(url, target) {
  if (!validAssetUrl(url)) throw new Error('更新地址不是受信任的 GitHub 下载地址');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const script = "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri $env:AIDOWN_UPDATE_URL -OutFile $env:AIDOWN_UPDATE_OUT -UseBasicParsing -TimeoutSec 900";
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      env: { ...process.env, AIDOWN_UPDATE_URL: url, AIDOWN_UPDATE_OUT: target },
      windowsHide: true, timeout: 900000
    });
  } catch (err) {
    throw new Error('下载更新失败：' + (err.message || '网络错误'));
  }
  if (!fs.existsSync(target) || fs.statSync(target).size < 1024) throw new Error('更新包下载不完整');
  return target;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function extractPackage(zipPath, stageDir) {
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });
  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const root = path.resolve(stageDir);
  for (const rawName of Object.keys(zip.files)) {
    const entry = zip.files[rawName];
    const name = String(rawName).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!name || entry.dir || name.endsWith('/')) continue;
    if (name.startsWith('data/') || name.split('/').includes('..')) continue;
    const target = path.resolve(stageDir, name);
    if (!target.startsWith(root + path.sep)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, await entry.async('nodebuffer'));
  }
  if (!fs.existsSync(path.join(stageDir, 'aidown.exe'))) throw new Error('更新包中缺少 aidown.exe');
}

async function prepareUpdate({ dataRoot, appRoot, currentVersion, appPid }) {
  const info = await checkForUpdates(currentVersion);
  if (!info.ok) throw new Error(info.error || '检查更新失败');
  if (!info.available) throw new Error('已经是最新版本');
  if (!info.assetUrl) throw new Error('更新信息缺少下载地址');
  if (!info.sha256) throw new Error('更新信息缺少 SHA-256 校验值');

  const updatesDir = path.join(dataRoot, 'updates');
  fs.mkdirSync(updatesDir, { recursive: true });
  const zipPath = path.join(updatesDir, 'aidown-' + info.latestVersion + '.zip');
  await downloadTo(info.assetUrl, zipPath);
  const actual = await sha256File(zipPath);
  if (actual !== info.sha256) {
    fs.rmSync(zipPath, { force: true });
    throw new Error('更新包校验失败，已取消安装');
  }

  const stage = path.join(updatesDir, 'staging-' + info.latestVersion);
  await extractPackage(zipPath, stage);
  const script = path.join(updatesDir, 'apply-update.ps1');
  fs.writeFileSync(script, [
    'param([int]$AppPid,[string]$Stage,[string]$Install,[string]$Exe)',
    "$ErrorActionPreference = 'Stop'",
    'try { Wait-Process -Id $AppPid -Timeout 90 -ErrorAction SilentlyContinue } catch {}',
    'Start-Sleep -Milliseconds 1800',
    '$dataDir = Join-Path $Install "data"',
    'robocopy $Stage $Install /E /XD $dataDir /R:3 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null',
    'Start-Process -FilePath $Exe',
    ''
  ].join('\r\n'), 'utf8');

  const exe = path.join(appRoot, 'aidown.exe');
  const child = spawn('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-AppPid', String(appPid || process.ppid || process.pid),
    '-Stage', stage,
    '-Install', appRoot,
    '-Exe', exe
  ], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { ok: true, version: info.latestVersion };
}

module.exports = { REPO, LATEST_JSON, checkForUpdates, prepareUpdate, extractPackage, isNewer };
