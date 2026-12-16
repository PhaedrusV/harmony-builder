import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Verovio ships its WASM inlined in an ES module; keep it out of dependency
  // pre-bundling so it is only fetched when the notation preview is opened.
  optimizeDeps: { exclude: ['verovio'] },
  // the Verovio render worker is an ES module worker (new Worker(url, { type: 'module' }))
  worker: { format: 'es' },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
  },
});
