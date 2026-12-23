# syntax=docker/dockerfile:1

# ---- builder ----
FROM node:20-bookworm-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

# ---- runtime ----
FROM node:20-bookworm-slim AS runtime

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

# The API serves Swagger UI from openapi.yaml (src/server/app.ts resolves it
# relative to dist/server), so it must exist in the runtime image.
COPY openapi.yaml ./openapi.yaml

USER node

EXPOSE 4000

# Default command runs the API. The scheduler process shares this same
# image only for the API: the scheduler and CLI use the `worker` target below.
CMD ["npm", "run", "start:api"]

# ---- worker ----
# G-09: the processes that fetch and analyse repositories (the scheduler, and the
# `cli` compose service for one-off commands) need git and a writable place to
# clone into. The API image above stays lean: no git, no clones directory, so
# the container that serves HTTP cannot fetch arbitrary repositories.
#
# Nothing in a clone is ever executed: the analyser only reads files and counts
# lines, and the clone itself is `git clone --depth 1` through execFile with a
# validated github.com URL (S-1). Hooks are not run by a clone.
FROM runtime AS worker

USER root
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/clones \
    && chown node:node /app/clones

ENV CLONES_DIRECTORY=/app/clones
VOLUME ["/app/clones"]

USER node

# Runs the scheduler by default; the `cli` service overrides the command.
CMD ["node", "dist/scheduler/index.js"]

# ---- migrate ----
# GL-30: a clean docker-compose up has no way to create the schema --
# the runtime stage strips devDependencies (node-pg-migrate is a
# devDependency, GL-12) and never copies migrations/. This stage reuses
# the builder full node_modules (devDeps included) and adds the
# migrations directory so node-pg-migrate can run against DATABASE_URL.
# It is a one-shot job, not a long-running service: docker-compose runs
# it to completion before api/scheduler start (condition:
# service_completed_successfully).
FROM builder AS migrate

WORKDIR /app

COPY migrations ./migrations

CMD ["npx", "node-pg-migrate", "up"]
