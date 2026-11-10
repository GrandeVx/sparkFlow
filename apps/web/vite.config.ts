import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Keep changeOrigin off (the string shorthand turns it on): the server's CSRF guard compares Origin with the forwarded Host.
const server = { target: 'http://127.0.0.1:7880', changeOrigin: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: { '/api': server, '/files': server, '/app-api': server, '/health': server },
  },
});
