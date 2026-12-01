FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY vite.config.js index.html ./
COPY web ./web
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/dameng324/douyu-glowstick"
LABEL org.opencontainers.image.description="斗鱼荧光棒 Web 管理与定时续牌"
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-cjk ca-certificates tini && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data && chown node:node /data
WORKDIR /app
ENV NODE_ENV=production CHROMIUM_PATH=/usr/bin/chromium DATA_DIR=/data PORT=8080
COPY --from=web /app/node_modules ./node_modules
COPY --from=web /app/dist ./dist
COPY package.json ./
COPY src ./src
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node","src/server.js"]
