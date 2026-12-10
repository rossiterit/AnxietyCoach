#!/usr/bin/env bash
# Restore from a backup. Stops the app, swaps the database (keeping the old one aside), restarts.
#   scripts/restore.sh                       # newest backup in Spaces
#   scripts/restore.sh anxietycoach-2026-12-10T070000Z.tar.gz.gpg
# Test this on a fresh droplet before launch (Phase 4).
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
source /etc/anxietycoach/app.env
source /etc/anxietycoach/backup.env
S3CFG=/etc/anxietycoach/s3cfg
WORK="$(mktemp -d /tmp/anxietycoach-restore.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

NAME="${1:-}"
if [[ -z "$NAME" ]]; then
  NAME="$(s3cmd -c "$S3CFG" ls "$SPACES_BUCKET/anxietycoach/" | awk '{print $4}' | sort | tail -1 | xargs basename)"
fi
echo "Restoring $NAME"
s3cmd -c "$S3CFG" get --quiet "$SPACES_BUCKET/anxietycoach/$NAME" "$WORK/archive.gpg"
gpg --batch --pinentry-mode loopback --passphrase-file /etc/anxietycoach/backup.key \
    -d "$WORK/archive.gpg" | tar -C "$WORK" -xzf -

systemctl stop anxietycoach
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
if [[ -f "$DATA_DIR/anxietycoach.db" ]]; then
  mkdir -p "$DATA_DIR/pre-restore-$STAMP"
  mv "$DATA_DIR"/anxietycoach.db* "$DATA_DIR/pre-restore-$STAMP/"
fi
cp "$WORK/backup/anxietycoach.db" "$DATA_DIR/anxietycoach.db"
if [[ -d "$WORK/backup/files" ]]; then
  [[ -d "$DATA_DIR/files" ]] && mv "$DATA_DIR/files" "$DATA_DIR/pre-restore-$STAMP/files"
  cp -a "$WORK/backup/files" "$DATA_DIR/files"
fi
chown -R anxietycoach:anxietycoach "$DATA_DIR"
systemctl start anxietycoach
sleep 2
curl -fsS "http://127.0.0.1:${PORT:-8790}/healthz" && echo && echo "Restored $NAME (old data kept in pre-restore-$STAMP)."
