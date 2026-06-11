// Copies onnxruntime-web WASM files to public/ so Vite's dev server
// can serve them at / — required because @xenova/transformers is excluded
// from Vite's dep optimization and can't use import.meta.url-relative paths.
const { cpSync, mkdirSync, existsSync } = require('fs');
const { join } = require('path');

const src = join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist');
const dest = join(__dirname, '..', 'public');

if (!existsSync(src)) {
  console.log('onnxruntime-web not found, skipping WASM copy');
  process.exit(0);
}

mkdirSync(dest, { recursive: true });

const files = require('fs').readdirSync(src).filter(f => f.endsWith('.wasm'));
for (const f of files) {
  cpSync(join(src, f), join(dest, f));
}

console.log(`Copied ${files.length} WASM files to public/`);
