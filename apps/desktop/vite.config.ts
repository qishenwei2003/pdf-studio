import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: {
    // pdfjs-dist 的 worker 以 ES module 形式加载，避免预打包破坏 ?url 引用
    exclude: ['pdfjs-dist'],
  },
  server: { port: 5173 },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
});
