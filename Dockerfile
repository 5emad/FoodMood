# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /opt/food
COPY package.json package-lock.json ./
COPY backend/scripts/sync-vendor.js backend/scripts/sync-vendor.js
# Production dependencies only; nodemon & co. never reach the image.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY backend backend
RUN npm run vendor:sync && npm run build:client
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci && npm cache clean --force
COPY frontend frontend
RUN cd frontend && npm run build

FROM node:22-bookworm-slim
ARG APP_VERSION=dev
LABEL org.opencontainers.image.title="FoodMood" \
      org.opencontainers.image.description="Organisational food reservation system" \
      org.opencontainers.image.source="https://github.com/5emad/FoodMood" \
      org.opencontainers.image.version="${APP_VERSION}"
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium ca-certificates fonts-dejavu-core tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/food
COPY --from=build --chown=root:root /opt/food/package.json /opt/food/package-lock.json ./
COPY --from=build --chown=root:root /opt/food/node_modules node_modules
COPY --from=build --chown=root:root /opt/food/backend backend
COPY --chmod=755 docker/app-entrypoint.sh /usr/local/bin/app-entrypoint
ENV NODE_ENV=production \
    TZ=Asia/Tehran \
    CHROME_BIN=/usr/bin/chromium \
    FOOD_INSTALL_DIR=/opt/food \
    HOME=/opt/food/.cache \
    NODE_OPTIONS=--max-old-space-size=512
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=45s --retries=6 \
  CMD node -e "require('http').get('http://127.0.0.1:3000/healthz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
# Code stays root-owned (read-only for the app user); only data dirs are writable.
ENTRYPOINT ["/usr/bin/tini", "--", "app-entrypoint"]
CMD ["node", "backend/server.js"]
