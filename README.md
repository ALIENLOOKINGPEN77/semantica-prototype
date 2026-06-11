# Semantic Highlight

Highlights sentences in a document by semantic relevance to a query. All inference runs in the browser via [transformers.js](https://xenova.github.io/transformers.js/) — no backend, no API keys.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5173 (or the next available port). `postinstall` copies the ONNX Runtime WASM files to `public/` — this is required for Vite's dev server.

On first run, the quantized bi-encoder (~23 MB) downloads from Hugging Face and caches in the browser. Subsequent runs start instantly.

## How to use

1. Paste text or click **Load .txt file** — try `example.txt`.
2. Enter a **Query**, e.g. `webapp development`.
3. Optionally enter **Exclude** terms like `internet, computers` to dampen broadly-related sentences.
4. Click **Process**.
5. Drag the **Threshold** slider — highlights update instantly without re-running the model.

## Example test

Open `example.txt` and try:

| Query | Exclude | Expected |
|-------|---------|----------|
| `webapp development` | *(none)* | Web-dev sentences (React, Vite, SPA…) glow red/orange |
| `webapp development` | `internet, computers` | Generic tech paragraph dims; web-dev stays bright |
| `fermentation` | *(none)* | Cooking sentences light up |

## Options

| Option | Effect |
|--------|--------|
| **Splitter: Intl.Segmenter** | Browser-native; handles abbreviations like "Dr." correctly |
| **Splitter: Regex** | Splits on `.!?` + uppercase — compare boundary differences |
| **Normalize: min-max** | Stretches scores to fill 0–1. One sentence is always maximally bright. |
| **Normalize: z-score** | Preserves relative spread via sigmoid. Low-relevance docs stay dim overall. |
| **Cross-encoder rerank** | Downloads a second model (~25 MB) and re-scores with a cross-encoder. Slower but sharper distinctions. |

## Models

- Bi-encoder: [`Xenova/all-MiniLM-L6-v2`](https://huggingface.co/Xenova/all-MiniLM-L6-v2) — ~23 MB int8
- Cross-encoder: [`Xenova/ms-marco-MiniLM-L-6-v2`](https://huggingface.co/Xenova/ms-marco-MiniLM-L-6-v2) — ~25 MB

## Algorithm

1. Split text into sentences (Intl.Segmenter or regex).
2. Embed query + all sentences with the bi-encoder (mean pooling + L2 normalize).
3. Score each sentence: `cosine(sentence, query) − max(cosine(sentence, eachNegative))`.
4. Normalize scores (min-max or z-score).
5. Apply threshold: sentences below threshold are unlit; above threshold, score remaps to heat color (blue → green → yellow → red).
