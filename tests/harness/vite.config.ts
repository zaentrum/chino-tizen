import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// The templates' harness (tests/harness/), built as the app is - relative
// assets, the TV's es2018 - into dist-harness/, which tests/fixtures/serve.mjs
// serves under /harness/ beside the app. Never part of the app's bundle.
const root = resolve(import.meta.dirname, '..', '..');

export default defineConfig({
  root: import.meta.dirname,
  base: '',
  plugins: [react()],
  css: { postcss: root },
  resolve: {
    alias: {
      '@': resolve(root, 'src'),
    },
  },
  build: {
    target: 'es2018',
    outDir: resolve(root, 'dist-harness'),
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
});
