import { Worker } from 'worker_threads';
import { fileURLToPath } from 'url';
import { cpus } from 'os';
import ignore from 'ignore';
import chokidar from 'chokidar';
import { createHash } from 'crypto';
import { execSync } from 'child_process';
import {
  readFileSync, writeFileSync, existsSync, mkdirSync,
} from 'fs';
import { readdir, readFile } from 'fs/promises';
import { dirname, join, relative, basename, extname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const SUPPORTED_EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.py', '.mjs', '.cjs']);
const ALWAYS_IGNORE  = [
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt',
  '.semantic-index', '*.min.js', '*.min.css', '*.bundle.js',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml',
  '*.png', '*.jpg', '*.jpeg', '*.gif', '*.svg', '*.ico',
  '*.woff', '*.woff2', '*.ttf', '*.eot', '*.pdf', '*.zip',
  '*.tar', '*.gz', '*.wasm', '*.node', '*.map',
];

// ── Storage ──────────────────────────────────────────────────────────────────

function readIndex(indexDir) {
  const chunksPath  = join(indexDir, 'chunks.json');
  const vectorsPath = join(indexDir, 'vectors.bin');
  if (!existsSync(chunksPath) || !existsSync(vectorsPath)) {
    return { chunks: [], vectors: new Float32Array(0) };
  }
  const chunks  = JSON.parse(readFileSync(chunksPath, 'utf8'));
  const buf     = readFileSync(vectorsPath);
  const vectors = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  return { chunks, vectors };
}

function writeIndex(indexDir, chunks, vectors) {
  writeFileSync(join(indexDir, 'chunks.json'), JSON.stringify(chunks));
  const buf = Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength);
  writeFileSync(join(indexDir, 'vectors.bin'), buf);
}

function readMeta(indexDir) {
  const p = join(indexDir, 'meta.json');
  if (!existsSync(p)) return {};
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return {}; }
}

function writeMeta(indexDir, meta) {
  writeFileSync(join(indexDir, 'meta.json'), JSON.stringify(meta));
}

// ── IndexQueue (for chokidar single-file jobs) ────────────────────────────────

class IndexQueue {
  constructor() { this.queue = []; this.running = false; }

  enqueue(job) {
    if (job.type === 'file') {
      const idx = this.queue.findIndex(j => j.type === 'file' && j.path === job.path);
      if (idx >= 0) this.queue.splice(idx, 1);
    }
    this.queue.push(job);
    if (!this.running) this._drain();
  }

  async _drain() {
    this.running = true;
    while (this.queue.length > 0) {
      const job = this.queue.shift();
      try { await job.run(); } catch (e) { console.error('IndexQueue error:', e); }
    }
    this.running = false;
  }
}

// ── WorkerPool ────────────────────────────────────────────────────────────────

class WorkerPool {
  constructor(n, workerPath, wData) {
    this.slots   = [];
    this.queue   = [];
    this.pending = new Map();
    this.msgId   = 0;
    this.onProgress = null;
    for (let i = 0; i < n; i++) this._addWorker(i, workerPath, wData);
  }

  _addWorker(index, workerPath, wData) {
    const w    = new Worker(workerPath, { workerData: wData });
    const slot = { w, busy: false, index };
    w.on('message', (msg) => this._onMsg(slot, msg));
    w.on('error',   (e)   => {
      console.error('[pool] worker error:', e);
      const p = this.pending.get(`__init_${slot.index}`);
      if (p) { p.rej(e); this.pending.delete(`__init_${slot.index}`); }
    });
    w.on('exit', (c) => {
      if (c !== 0) console.error(`[pool] worker ${index} exited with code`, c);
    });
    this.slots.push(slot);
  }

  _onMsg(slot, msg) {
    if (msg.type === 'ready') {
      const p = this.pending.get(`__init_${slot.index}`);
      if (p) { p.res(msg); this.pending.delete(`__init_${slot.index}`); }
      this._drainQueue(slot);
    } else if (msg.type === 'model-progress') {
      if (this.onProgress) this.onProgress(msg);
    } else if (msg.type === 'init-error') {
      const p = this.pending.get(`__init_${slot.index}`);
      if (p) { p.rej(new Error(msg.message)); this.pending.delete(`__init_${slot.index}`); }
    } else if (msg.type === 'file-result' || msg.type === 'embed-result') {
      const p = this.pending.get(msg.id);
      if (p) { p.res(msg); this.pending.delete(msg.id); }
      slot.busy = false;
      this._drainQueue(slot);
    } else if (msg.type === 'error') {
      const p = this.pending.get(msg.id);
      if (p) { p.rej(new Error(msg.message)); this.pending.delete(msg.id); }
      slot.busy = false;
      this._drainQueue(slot);
    }
  }

  _drainQueue(slot) {
    if (this.queue.length === 0 || slot.busy) return;
    const { msg, res, rej } = this.queue.shift();
    this._dispatch(slot, msg, res, rej);
  }

  _dispatch(slot, msg, res, rej) {
    const id = ++this.msgId;
    slot.busy = true;
    this.pending.set(id, { res, rej });
    slot.w.postMessage({ ...msg, id });
  }

  request(msg) {
    const free = this.slots.find(s => !s.busy);
    return new Promise((res, rej) => {
      if (free) this._dispatch(free, msg, res, rej);
      else      this.queue.push({ msg, res, rej });
    });
  }

  initAll(onProgress) {
    this.onProgress = onProgress;
    return Promise.all(
      this.slots.map(slot =>
        new Promise((res, rej) => {
          this.pending.set(`__init_${slot.index}`, { res, rej });
          slot.w.postMessage({ type: 'init' });
        })
      )
    );
  }
}

// ── Indexer factory ───────────────────────────────────────────────────────────

export function createIndexer(apiKey = null) {
  const USE_API       = !!apiKey;
  const EMBEDDING_DIM = USE_API ? 1536 : 768;
  const NUM_WORKERS   = USE_API ? 2 : Math.min(4, Math.max(1, cpus().length - 1));
  const BACKEND       = USE_API ? 'openai' : 'local';

  let indexDir     = null;
  let projectPath  = null;
  let watcher      = null;
  const jobQueue   = new IndexQueue();

  let memChunks  = [];
  let memVectors = new Float32Array(0);

  let pool      = null;
  let poolReady = false;

  async function ensurePool(onProgress) {
    if (poolReady) return;
    console.log(`[indexer] starting ${NUM_WORKERS} ${USE_API ? 'API' : 'local'} worker(s)...`);
    pool = new WorkerPool(NUM_WORKERS, join(__dirname, 'embed-worker.js'), { apiKey });
    await pool.initAll(onProgress);
    poolReady = true;
    console.log('[indexer] worker pool ready');
  }

  async function embedBatch(texts) {
    const result = await pool.request({ type: 'embed', texts });
    return result.vecs;
  }

  // ── Storage helpers ──

  function flush() {
    if (!indexDir) return;
    writeIndex(indexDir, memChunks, memVectors);
  }

  function removeFile(filePath) {
    const keep   = memChunks.map((c, i) => c.path !== filePath ? i : -1).filter(i => i >= 0);
    const newVec = new Float32Array(keep.length * EMBEDDING_DIM);
    keep.forEach((oldIdx, newIdx) => {
      newVec.set(
        memVectors.subarray(oldIdx * EMBEDDING_DIM, (oldIdx + 1) * EMBEDDING_DIM),
        newIdx * EMBEDDING_DIM
      );
    });
    memChunks  = keep.map(i => memChunks[i]);
    memVectors = newVec;
  }

  function appendChunks(newChunks, newVectors) {
    const combined = new Float32Array(memVectors.length + newVectors.length);
    combined.set(memVectors, 0);
    combined.set(newVectors, memVectors.length);
    memChunks  = memChunks.concat(newChunks);
    memVectors = combined;
  }

  // ── File filtering ──

  function buildIgnore(root) {
    const ig = ignore();
    ig.add(ALWAYS_IGNORE);
    const gitignorePath = join(root, '.gitignore');
    if (existsSync(gitignorePath)) {
      try { ig.add(readFileSync(gitignorePath, 'utf8')); } catch {}
    }
    return ig;
  }

  async function walkDir(root, ig) {
    const files = [];
    async function recurse(dir) {
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = join(dir, e.name);
        const rel  = relative(root, full).replace(/\\/g, '/');
        if (ig.ignores(rel) || ig.ignores(e.isDirectory() ? rel + '/' : rel)) continue;
        if (e.isDirectory()) {
          await recurse(full);
        } else if (SUPPORTED_EXTS.has(extname(e.name).toLowerCase())) {
          files.push(full);
        }
      }
    }
    await recurse(root);
    return files;
  }

  // ── Git helpers ──

  function getHeadCommit(root) {
    try {
      return execSync('git log --format=%H -1', { cwd: root, encoding: 'utf8', timeout: 5000 }).trim();
    } catch { return null; }
  }

  function getChangedFiles(root, fromCommit, toCommit) {
    try {
      const out = execSync(
        `git diff --name-only ${fromCommit}..${toCommit}`,
        { cwd: root, encoding: 'utf8', timeout: 10000 }
      );
      return out.trim().split('\n').filter(Boolean).map(f => join(root, f));
    } catch { return []; }
  }

  // ── Core indexing (parallel) ──

  function hashText(text) {
    return createHash('sha1').update(text).digest('hex').slice(0, 16);
  }

  async function indexFiles(files, onProgress) {
    let completed = 0;

    await Promise.all(files.map(async (filePath) => {
      let code;
      try { code = await readFile(filePath, 'utf8'); } catch { return; }

      let result;
      try {
        result = await pool.request({ type: 'process-file', code, filename: basename(filePath) });
      } catch (e) {
        console.error('[indexer] process-file error:', filePath, e.message);
        return;
      }

      if (!result?.chunks?.length) return;

      const chunkMetas = result.chunks.map(c => ({
        path:      filePath,
        startLine: c.startLine,
        endLine:   c.endLine,
        type:      c.type,
        name:      c.name,
        hash:      hashText(c.text),
      }));

      // Synchronous — safe because JS is single-threaded (Promise.all interleaves only at await)
      removeFile(filePath);
      appendChunks(chunkMetas, result.vecs);

      completed++;
      if (onProgress) onProgress({ file: filePath, current: completed, total: files.length });
      if (completed % 20 === 0) flush();
    }));

    flush();
  }

  // ── Public API ──

  async function openProject(root, cbs = {}) {
    projectPath = root;
    indexDir    = join(root, '.semantic-index');
    mkdirSync(indexDir, { recursive: true });

    const loaded = readIndex(indexDir);
    memChunks  = loaded.chunks;
    memVectors = new Float32Array(loaded.vectors);

    // Clear index if backend changed (incompatible dims)
    const meta = readMeta(indexDir);
    if (meta.backend && meta.backend !== BACKEND) {
      console.log(`[indexer] backend changed (${meta.backend} → ${BACKEND}), clearing index`);
      memChunks  = [];
      memVectors = new Float32Array(0);
      writeIndex(indexDir, [], new Float32Array(0));
    }

    await ensurePool(cbs.onModelProgress);

    const ig       = buildIgnore(root);
    const allFiles = await walkDir(root, ig);

    const headCommit = getHeadCommit(root);
    const lastCommit = meta.lastIndexedCommit;

    let filesToIndex;
    if (lastCommit && headCommit && lastCommit !== headCommit && meta.backend === BACKEND) {
      const changed = getChangedFiles(root, lastCommit, headCommit);
      filesToIndex  = changed.filter(f =>
        SUPPORTED_EXTS.has(extname(f).toLowerCase()) && existsSync(f)
      );
    } else if (!lastCommit || meta.backend !== BACKEND) {
      filesToIndex = allFiles;
    } else {
      filesToIndex = [];
    }

    console.log(`[indexer] files to index: ${filesToIndex.length} (backend: ${BACKEND})`);
    if (cbs.onFileStart) cbs.onFileStart({ total: filesToIndex.length, files: allFiles });

    if (filesToIndex.length > 0) {
      jobQueue.enqueue({
        type: 'full',
        run: async () => {
          await indexFiles(filesToIndex, cbs.onFileProgress);
          writeMeta(indexDir, { ...readMeta(indexDir), backend: BACKEND, lastIndexedCommit: headCommit ?? meta.lastIndexedCommit });
          if (cbs.onFileProgress) {
            cbs.onFileProgress({ current: filesToIndex.length, total: filesToIndex.length, done: true });
          }
          if (cbs.onIndexDone) cbs.onIndexDone();
        },
      });
    } else {
      writeMeta(indexDir, { ...meta, backend: BACKEND });
      if (cbs.onIndexDone) cbs.onIndexDone();
    }

    if (watcher) { watcher.close(); watcher = null; }
    const debounceMap = new Map();

    watcher = chokidar.watch(root, {
      ignored: (p) => {
        try {
          const rel = relative(root, p).replace(/\\/g, '/');
          return ig.ignores(rel) || ig.ignores(rel + '/');
        } catch { return true; }
      },
      ignoreInitial: true,
      persistent: true,
    });

    const scheduleReindex = (filePath) => {
      if (!SUPPORTED_EXTS.has(extname(filePath).toLowerCase())) return;
      if (debounceMap.has(filePath)) clearTimeout(debounceMap.get(filePath));
      debounceMap.set(filePath, setTimeout(() => {
        debounceMap.delete(filePath);
        if (cbs.onFileChanged) cbs.onFileChanged({ file: filePath });
        jobQueue.enqueue({
          type: 'file',
          path: filePath,
          run: async () => { await indexFiles([filePath], null); },
        });
      }, 500));
    };

    watcher.on('change', scheduleReindex);
    watcher.on('add',    scheduleReindex);
    watcher.on('unlink', (filePath) => { removeFile(filePath); flush(); });
  }

  async function search(query) {
    if (!poolReady || memChunks.length === 0) return [];

    const queryVec = await embedBatch([query]);

    const scored = memChunks.map((chunk, i) => {
      const offset = i * EMBEDDING_DIM;
      let dot = 0;
      for (let k = 0; k < EMBEDDING_DIM; k++) {
        dot += queryVec[k] * memVectors[offset + k];
      }
      return { ...chunk, rawScore: dot };
    });

    const scores = scored.map(s => s.rawScore);
    const minS   = Math.min(...scores);
    const maxS   = Math.max(...scores);
    const range  = maxS - minS;
    scored.forEach(s => { s.normScore = range < 1e-9 ? 0.5 : (s.rawScore - minS) / range; });

    return scored.sort((a, b) => b.normScore - a.normScore);
  }

  function getFileChunks(filePath) {
    const fileChunks = memChunks.filter(c => c.path === filePath)
      .sort((a, b) => a.startLine - b.startLine);

    let code;
    try { code = readFileSync(filePath, 'utf8'); } catch { return []; }
    const lines = code.split('\n');

    return fileChunks.map(c => ({
      startLine: c.startLine,
      endLine:   c.endLine,
      type:      c.type,
      name:      c.name,
      text:      lines.slice(c.startLine, c.endLine + 1).join('\n'),
    }));
  }

  async function reindex(onProgress) {
    if (!projectPath) return;
    await ensurePool(null);
    const ig    = buildIgnore(projectPath);
    const files = await walkDir(projectPath, ig);
    memChunks  = [];
    memVectors = new Float32Array(0);
    await indexFiles(files, onProgress);
    const headCommit = getHeadCommit(projectPath);
    writeMeta(indexDir, { ...readMeta(indexDir), backend: BACKEND, lastIndexedCommit: headCommit });
  }

  function getStats() {
    const files = new Set(memChunks.map(c => c.path)).size;
    return { totalChunks: memChunks.length, totalFiles: files };
  }

  return { openProject, search, getFileChunks, reindex, getStats };
}
