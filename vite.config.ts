import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

export default defineConfig({ root: 'companion/web', plugins: [solid()], worker: { format: 'es' },
  build: { outDir: '../../dist/companion', emptyOutDir: true, chunkSizeWarningLimit: 1600 } });
