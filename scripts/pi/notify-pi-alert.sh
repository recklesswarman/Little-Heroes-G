#!/usr/bin/env bash
# Posts Raspberry Pi operational failure alerts to the local ntfy pi-alerts topic
# with a per-unit/key cooldown (default 10 minutes) to prevent alert storms.
#
# Usage:
#   notify-pi-alert.sh <systemd-unit-name>
#   notify-pi-alert.sh --key <key> --title <title> --message <message> [--tags <tags>] [--cooldown <seconds>]
set -uo pipefail

NTFY_URL="${PI_ALERTS_URL:-http://192.168.1.163:8090/pi-alerts}"
TOKEN_FILE="${PI_ALERTS_TOKEN_FILE:-$HOME/.config/ntfy/pi-scripts-token}"
COOLDOWN_DIR="${PI_ALERTS_COOLDOWN_DIR:-${XDG_RUNTIME_DIR:-/tmp}/pi-alert-cooldowns}"
COOLDOWN_SEC="${PI_ALERTS_COOLDOWN_SEC:-600}"

MODE="unit"
UNIT=""
KEY=""
TITLE=""
MESSAGE=""
TAGS="warning"

if [ $# -eq 0 ]; then
  echo "Usage: $0 <systemd-unit-name> | --key <key> --title <title> --message <message>" >&2
  exit 1
fi

if [[ "$1" == --* ]]; then
  MODE="custom"
  while [ $# -gt 0 ]; do
    case "$1" in
      --key) KEY="${2:-}"; shift 2 ;;
      --title) TITLE="${2:-}"; shift 2 ;;
      --message) MESSAGE="${2:-}"; shift 2 ;;
      --tags) TAGS="${2:-warning}"; shift 2 ;;
      --cooldown) COOLDOWN_SEC="${2:-600}"; shift 2 ;;
      *) echo "Unknown option: $1" >&2; exit 1 ;;
    esac
  done
  if [ -z "$KEY" ] || [ -z "$TITLE" ] || [ -z "$MESSAGE" ]; then
    echo "Error: --key, --title, and --message are required" >&2
    exit 1
  fi
else
  UNIT="$1"
  KEY="$UNIT"
fi

# Per-unit/key cooldown file to prevent alert storms (default 10 minutes).
SAFE_KEY="$(printf '%s' "$KEY" | tr -c 'A-Za-z0-9._-' '_')"
mkdir -p "$COOLDOWN_DIR" 2>/dev/null || true
COOLDOWN_FILE="$COOLDOWN_DIR/$SAFE_KEY"
NOW_TS="$(date +%s)"

if [ "$COOLDOWN_SEC" -gt 0 ] 2>/dev/null && [ -f "$COOLDOWN_FILE" ]; then
  LAST_TS="$(cat "$COOLDOWN_FILE" 2>/dev/null || true)"
  if [[ "$LAST_TS" =~ ^[0-9]+$ ]]; then
    ELAPSED=$((NOW_TS - LAST_TS))
    if [ "$ELAPSED" -lt "$COOLDOWN_SEC" ]; then
      echo "pi-alert suppressed for $KEY (cooldown: ${ELAPSED}s/${COOLDOWN_SEC}s)" >&2
      exit 0
    fi
  fi
fi

if [ "$MODE" = "unit" ]; then
  HOST="$(hostname 2>/dev/null || echo unknown)"
  RESULT="$(systemctl --user show -p Result --value "$UNIT" 2>/dev/null || echo unknown)"
  EXEC_STATUS="$(systemctl --user show -p ExecMainStatus --value "$UNIT" 2>/dev/null || true)"
  if [ -n "$EXEC_STATUS" ] && [ "$EXEC_STATUS" != "0" ]; then
    RESULT_LINE="$RESULT (exit $EXEC_STATUS)"
  else
    RESULT_LINE="$RESULT"
  fi
  LOGS="$(journalctl --user -u "$UNIT" -n 15 --no-pager -o short-iso 2>/dev/null || true)"
  if [ -z "$LOGS" ]; then
    LOGS="(no recent journal entries)"
  fi
  TITLE="Pi service failed: $UNIT"
  MESSAGE="$(printf 'Unit: %s\nHost: %s\nResult: %s\n\nRecent logs (last 15 lines):\n%s\n' \
    "$UNIT" "$HOST" "$RESULT_LINE" "$LOGS")"
fi

CURL_ARGS=(
  -fsS -m 10
  -H "Title: $TITLE"
  -H "Tags: $TAGS"
  -H "Priority: high"
)

if [ -r "$TOKEN_FILE" ]; then
  TOKEN="$(tr -d '\r\n' < "$TOKEN_FILE" 2>/dev/null || true)"
  if [ -n "$TOKEN" ]; then
    CURL_ARGS+=(-H "Authorization: Bearer $TOKEN")
  fi
fi

if printf '%s' "$MESSAGE" | curl "${CURL_ARGS[@]}" --data-binary @- "$NTFY_URL" >/dev/null; then
  printf '%s\n' "$NOW_TS" > "$COOLDOWN_FILE" 2>/dev/null || true
  exit 0
else
  rc=$?
  echo "pi-alert failed to notify $NTFY_URL for $KEY (curl exit $rc)" >&2
  exit "$rc"
fi
