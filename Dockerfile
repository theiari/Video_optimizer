# Stage 1: Build backend and frontend
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
COPY web/package.json web/package-lock.json* ./web/

RUN npm install && npm --prefix web install

COPY tsconfig.json ./
COPY server ./server
COPY web ./web

RUN npm run build

# Stage 2: Production runtime with FFmpeg
FROM node:22-bookworm-slim AS runtime

RUN sed -i 's/Components: main/Components: main contrib non-free non-free-firmware/' /etc/apt/sources.list.d/debian.sources \
  && apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    gosu \
    ca-certificates \
    intel-media-va-driver-non-free \
    libmfx-gen1.2 \
    vainfo \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
  && chmod +x /usr/local/bin/docker-entrypoint.sh

ENV NODE_ENV=production
ENV PORT=8484
ENV CONFIG_DIR=/config
ENV MEDIA_DIR=/media
ENV PUID=99
ENV PGID=100

VOLUME ["/config", "/media"]
EXPOSE 8484

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8484) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "--no-warnings", "dist/server/index.js"]
