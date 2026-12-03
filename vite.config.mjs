import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // The browser uses one origin. Server secrets must never be VITE_* vars,
    // because Vite exposes that prefix to the browser bundle.
    proxy: { '/api': 'http://127.0.0.1:3001' },
  },
});
