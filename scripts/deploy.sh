#!/usr/bin/env bash
# Publish what is on main. Run on the droplet after a PR merges:
#   sudo /opt/anxietycoach/scripts/deploy.sh
# The tablet keeps showing the old version until its next wake, then switches quietly.
# If the new version fails its health check, this rolls back to the previous commit.
set -euo pipefail
# The app runs as its own user, so files that git writes must stay readable to it,
# whatever umask the person running this has (a strict umask took the site down on 12-12).
umask 022
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"
source /etc/anxietycoach/app.env
PORT="${PORT:-8790}"

PREV="$(git rev-parse HEAD)"
git fetch --quiet origin main
git checkout --quiet main
git reset --quiet --hard origin/main
NEW="$(git rev-parse --short HEAD)"

if [[ "$(git rev-parse HEAD)" == "$PREV" ]]; then
  echo "Already on $NEW; nothing to publish."
  exit 0
fi

echo "Testing $NEW before it goes live"
if ! npm test --silent; then
  git reset --quiet --hard "$PREV"
  scripts/notify.sh "Deploy of $NEW stopped: tests failed. Still running $(git rev-parse --short HEAD)." || true
  exit 1
fi

echo "$NEW" > BUILD_ID
systemctl restart anxietycoach
for _ in $(seq 1 15); do
  sleep 1
  if curl -fsS "http://127.0.0.1:$PORT/healthz" | grep -q "\"$NEW\""; then
    echo "Live: $NEW"
    scripts/notify.sh "Published $NEW. The tablet picks it up at its next wake." || true
    exit 0
  fi
done

echo "Health check failed; rolling back to $PREV"
git reset --quiet --hard "$PREV"
git rev-parse --short HEAD > BUILD_ID
systemctl restart anxietycoach
scripts/notify.sh "Deploy of $NEW failed its health check and was rolled back." || true
exit 1
