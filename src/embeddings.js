// All inference runs in a Web Worker to keep the main thread responsive.

let worker = null;
const pending = new Map();
let nextId = 0;

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.addEventListener('message', ({ data: { id, type, payload } }) => {
    const entry = pending.get(id);
    if (!entry) return;
    if (type === 'progress') {
      entry.onProgress?.(payload);
      return; // don't resolve — worker sends 'result' when done
    }
    pending.delete(id);
    if (type === 'error') entry.reject(new Error(payload));
    else entry.resolve(payload);
  });
  return worker;
}

function call(type, payload, onProgress) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, type, payload });
  });
}

export function loadEmbedder(onProgress) {
  return call('load-embedder', null, onProgress);
}

export function embed(texts) {
  return call('embed', texts);
}

export function loadReranker(onProgress) {
  return call('load-reranker', null, onProgress);
}

export async function rerank(query, sentences, onProgress) {
  const scores = [];
  for (let i = 0; i < sentences.length; i++) {
    if (onProgress) onProgress(i, sentences.length);
    const score = await call('rerank', { query, sentence: sentences[i] });
    scores.push(score);
  }
  return scores;
}
