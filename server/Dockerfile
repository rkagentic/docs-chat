# syntax=docker/dockerfile:1

# Build context is the repository root (see docker-compose.yml).
FROM node:24.23.0-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace server --include-workspace-root --no-audit --no-fund
COPY server/ server/
RUN npm run build --workspace server

# Bake the embedding model into the image so the API starts without network access to Hugging Face.
ENV MODEL_CACHE_DIR=/app/models
RUN node server/dist/embeddings/download.js

FROM node:24.23.0-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace server --omit=dev --no-audit --no-fund \
    # onnxruntime-node bundles native binaries for every OS; this image only needs Linux.
    && rm -rf node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32

FROM node:24.23.0-slim
ENV NODE_ENV=production \
    PORT=4100 \
    MODEL_CACHE_DIR=/app/models
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/models ./models
COPY server/package.json server/
COPY --from=build /app/server/dist server/dist
USER node
WORKDIR /app/server
EXPOSE 4100
CMD ["node", "dist/index.js"]
