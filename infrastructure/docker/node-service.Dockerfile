# Multi-stage image for the Node backend services (api, realtime, worker).
# Build: docker build -f infrastructure/docker/node-service.Dockerfile --build-arg SERVICE=api .
ARG NODE_VERSION=22-alpine

FROM node:${NODE_VERSION} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
ARG SERVICE
COPY . .
RUN pnpm install --frozen-lockfile --filter "@minglo/${SERVICE}..." \
 && pnpm turbo run build --filter "@minglo/${SERVICE}..." \
 && pnpm deploy --filter "@minglo/${SERVICE}" --prod --legacy /out

FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S minglo && adduser -S minglo -G minglo
COPY --from=build --chown=minglo:minglo /out ./
USER minglo
# Each service exposes /health for liveness and /ready for readiness.
CMD ["node", "dist/main.js"]
