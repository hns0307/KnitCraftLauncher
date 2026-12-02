import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  root: 'src/ui',
  base: './',
  resolve: { alias: { '@knitcraft': path.resolve('src') } },
  build: { outDir: '../../dist/renderer', emptyOutDir: true, target: 'es2023', sourcemap: false },
});
