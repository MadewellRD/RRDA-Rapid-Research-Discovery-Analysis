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

USER node

EXPOSE 4000

# Default command runs the API. The scheduler process shares this same
# image; run it by overriding the container command, e.g. in
# docker-compose.yml: command: ["npm", "run", "start:scheduler"].
CMD ["npm", "run", "start:api"]
