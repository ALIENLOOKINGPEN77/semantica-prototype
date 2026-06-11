import { pipeline, env, AutoTokenizer, AutoModelForSequenceClassification } from '@xenova/transformers';

env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 1;

let embedPipe = null;
let rerankerTokenizer = null;
let rerankerModel = null;

self.addEventListener('message', async ({ data: { id, type, payload } }) => {
  try {
    let result;

    switch (type) {
      case 'load-embedder':
        if (!embedPipe) {
          embedPipe = await pipeline(
            'feature-extraction',
            'Xenova/all-MiniLM-L6-v2',
            { progress_callback: p => self.postMessage({ id, type: 'progress', payload: p }) }
          );
        }
        result = null;
        break;

      case 'embed': {
        const out = await embedPipe(payload, { pooling: 'mean', normalize: true });
        const [n, dim] = out.dims;
        result = [];
        for (let i = 0; i < n; i++) {
          result.push(Array.from(out.data.slice(i * dim, (i + 1) * dim)));
        }
        break;
      }

      case 'load-reranker':
        if (!rerankerTokenizer) {
          const progress = p => self.postMessage({ id, type: 'progress', payload: p });
          rerankerTokenizer = await AutoTokenizer.from_pretrained(
            'Xenova/ms-marco-MiniLM-L-6-v2',
            { progress_callback: progress }
          );
          rerankerModel = await AutoModelForSequenceClassification.from_pretrained(
            'Xenova/ms-marco-MiniLM-L-6-v2',
            { progress_callback: progress }
          );
        }
        result = null;
        break;

      case 'rerank': {
        const inputs = await rerankerTokenizer(payload.query, {
          text_pair: payload.sentence,
          padding: true,
          truncation: true,
          max_length: 512,
        });
        const { logits } = await rerankerModel(inputs);
        result = 1 / (1 + Math.exp(-logits.data[0]));
        break;
      }
    }

    self.postMessage({ id, type: 'result', payload: result });
  } catch (err) {
    self.postMessage({ id, type: 'error', payload: err.message });
  }
});
