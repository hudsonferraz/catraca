# Catraca API (bundler, indexer, keeper) for the public demo. See docs/deploy-demo.md.
# Bun runs the TypeScript sources directly; the read model lives in /tmp and is rebuilt from chain logs
# on every start, so the free host's ephemeral disk is fine.
FROM oven/bun:1.2.18-slim

WORKDIR /app

# Workspace manifests first, so dependency layers are cached across source changes.
COPY package.json bun.lock ./
COPY packages/shared/package.json packages/shared/
COPY services/api/package.json services/api/
COPY apps/web/package.json apps/web/
RUN bun install --frozen-lockfile --production --filter @catraca/api

COPY packages/shared/src packages/shared/src
COPY services/api/src services/api/src
COPY deployments deployments

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=10000 \
    DEMO=1 \
    DEPLOYMENTS=/app/deployments/base-sepolia.json \
    DB_PATH=/tmp/catraca/catraca.sqlite

USER bun
EXPOSE 10000
CMD ["bun", "services/api/src/main.ts"]
