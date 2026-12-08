const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { app } = require('electron');
const { safeFilename } = require('./util.cjs');

class RunStore {
  constructor() {
    this.root = path.join(app.getPath('userData'), 'runs');
    fs.mkdirSync(this.root, { recursive: true });
  }

  dir(id) {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}-[a-z0-9]{5}$/.test(String(id))) {
      throw new Error('无效的记录 ID');
    }
    return path.join(this.root, id);
  }

  runPath(id, ...parts) {
    return path.join(this.dir(id), ...parts);
  }

  ensure(id) {
    fs.mkdirSync(this.dir(id), { recursive: true });
    return this.dir(id);
  }

  writeJson(id, rel, data) {
    const file = this.runPath(id, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
    return file;
  }

  readJson(id, rel) {
    try {
      return JSON.parse(fs.readFileSync(this.runPath(id, rel), 'utf8'));
    } catch {
      return null;
    }
  }

  saveManifest(id, manifest) {
    return this.writeJson(id, 'run.json', manifest);
  }

  list() {
    const out = [];
    let entries = [];
    try { entries = fs.readdirSync(this.root, { withFileTypes: true }); } catch { return out; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifest = this.readJson(entry.name, 'run.json');
      if (!manifest) continue;
      out.push(this.summary(manifest, entry.name));
    }
    return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  summary(manifest, id) {
    const final = manifest.final || {};
    return {
      id,
      title: manifest.title || '未命名文档',
      sourceName: manifest.sourceName || '',
      sourceExt: manifest.sourceExt || '',
      createdAt: manifest.createdAt,
      updatedAt: manifest.updatedAt,
      status: manifest.status || 'unknown',
      threshold: manifest.threshold,
      rounds: manifest.rounds?.length || manifest.roundCount || 0,
      initialScore: manifest.initialScore ?? null,
      finalScore: manifest.finalScore ?? null,
      passed: Boolean(manifest.passed),
      provider: manifest.provider || '',
      model: manifest.model || '',
      requirements: manifest.requirements || '',
      demo: Boolean(manifest.demo),
      durationMs: manifest.durationMs || 0,
      finalFile: final.primaryPath ? path.basename(final.primaryPath) : '',
      finalFormat: final.format || '',
      hasBundle: Boolean(manifest.bundlePath && fs.existsSync(manifest.bundlePath))
    };
  }

  get(id) {
    const manifest = this.readJson(id, 'run.json');
    if (!manifest) throw new Error('这条记录不存在或已损坏');
    const finalText = (() => {
      try { return fs.readFileSync(this.runPath(id, 'final', 'final.md'), 'utf8'); } catch { return ''; }
    })();
    let finalFiles = [];
    const finalDir = this.runPath(id, 'final');
    try {
      finalFiles = fs.readdirSync(finalDir).filter((f) => !f.startsWith('.')).map((f) => {
        const st = fs.statSync(path.join(finalDir, f));
        return { name: f, path: path.join(finalDir, f), size: st.size, ext: path.extname(f).slice(1) };
      });
    } catch { /* ignore */ }
    return {
      ...this.summary(manifest, id),
      manifest,
      echo: this.readJson(id, 'echo.json'),
      finalText,
      finalFiles,
      rounds: manifest.rounds || [],
      artifactsPath: manifest.bundlePath || '',
      dir: this.dir(id)
    };
  }

  remove(id) {
    const dir = this.dir(id);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }

  async makeBundle(id) {
    const manifest = this.readJson(id, 'run.json');
    if (!manifest) throw new Error('记录不存在');
    const dir = this.dir(id);
    const zip = new JSZip();
    const walk = (current, rel = '') => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        const relPath = rel ? rel + '/' + entry.name : entry.name;
        if (entry.isDirectory()) {
          if (entry.name === 'final') continue;
          walk(full, relPath);
        } else {
          if (entry.name.endsWith('.zip')) continue;
          zip.file(relPath, fs.readFileSync(full));
        }
      }
    };
    walk(dir);
    zip.file('README.txt', [
      'AIdown 过程包',
      '',
      '这份压缩包保存本次工作的过程资料：原文提取、每轮回声卡、每轮版本、运行清单。',
      '最终成品在应用内“最终文档”中单独提供，不在此包内。',
      '',
      '记录：' + (manifest.title || id),
      '生成时间：' + new Date().toLocaleString('zh-CN')
    ].join('\r\n'));
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const target = path.join(dir, 'aidown-过程包.zip');
    fs.writeFileSync(target, buffer);
    manifest.bundlePath = target;
    manifest.updatedAt = new Date().toISOString();
    this.saveManifest(id, manifest);
    return target;
  }

  cleanupTemp() {
    // 保留接口：临时打印文件由导出模块自行清理。
  }
}

module.exports = { RunStore, safeFilename };
