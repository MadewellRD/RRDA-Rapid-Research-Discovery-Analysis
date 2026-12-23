#!/usr/bin/env bash
set -euo pipefail

# Set DEPLOY_DIR to wherever you've cloned this repo on your server.
DEPLOY_DIR="${DEPLOY_DIR:-$(pwd)}"
HEALTH_TIMEOUT=10
MAX_RETRIES=3

cd "$DEPLOY_DIR"

# Services this script manages. rrda is the API, rrda-scheduler runs scans,
# the innovation agent and alerts (reference unit files: scripts/systemd/).
# rrda-dashboard is restarted only if that unit is installed.
SERVICES=(rrda rrda-scheduler)
if systemctl list-unit-files rrda-dashboard.service --no-legend 2>/dev/null | grep -q rrda-dashboard; then
  SERVICES+=(rrda-dashboard)
fi

restart_services() {
  for svc in "${SERVICES[@]}"; do
    sudo systemctl restart "$svc"
  done
}

# The scheduler exits 0 by design when ENABLE_SCHEDULER=false, so "stopped
# after a clean exit" counts as healthy for it. Everything else must be active.
service_ok() {
  local svc="$1"
  if systemctl is-active --quiet "$svc"; then
    return 0
  fi
  if [ "$svc" = "rrda-scheduler" ] \
    && [ "$(systemctl show "$svc" -p ActiveState --value)" = "inactive" ] \
    && [ "$(systemctl show "$svc" -p Result --value)" = "success" ]; then
    return 0
  fi
  return 1
}

all_services_ok() {
  local svc
  for svc in "${SERVICES[@]}"; do
    service_ok "$svc" || { echo "  not active: $svc"; return 1; }
  done
}

echo "═══════════════════════════════════════"
echo "  RRDA Deploy — $(date -Iseconds)"
echo "═══════════════════════════════════════"

PREV_COMMIT=$(git rev-parse HEAD)
echo "📌 Current commit: ${PREV_COMMIT:0:8}"

echo "📥 Pulling latest from main..."
git pull origin main --ff-only

NEW_COMMIT=$(git rev-parse HEAD)
echo "📌 New commit: ${NEW_COMMIT:0:8}"

if [ "$PREV_COMMIT" = "$NEW_COMMIT" ]; then
  echo "ℹ️  No changes to deploy. Exiting."
  exit 0
fi

echo "📦 Installing dependencies..."
npm ci --ignore-scripts 2>&1 | tail -3

echo "🔨 Building TypeScript..."
npm run build 2>&1 | tail -5

# Schema first: a release whose code reads new columns must not start against an
# unmigrated database. Migrations are additive and node-pg-migrate is a dev
# dependency, so this runs before the prune. DATABASE_URL comes from .env.
echo "🗄️  Applying database migrations..."
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi
npm run db:migrate 2>&1 | tail -5

echo "🧹 Pruning to production dependencies..."
npm prune --production 2>&1 | tail -3

echo "🔄 Restarting RRDA services: ${SERVICES[*]}"
restart_services

echo "🏥 Waiting ${HEALTH_TIMEOUT}s for services to start..."
sleep "$HEALTH_TIMEOUT"

HEALTHY=false
for i in $(seq 1 $MAX_RETRIES); do
  if all_services_ok; then
    HEALTHY=true
    break
  fi
  echo "  Attempt $i/$MAX_RETRIES: not all services are healthy (retrying in 5s...)"
  sleep 5
done

if [ "$HEALTHY" = true ]; then
  echo "  ✅ Deploy successful — ${NEW_COMMIT:0:8}"
  exit 0
fi

echo "❌ RRDA service failed. Rolling back to ${PREV_COMMIT:0:8}..."
git checkout "$PREV_COMMIT"
npm ci --ignore-scripts 2>&1 | tail -3
npm run build 2>&1 | tail -5
npm prune --production 2>&1 | tail -3
restart_services
sleep "$HEALTH_TIMEOUT"

echo "  ❌ Deploy FAILED — Rolled back to ${PREV_COMMIT:0:8}"
exit 1
