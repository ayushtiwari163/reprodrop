# syntax=docker/dockerfile:1
# ReproDrop: one image that serves the API and the dashboard.

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /repo

# Fetch dependencies using only the lockfile, so this layer is cached across source changes.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch

FROM deps AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --filter "@reprodrop/api..." --filter "@reprodrop/web..."
RUN pnpm --filter @reprodrop/web build && pnpm --filter @reprodrop/api build

# The runtime image contains only the bundled server, the static dashboard and the SQL migrations.
FROM node:22-alpine AS runtime
LABEL org.opencontainers.image.title="ReproDrop" \
      org.opencontainers.image.description="Open-source bug reporting with technical context" \
      org.opencontainers.image.licenses="Apache-2.0"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    WEB_DIST_DIR=/app/web \
    MIGRATIONS_DIR=/app/migrations \
    MIGRATE_ON_START=true
WORKDIR /app
RUN addgroup -S reprodrop && adduser -S -G reprodrop reprodrop \
    && mkdir -p /data && chown reprodrop:reprodrop /data
COPY --from=build --chown=reprodrop:reprodrop /repo/apps/api/dist ./dist
COPY --from=build --chown=reprodrop:reprodrop /repo/apps/web/dist ./web
COPY --from=build --chown=reprodrop:reprodrop /repo/infra/migrations ./migrations
USER reprodrop
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/server.js"]
