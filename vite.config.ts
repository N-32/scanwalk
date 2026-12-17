import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Relative base path ensures the PWA works cleanly on GitHub Pages (/scanwalk/) and root domains
export default defineConfig({
  base: './',
  plugins: [react()],
  optimizeDeps: {
    exclude: ['@sparkjsdev/spark'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1800,
  },
});
