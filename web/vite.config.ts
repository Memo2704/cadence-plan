import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev mode: UI on :3000, /api proxied to the Java backend on :8080 (override with CADENCE_API).
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    proxy: { '/api': process.env.CADENCE_API ?? 'http://127.0.0.1:8080' },
  },
  build: { outDir: 'dist', sourcemap: false },
});
