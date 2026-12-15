# Local spatial tools

Enable only on the production-mode Framework bundle with both file editors installed. Add `<meta name="openviet-spatial" content="local">` to the host HTML. Keep the normal login and ERP configuration. The browser selects tools using a verified service inventory. The optional GIS Server still needs its own signed release, tenant setup and authenticated owner.

Build the web bundle normally. Follow the commands in `scripts/assemble-spatial.py` to verify the pinned archive and npm dependency. Retain notices and licenses. Serve only those static outputs under `/spatial/`, never API responses or uploads. Check SHA256SUMS before promotion. For large WASM assets, provide precompressed .gz siblings. Use the correct deployment origin in the following Nginx location and keep the parent document's own policy.

```nginx
    location ^~ /spatial/ {
        limit_except GET { deny all; }
        try_files $uri =404;
        gzip_static on;
        gzip_vary on;
        gzip_proxied any;
        add_header Cache-Control "public, max-age=0, must-revalidate, no-transform";
        add_header Access-Control-Allow-Origin "*" always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
        add_header Content-Security-Policy "sandbox allow-scripts allow-downloads; default-src 'none'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; worker-src data: https://openvietgis.cloud/spatial/cad/; script-src 'unsafe-inline' 'wasm-unsafe-eval' https://openvietgis.cloud/spatial/; connect-src https://openvietgis.cloud/spatial/; style-src 'unsafe-inline' https://openvietgis.cloud/spatial/; img-src data: blob: https://openvietgis.cloud/spatial/; font-src https://openvietgis.cloud/spatial/" always;
    }
```

Run the following on an isolated build machine with Chromium and Playwright installed for e2e, passing the two output directories. Both tests use loopback with synthetic input.

```sh
node e2e/spatial-sandbox.local.mjs /path/to/spatial
node e2e/spatial-tools.local.mjs /path/to/production /path/to/spatial
```
