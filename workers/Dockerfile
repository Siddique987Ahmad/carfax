# syntax=docker/dockerfile:1
# Build from the repo root: docker build -f workers/Dockerfile -t carfax-workers .
# Built like the API's image (apps/api/Dockerfile); runs the background jobs (workers/01).

FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY workers/package.json workers/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/queue/package.json packages/queue/
COPY packages/i18n/package.json packages/i18n/
COPY packages/messaging/package.json packages/messaging/
COPY packages/report-template/package.json packages/report-template/
COPY packages/tailwind-config/package.json packages/tailwind-config/
RUN COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --frozen-lockfile --filter @carfax/workers...
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/db packages/db
COPY packages/queue packages/queue
COPY packages/i18n packages/i18n
COPY packages/messaging packages/messaging
COPY packages/report-template packages/report-template
COPY workers workers
RUN pnpm --filter @carfax/workers build
# Production dependencies only. The @carfax/* packages are already compiled into dist.
RUN pnpm --filter @carfax/workers deploy --prod --legacy /out

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
# Report PDFs (workers/07): Chromium for puppeteer-core, and fonts for English and Urdu (Noto
# Naskh Arabic; the report's font stack falls back to it when Nastaliq isn't installed).
RUN apk add --no-cache chromium font-noto font-noto-arabic \
  && fc-cache -f
ENV CHROME_PATH=/usr/bin/chromium-browser
WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/workers/dist ./dist
USER node
# docker stop sends SIGTERM: running jobs finish first (allow enough time with --stop-timeout).
CMD ["node", "--enable-source-maps", "dist/main.js"]
