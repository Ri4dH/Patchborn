# syntax=docker/dockerfile:1.7
# Multi-target image for the cloud services (docs/03 §Deployment topology).
#   docker build --target api .     docker build --target worker .     docker build --target dashboard .
#   docker build --target example .   (the intentionally vulnerable demo app: never deploy it)
# Base image: pin by digest at release time (docs/09 T1); the tag is kept for readability.
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm config set store-dir /pnpm/store \
 && pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@patchborn/api --filter=@patchborn/worker --filter=@patchborn/dashboard --filter=@patchborn/db --filter=vulnerable-express
# production-only node_modules for the runtime images
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm deploy --filter=@patchborn/api --prod /out/api \
 && pnpm deploy --filter=@patchborn/worker --prod /out/worker \
 && pnpm deploy --filter=@patchborn/dashboard --prod /out/dashboard \
 && pnpm deploy --filter=@patchborn/db --prod /out/db \
 && pnpm deploy --filter=vulnerable-express --prod /out/example

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
RUN useradd --system --uid 10001 app
WORKDIR /app
USER app

FROM runtime AS api
COPY --from=build --chown=app /out/api /app
COPY --from=build --chown=app /out/db /db
# demo mode writes the example app's SDK token here (shared volume, ADR-0033)
USER root
RUN mkdir /demo && chown app /demo
USER app
EXPOSE 4000
# the API protects itself with its own SDK in block mode (docs/09, ADR-0025)
CMD ["node", "--import", "@patchborn/node/register", "--enable-source-maps", "dist/server.js"]

FROM runtime AS worker
COPY --from=build --chown=app /out/worker /app
CMD ["node", "--enable-source-maps", "dist/main.js"]

FROM runtime AS dashboard
COPY --from=build --chown=app /out/dashboard /app
EXPOSE 3000
CMD ["node_modules/.bin/next", "start", "-p", "3000"]

# INTENTIONALLY VULNERABLE example app for the local demo (docker-compose.yml). Never deploy it.
FROM runtime AS example
USER root
RUN apt-get update && apt-get install -y --no-install-recommends file && rm -rf /var/lib/apt/lists/*
USER app
COPY --from=build --chown=app /out/example /app
CMD ["sh", "demo-start.sh"]
