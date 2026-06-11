import { parentPort, workerData } from 'worker_threads';
import { pipeline, env } from '@xenova/transformers';
import OpenAI from 'openai';
import { splitCode, detectLanguage } from './chunker.js';

const USE_API       = !!workerData?.apiKey;
const EMBEDDING_DIM = USE_API ? 1536 : 768;

let embeddingPipe = null;
let openaiClient  = null;

async function initBackend(onProgress) {
  if (USE_API) {
    openaiClient = new OpenAI({ apiKey: workerData.apiKey });
  } else {
    env.backends.onnx.numThreads = 4;
    embeddingPipe = await pipeline(
      'feature-extraction',
      'jinaai/jina-embeddings-v2-base-code',
      {
        progress_callback: (info) => {
          if (info.status === 'progress') onProgress(info);
        },
      }
    );
  }
}

async function embedTexts(texts) {
  if (USE_API) {
    const res = await openaiClient.embeddings.create({
      model: 'text-embedding-3-small',
      input: texts,
    });
    const vecs = new Float32Array(texts.length * EMBEDDING_DIM);
    res.data.forEach((item, i) => vecs.set(item.embedding, i * EMBEDDING_DIM));
    return vecs;
  } else {
    const out = await embeddingPipe(texts, { pooling: 'mean', normalize: true });
    const vecs = new Float32Array(texts.length * EMBEDDING_DIM);
    for (let i = 0; i < texts.length; i++) {
      vecs.set(out.data.subarray(i * EMBEDDING_DIM, (i + 1) * EMBEDDING_DIM), i * EMBEDDING_DIM);
    }
    return vecs;
  }
}

parentPort.on('message', async (msg) => {
  try {
    if (msg.type === 'init') {
      await initBackend((info) => {
        parentPort.postMessage({ type: 'model-progress', file: info.file, progress: info.progress ?? 0 });
      });
      parentPort.postMessage({ type: 'ready', embeddingDim: EMBEDDING_DIM });

    } else if (msg.type === 'process-file') {
      const lang   = detectLanguage(msg.filename);
      const chunks = await splitCode(msg.code, lang);
      if (!chunks.length) {
        parentPort.postMessage({ type: 'file-result', id: msg.id, chunks: [], vecs: new Float32Array(0) });
        return;
      }
      const BATCH = USE_API ? 512 : 16;
      const vecs  = new Float32Array(chunks.length * EMBEDDING_DIM);
      for (let b = 0; b < chunks.length; b += BATCH) {
        const batch = chunks.slice(b, b + BATCH);
        const bv    = await embedTexts(batch.map(c => c.text));
        vecs.set(bv, b * EMBEDDING_DIM);
      }
      parentPort.postMessage({ type: 'file-result', id: msg.id, chunks, vecs }, [vecs.buffer]);

    } else if (msg.type === 'embed') {
      const vecs = await embedTexts(msg.texts);
      parentPort.postMessage({ type: 'embed-result', id: msg.id, vecs }, [vecs.buffer]);
    }
  } catch (e) {
    const type = msg.type === 'init' ? 'init-error' : 'error';
    parentPort.postMessage({ type, id: msg.id ?? null, message: e.message });
  }
});
