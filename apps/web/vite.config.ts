import { defineConfig } from 'vite';

const apiProxy = process.env.OVF_API_PROXY || 'http://127.0.0.1:8080';

export default defineConfig({
  server: {
    host: '127.0.0.1',
    proxy: { '/api': apiProxy },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: { '/api': apiProxy },
  },
});
