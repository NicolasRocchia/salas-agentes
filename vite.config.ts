import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { DEV_WEB_PORT, HOST, PORT } from './src/shared/network.ts';

const target = `http://${HOST}:${PORT}`;

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: {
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
