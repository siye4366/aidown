const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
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

async function checkForUpdates(currentVersion) {
  let res;
  try {
    res = await fetch(LATEST_JSON + '?t=' + Date.now(), {
      headers: { 'User-Agent': 'aidown/' + currentVersion, Accept: 'application/json' },
      signal: AbortSignal.timeout(20000)
    });
  } catch (err) {
    return { ok: false, available: false, currentVersion, error: '无法连接 GitHub：' + err.message };
  }
  if (!res.ok) {
    return { ok: false, available: false, currentVersion, error: '还没有发布更新（HTTP ' + res.status + '）' };
  }
  let info;
  try {
    info = await res.json();
  } catch {
    return { ok: false, available: false, currentVersion, error: '更新信息格式错误' };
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

async function downloadTo(url, target, signal) {
  if (!validAssetUrl(url)) throw new Error('更新地址不是受信任的 GitHub 下载地址');
  const res = await fetch(url, {
    headers: { 'User-Agent': 'aidown-updater', Accept: 'application/octet-stream' },
    redirect: 'follow',
    signal: signal || AbortSignal.timeout(15 * 60 * 1000)
  });
  if (!res.ok) throw new Error('下载更新失败（HTTP ' + res.status + '）');
  const len = Number(res.headers.get('content-length') || 0);
  if (len > 300 * 1024 * 1024) throw new Error('更新包过大');
  const array = await res.arrayBuffer();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, Buffer.from(array));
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
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name];
    if (entry.dir) continue;
    if (name.startsWith('data/') || name.includes('../') || name.includes('..\\')) continue;
    const target = path.resolve(stageDir, name);
    if (!target.startsWith(root + path.sep)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, await entry.async('nodebuffer'));
  }
  if (!fs.existsSync(path.join(stageDir, 'aidown.exe'))) throw new Error('更新包中缺少 aidown.exe');
}

async function prepareUpdate({ dataRoot, appRoot, currentVersion }) {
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
    '-AppPid', String(process.ppid || process.pid),
    '-Stage', stage,
    '-Install', appRoot,
    '-Exe', exe
  ], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { ok: true, version: info.latestVersion };
}

module.exports = { REPO, LATEST_JSON, checkForUpdates, prepareUpdate, isNewer };
