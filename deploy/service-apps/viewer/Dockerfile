FROM node:22-slim AS build
WORKDIR /src
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
FROM caddy:2-alpine
COPY --from=build /src/node_modules/three/build /srv/three/build
COPY --from=build /src/node_modules/three/examples/jsm /srv/three/examples/jsm
COPY --from=build /src/node_modules/three/LICENSE /srv/three/LICENSE
COPY index.html main.js style.css /srv/
# Serve on an unprivileged port without file capabilities.
RUN cp /usr/bin/caddy /usr/bin/spatial-web
USER 10001:10001
CMD ["/usr/bin/spatial-web","file-server","--root","/srv","--listen",":8080"]
