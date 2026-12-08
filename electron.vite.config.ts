import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    define: {
      __BINNACLE_SMOKE_BUILD__: JSON.stringify(process.env.BINNACLE_SMOKE_BUILD === '1'),
    },
    build: {
      outDir: 'dist/main',
      rollupOptions: {
        input: 'src/main/index.ts',
        external: ['node-pty', '@anthropic-ai/claude-agent-sdk'],
      },
    },
  },
  preload: {
    build: {
      outDir: 'dist/preload',
      rollupOptions: {
        input: 'src/preload/index.ts',
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    base: './',
    plugins: [react()],
    worker: {
      format: 'es',
      rolldownOptions: { output: { entryFileNames: 'assets/workers/[name]-[hash].js' } },
    },
    build: {
      outDir: 'dist/renderer',
      rollupOptions: { input: path.resolve(import.meta.dirname, 'src/renderer/index.html') },
    },
  },
});
