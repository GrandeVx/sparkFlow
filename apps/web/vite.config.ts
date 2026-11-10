import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Keep changeOrigin off: the server's CSRF guard compares Origin with the forwarded Host.
const server = 'http://127.0.0.1:7880';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: { '/api': server, '/files': server, '/health': server },
  },
});
