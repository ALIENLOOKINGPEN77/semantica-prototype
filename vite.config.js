import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  optimizeDeps: {
    // @xenova/transformers uses dynamic WASM loading incompatible with Vite's bundler.
    // Excluding it means Vite won't crawl its deps, so onnxruntime-web must be
    // force-included to get converted from CJS/UMD to ESM.
    exclude: ['@xenova/transformers', 'web-tree-sitter'],
    include: ['onnxruntime-web'],
  },
  resolve: {
    // @xenova/transformers has "onnxruntime-node": false in its browser field,
    // but Vite doesn't apply that substitution for excluded packages.
    alias: {
      'onnxruntime-node': resolve('./src/onnx-node-stub.js'),
    },
  },
  build: {
    target: 'esnext',
  },
  server: {
    fs: {
      allow: ['..'],
    },
  },
});
