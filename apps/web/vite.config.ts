import {readFileSync} from 'node:fs';
import { defineConfig } from 'vite';

const apiProxy = process.env.OVF_API_PROXY || 'http://127.0.0.1:8080';

export default defineConfig(({ mode }) => ({
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        // Old immutable responses lack the embedder policy required by Rayon.
        entryFileNames: chunk => chunk.facadeModuleId?.includes('/src/flycam/')
          ? 'assets/[name]-coep1-[hash].js'
          : 'assets/[name]-coep204-[hash].js',
      },
    },
  },
  plugins: [{
    name: 'openviet-product',
    generateBundle(){
      if(mode==='erp')return;
      const root='node_modules/gdal3.js/';
      for(const [name,path] of Object.entries({
        'gdal3-281.js':root+'dist/package/gdal3.js',
        'gdal3-281.wasm':root+'dist/package/gdal3WebAssembly.wasm',
        'gdal3-281.data':root+'dist/package/gdal3WebAssembly.data',
        'gdal3-281.txt':root+'LICENSE',
        'convert-281.js':'../../packages/workbench/src/gis/convert.worker.js'
      }))this.emitFile({type:'asset',fileName:'assets/'+name,source:readFileSync(path)});
    },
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
