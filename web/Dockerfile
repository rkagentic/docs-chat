# syntax=docker/dockerfile:1

# Build context is the repository root (see docker-compose.yml).
FROM node:26.14.0-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace web --include-workspace-root --no-audit --no-fund
COPY web/ web/
RUN npm run build --workspace web

FROM nginxinc/nginx-unprivileged:1.31.7-alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
EXPOSE 8080
