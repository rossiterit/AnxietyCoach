#!/usr/bin/env bash
# Nightly encrypted backup of the database and stored files to DigitalOcean Spaces.
# Run by deploy/anxietycoach-backup.timer. Keeps 30 days.
#
# Needs (all root-only, never in the repo):
#   /etc/anxietycoach/app.env        DATA_DIR=...
#   /etc/anxietycoach/backup.env     SPACES_BUCKET=s3://your-bucket  (and optional RETAIN_DAYS)
#   /etc/anxietycoach/backup.key     passphrase for gpg (keep a copy in Tony's password manager)
#   /etc/anxietycoach/s3cfg          s3cmd config with the Spaces access key
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
source /etc/anxietycoach/app.env
source /etc/anxietycoach/backup.env
export DATA_DIR
RETAIN_DAYS="${RETAIN_DAYS:-30}"
KEY_FILE=/etc/anxietycoach/backup.key
S3CFG=/etc/anxietycoach/s3cfg
STATE_DIR=/var/lib/anxietycoach
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
WORK="$(mktemp -d /tmp/anxietycoach-backup.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

fail() {
  "$APP_DIR/scripts/notify.sh" "Backup FAILED at $(date): $1" || true
  echo "backup failed: $1" >&2
  exit 1
}
trap 'fail "line $LINENO"' ERR

mkdir -p "$WORK/backup"
# Snapshot as the app's own user so no root-owned database files are left behind.
chown -R anxietycoach:anxietycoach "$WORK"
runuser -u anxietycoach -- env DATA_DIR="$DATA_DIR" \
  node --disable-warning=ExperimentalWarning "$APP_DIR/scripts/snapshot.js" "$WORK/backup/anxietycoach.db"
# Scanned paperwork and visit notes (Phase 3) live in DATA_DIR/files.
if [[ -d "$DATA_DIR/files" ]]; then cp -a "$DATA_DIR/files" "$WORK/backup/files"; fi
git -C "$APP_DIR" rev-parse --short HEAD > "$WORK/backup/BUILD" 2>/dev/null || true

ARCHIVE="$WORK/anxietycoach-$STAMP.tar.gz.gpg"
tar -C "$WORK" -czf - backup \
  | gpg --batch --yes --symmetric --cipher-algo AES256 --pinentry-mode loopback \
        --passphrase-file "$KEY_FILE" -o "$ARCHIVE"

s3cmd -c "$S3CFG" put --quiet "$ARCHIVE" "$SPACES_BUCKET/anxietycoach/"

# Prune copies older than RETAIN_DAYS.
CUTOFF="$(date -u -d "-$RETAIN_DAYS days" +%Y-%m-%d)"
s3cmd -c "$S3CFG" ls "$SPACES_BUCKET/anxietycoach/" | awk '{print $4}' | while read -r obj; do
  day="$(basename "$obj" | sed -E 's/^anxietycoach-([0-9]{4}-[0-9]{2}-[0-9]{2}).*/\1/')"
  if [[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && "$day" < "$CUTOFF" ]]; then
    s3cmd -c "$S3CFG" del --quiet "$obj"
  fi
done

mkdir -p "$STATE_DIR"
date -u +%Y-%m-%dT%H:%M:%SZ > "$STATE_DIR/last-backup"
echo "backup ok: anxietycoach-$STAMP.tar.gz.gpg"
