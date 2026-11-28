# syntax = docker/dockerfile:1

# From https://github.com/vercel/next.js/blob/canary/examples/with-docker/Dockerfile

FROM node:26-alpine AS base

# Install the native pnpm executable at the workspace's exact pinned version.
WORKDIR /app
COPY --link package.json ./
RUN npm install -g --allow-scripts=pnpm "$(node -p 'require("./package.json").packageManager.split("+")[0]')"

# Install dependencies only when needed
FROM base AS builder
# Check https://github.com/nodejs/docker-node/tree/b4117f9333da4138b03a546ec926ef50a31506c3#nodealpine to understand why libc6-compat might be needed.
RUN apk add --no-cache libc6-compat
ENV CI=true
ENV PNPM_CONFIG_STORE_DIR=/pnpm/store

# Install dependencies
COPY --link package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY --link patches patches
COPY --link apps/cms/package.json apps/cms/
COPY --link libs/live-preview libs/live-preview
COPY --link libs/payload-types libs/payload-types
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store,sharing=locked \
    pnpm --filter @lapuertahostels/cms install --frozen-lockfile

# The frozen install above is authoritative. Source copies and nested build
# scripts must not trigger pnpm's automatic repair installation.
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false

# Copy application code
COPY apps/cms apps/cms

# Next.js collects completely anonymous telemetry data about general usage.
# Learn more here: https://nextjs.org/telemetry
# Uncomment the following line in case you want to disable telemetry during the build.
# ENV NEXT_TELEMETRY_DISABLED 1

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store,sharing=locked \
    --mount=type=cache,id=cms-next-cache,target=/app/apps/cms/.next/cache,sharing=locked \
    pnpm --dir apps/cms build

# Portable production dependencies for Payload CLI and snapshot/media maintenance.
FROM builder AS maintenance
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store,sharing=locked \
    pnpm --filter @lapuertahostels/cms --prod deploy /maintenance

# Version changes do not invalidate compilation or maintenance dependencies.
FROM builder AS versioned
ARG APP_VERSION=0.0.0-unknown
RUN node -e "const fs = require('fs'); const [file, version] = process.argv.slice(1); const pkg = JSON.parse(fs.readFileSync(file, 'utf8')); pkg.version = version; fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');" apps/cms/.next/standalone/apps/cms/package.json "$APP_VERSION"

# Production image: standalone server plus the explicit maintenance surface.
FROM base AS runner

# Used only by explicit snapshot maintenance commands.
RUN apk add --no-cache mongodb-tools

# Dependencies are fixed at build time, including for Payload maintenance scripts.
ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false
ENV NODE_ENV=production
# Uncomment the following line in case you want to disable telemetry during runtime.
# ENV NEXT_TELEMETRY_DISABLED 1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Keep command paths stable for Fly release and operator maintenance commands.
COPY --from=builder /app/pnpm-lock.yaml /app/pnpm-workspace.yaml /app/.npmrc ./
COPY --from=builder /app/patches patches
COPY --from=builder /app/apps/cms/package.json /app/apps/cms/tsconfig.json apps/cms/
COPY --from=builder /app/apps/cms/src apps/cms/src
COPY --from=builder /app/apps/cms/scripts apps/cms/scripts
COPY --from=maintenance /maintenance/node_modules apps/cms/node_modules
COPY --from=versioned /app/apps/cms/.next/standalone apps/cms/.next/standalone
COPY --from=builder /app/apps/cms/.next/static apps/cms/.next/standalone/apps/cms/.next/static
COPY --from=builder /app/apps/cms/public apps/cms/.next/standalone/apps/cms/public

# Preserve the original ownership boundary: only Next's runtime cache parent
# is writable; server code and dependency trees remain root-owned.
RUN chown nextjs:nodejs apps/cms/.next/standalone/apps/cms/.next

USER nextjs

EXPOSE 3001

ENV PORT=3001

# server.js is created by next build from the standalone output
# https://nextjs.org/docs/pages/api-reference/next-config-js/output
CMD HOSTNAME="0.0.0.0" node apps/cms/.next/standalone/apps/cms/server.js
