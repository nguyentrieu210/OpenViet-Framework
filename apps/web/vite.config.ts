import { defineConfig, type ProxyOptions } from 'vite';

function identityProxy(): ProxyOptions {
  return {
    target: process.env.OVF_DEV_RAUTHY_UPSTREAM || 'https://localhost:18443',
    changeOrigin: false,
    bypass(request, response) {
      const url = new URL(request.url || '/', 'http://localhost');
      const path = url.pathname;
      const page = request.method === 'GET' || request.method === 'HEAD';
      const recovery = /^\/auth\/v1\/users\/[A-Za-z0-9]{2,64}\/reset\/[A-Za-z0-9]{64}$/.test(path);
      const providerReturn = page && path === '/auth/v1/providers/callback'
        && url.searchParams.getAll('ovf_provider_ui').includes('legacy');
      if (providerReturn) {
        url.searchParams.delete('ovf_provider_ui');
        request.url = url.pathname + url.search;
        return;
      }
      if (process.env.OVF_RAUTHY_EMBEDDED_VERSION === '0.38' && page
        && (path === '/auth/v1/providers/callback'
        || (recovery && request.headers.accept?.includes('text/html')))) {
        response?.setHeader('Cache-Control', 'no-store');
        response?.setHeader('Referrer-Policy', 'no-referrer');
        return '/index.html';
      }
    },
  };
}

export default defineConfig({
  server: {
    host: '127.0.0.1',
    proxy: { '/api': 'http://127.0.0.1:8080', '^/auth/v1(?:/|$)': identityProxy() },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: { '/api': 'http://127.0.0.1:8080', '^/auth/v1(?:/|$)': identityProxy() },
  },
});
