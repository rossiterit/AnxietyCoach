#!/usr/bin/env bash
# Send a Telegram message to Tony. Token and chat id come from a root-only env file,
# never from the repo:  /etc/anxietycoach/telegram.env  with
#   TELEGRAM_BOT_TOKEN=...
#   TELEGRAM_CHAT_ID=...
# Usage: notify.sh "message text"
set -euo pipefail
ENV_FILE="${TELEGRAM_ENV:-/etc/anxietycoach/telegram.env}"
if [[ -z "${TELEGRAM_BOT_TOKEN:-}" && -r "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
fi
if [[ -z "${TELEGRAM_BOT_TOKEN:-}" || -z "${TELEGRAM_CHAT_ID:-}" ]]; then
  echo "notify: Telegram not configured; message was: $*" >&2
  exit 1
fi
curl -fsS --max-time 20 -o /dev/null \
  "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
  --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
  --data-urlencode "text=AnxietyCoach: $*"
