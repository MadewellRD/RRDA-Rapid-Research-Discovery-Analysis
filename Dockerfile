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
# image; run it by overriding the container command, e.g. in
# docker-compose.yml: command: ["npm", "run", "start:scheduler"].
CMD ["npm", "run", "start:api"]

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
