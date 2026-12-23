#!/usr/bin/env bash
# G-09 smoke test: proves the images do what the README says they do.
#
#   api image     lean: no git, no tsx
#   worker image  git present, runs as the unprivileged node user, clones
#                 directory writable, compiled CLI scripts start under node,
#                 and a real shallow clone of a small public repository works
#
# Run from the repository root: scripts/docker-smoke.sh
# CI runs it in .github/workflows/docker-smoke.yml. G-01 (automatic deep
# analysis) must not be enabled until this passes.
set -euo pipefail

API_IMAGE="${API_IMAGE:-rrda-api:smoke}"
WORKER_IMAGE="${WORKER_IMAGE:-rrda-worker:smoke}"
SMOKE_REPO="${SMOKE_REPO:-https://github.com/octocat/Hello-World}"

fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
pass() { echo "ok: $*"; }

docker build --target runtime -t "$API_IMAGE" .
docker build --target worker -t "$WORKER_IMAGE" .

# --- api image stays lean -------------------------------------------------
if docker run --rm --entrypoint sh "$API_IMAGE" -c 'command -v git' >/dev/null 2>&1; then
  fail "api image contains git"
fi
pass "api image has no git"

# --- no dev tooling in either image ---------------------------------------
for image in "$API_IMAGE" "$WORKER_IMAGE"; do
  if docker run --rm --entrypoint sh "$image" -c 'test -e node_modules/.bin/tsx'; then
    fail "$image contains tsx"
  fi
done
pass "no tsx in api or worker image"

# --- worker image ---------------------------------------------------------
docker run --rm --entrypoint git "$WORKER_IMAGE" --version >/dev/null || fail "worker image has no git"
pass "worker image has git"

docker run --rm --entrypoint sh "$WORKER_IMAGE" -c 'test "$(id -un)" = node && test -w /app/clones' \
  || fail "worker does not run as node with a writable /app/clones"
pass "worker runs as node with a writable clones directory"

# Every compiled CLI entry point exists and parses under plain node.
for script in scanners/run.js scripts/run-deep-analysis.js scripts/seed-demo.js \
              scripts/test-alerts.js scripts/send-digest.js scripts/send-weekly-report.js; do
  docker run --rm --entrypoint node "$WORKER_IMAGE" --check "dist/$script" \
    || fail "dist/$script is missing or does not parse"
done
pass "compiled CLI scripts present and valid"

# A real shallow clone through the product's own cloner, inside the image.
docker run --rm --entrypoint node "$WORKER_IMAGE" --input-type=module -e "
  const { RepoCloner } = await import('./dist/analyzers/RepoCloner.js');
  const result = await new RepoCloner().clone('${SMOKE_REPO}');
  if (!result.success) { console.error(result.error); process.exit(1); }
  console.log('cloned to', result.localPath, result.sizeMB.toFixed(2), 'MB');
" || fail "clone of ${SMOKE_REPO} failed inside the worker image"
pass "worker image cloned ${SMOKE_REPO}"

echo "SMOKE PASS"
