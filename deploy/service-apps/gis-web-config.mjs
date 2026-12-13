// Keep the GIS release's exact routing, WebSocket, metrics and log redaction rules.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
export function workbenchConfig(source) {
  const proxy = source.replaceAll('\r\n','\n');
  const fallback = '    location / {\n        return 404;\n    }';
  if (proxy.split(fallback).length !== 2 ||
      !proxy.includes('location ^~ /api/ {') || !proxy.includes('location = /api/v1/ops/metrics {')) {
    throw new Error('Unsupported GIS API proxy. Review its routes before building the Workbench image.');
  }
  const web = `    root /usr/share/nginx/html;
    location ^~ /assets/ { try_files $uri =404; }
    location = /index.html { add_header Cache-Control no-store; }
    location = / { rewrite ^ /index.html last; }
    location = /app { rewrite ^ /index.html last; }
    location ^~ /app/ { rewrite ^ /index.html last; }
    location / { return 404; }`;
  return proxy.replace(fallback, () => web);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , source, output] = process.argv;
  writeFileSync(output, workbenchConfig(readFileSync(source, 'utf8')));
}
