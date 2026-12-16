import { defineConfig } from 'vite';

const apiProxy = process.env.OVF_API_PROXY || 'http://127.0.0.1:8080';

export default defineConfig(({ mode }) => ({
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['colmap-wasm'] },
  plugins: [{
    name: 'openviet-product',
    transformIndexHtml(html) {
      if (mode !== 'gis') return html;
      return {
        html: html.replace(/<title>[^<]*<\/title>/i, '<title>OpenViệt GIS</title>'),
        tags: [{ tag: 'meta', attrs: { name: 'openviet-app', content: 'openviet_gis' } }],
      };
    },
  }],
  server: {
    host: '127.0.0.1',
    proxy: { '/api': apiProxy },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: { '/api': apiProxy },
  },
}));
