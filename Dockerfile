# syntax=docker/dockerfile:1.7
# Build context: monorepo root.
FROM oven/bun:1.3.7-slim AS bun
FROM node:22-bookworm-slim AS builder
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
COPY services/web/package.json services/web/
COPY services/admin-web/package.json services/admin-web/
COPY services/mcp/package.json services/mcp/
COPY services/api/package.json services/api/
COPY services/agent/package.json services/agent/
COPY services/shopify/package.json services/shopify/
COPY scripts/lark-sync/package.json scripts/lark-sync/
COPY scripts/video-ads-align/package.json scripts/video-ads-align/
COPY tests/package.json tests/
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --filter @soldy_ai/mcp
COPY services/mcp/ services/mcp/
RUN cd services/mcp && bun run build

FROM node:22-bookworm-slim
WORKDIR /app/services/mcp
ENV NODE_ENV=production HOST=0.0.0.0
COPY --from=builder /app/node_modules /app/node_modules
COPY --from=builder /app/services/mcp/node_modules/ ./node_modules/
COPY --from=builder /app/services/mcp/package.json ./
COPY --from=builder /app/services/mcp/dist/ ./dist/
COPY --from=builder /app/services/mcp/web/src/ ./web/src/
COPY --from=builder /app/services/mcp/skills/soldy/ ./skills/soldy/
USER node
CMD ["node", "dist/http.js"]
