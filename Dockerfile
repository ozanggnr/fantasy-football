# syntax=docker/dockerfile:1

# ---- build: install everything and build the web app ----
FROM node:22-slim AS build
RUN corepack enable
WORKDIR /app

# Manifests first so the dependency layer is cached until a package.json or the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @ffp/web build

# ---- runtime: production dependencies, server sources, built web app ----
FROM node:22-slim AS runtime
RUN corepack enable
WORKDIR /app
ENV NODE_ENV=production

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --prod --filter @ffp/server...

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY --from=build /app/apps/web/dist /app/web

# The database and its nightly backups live on a mounted volume, never in the image.
ENV HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/data/ffp.db \
    BACKUP_DIR=/data/backups \
    WEB_DIST_PATH=/app/web
RUN mkdir -p /data && chown -R node:node /data /app
VOLUME /data
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

CMD ["pnpm", "--filter", "@ffp/server", "start"]
