import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The app is served from a static host (and, during development, from a
// forwarded preview domain). `allowedHosts: true` is required because the
// preview proxy hostname is not known ahead of time.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    cors: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: true,
  },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: false },
});
