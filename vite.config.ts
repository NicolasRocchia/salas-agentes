import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { DEV_WEB_PORT, HOST, PORT } from './src/shared/network.ts';

const target = `http://${HOST}:${PORT}`;
const frameHeaders = {
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
};

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist/web', emptyOutDir: true, license: { fileName: 'assets/licencias-de-terceros.md' } },
  preview: { headers: frameHeaders },
  server: {
    headers: frameHeaders,
    host: HOST,
    port: DEV_WEB_PORT,
    strictPort: true,
    proxy: {
      // Sin changeOrigin ni rewriteWsOrigin: el servidor valida el Host y el Origin reales.
      '/api': { target, changeOrigin: false },
      '/ws': { target, changeOrigin: false, ws: true },
    },
  },
});
