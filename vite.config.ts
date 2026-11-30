import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

export default defineConfig(({mode})=>({ root: 'companion/web', plugins: [solid()], worker: { format: 'es' },
  build: { outDir: mode==='development'?'../../dist/development/companion':'../../dist/companion', emptyOutDir: true, license:{fileName:'THIRD-PARTY-NOTICES.md'}, chunkSizeWarningLimit: 1600 } }));
