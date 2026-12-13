import { defineConfig } from 'vite';

const apiProxy = process.env.OVF_API_PROXY || 'http://127.0.0.1:8080';

export default defineConfig(({ mode }) => ({
  plugins: [{
    name: 'openviet-product',
    transformIndexHtml(html) {
      return mode === 'gis'
        ? html.replace('<title>OpenViet</title>', '<meta name="openviet-app" content="openviet_gis"><title>OpenViet GIS</title>')
        : html;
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
