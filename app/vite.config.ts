import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  base: '/pocket/',
  plugins: [react()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    // The app, and the project write-up as a second page.
    rollupOptions: { input: { main: resolve(__dirname, 'index.html'), overview: resolve(__dirname, 'overview/index.html') } },
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
});
