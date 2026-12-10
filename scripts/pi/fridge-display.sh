#!/usr/bin/env bash
# Opens the Little Heroes Fridge Display full screen on the Pi's monitor.
# Launched from the "Fridge Display" desktop shortcut (installed by update-little-heroes.sh).
# Close it with Alt+F4 (or the X in the top corner, which goes back to the normal app).
set -u
URL="${FRIDGE_URL:-https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app/#fridge}"
PROFILE="$HOME/.config/little-heroes-fridge"
HEALTHZ_URL="${FRIDGE_HEALTHZ_URL:-http://127.0.0.1:3000/healthz}"
HEALTHZ_ATTEMPTS="${FRIDGE_HEALTHZ_ATTEMPTS:-15}"
HEALTHZ_INTERVAL="${FRIDGE_HEALTHZ_INTERVAL:-2}"
RESTART_DELAY="${FRIDGE_RESTART_DELAY:-5}"
MAX_RESTART_DELAY="${FRIDGE_MAX_RESTART_DELAY:-60}"
MAX_RESTARTS="${FRIDGE_MAX_RESTARTS:-0}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ALERT_HELPER="${PI_ALERT_HELPER:-$HOME/bin/notify-pi-alert.sh}"
if [ ! -x "$ALERT_HELPER" ] && [ -x "$SCRIPT_DIR/notify-pi-alert.sh" ]; then
  ALERT_HELPER="$SCRIPT_DIR/notify-pi-alert.sh"
fi

send_pi_alert() {
  local key="$1" title="$2" message="$3"
  if [ -x "$ALERT_HELPER" ]; then
    "$ALERT_HELPER" --key "$key" --title "$title" --message "$message" --tags warning >/dev/null 2>&1 || true
    return
  fi
  local ntfy="${PI_ALERTS_URL:-http://192.168.1.163:8090/pi-alerts}"
  local token_file="${PI_ALERTS_TOKEN_FILE:-$HOME/.config/ntfy/pi-scripts-token}"
  local curl_args=(-fsS -m 10 -H "Title: $title" -H "Tags: warning")
  if [ -r "$token_file" ]; then
    local token
    token="$(tr -d '\r\n' < "$token_file" 2>/dev/null || true)"
    [ -n "$token" ] && curl_args+=(-H "Authorization: Bearer $token")
  fi
  printf '%s' "$message" | curl "${curl_args[@]}" --data-binary @- "$ntfy" >/dev/null 2>&1 || true
}

# Wait briefly for the local Pi backend services (voice relay, meals, healthz) after boot.
HEALTHZ_OK=0
for _ in $(seq 1 "$HEALTHZ_ATTEMPTS"); do
  if curl -fsS -m 2 "$HEALTHZ_URL" >/dev/null 2>&1; then
    HEALTHZ_OK=1
    break
  fi
  sleep "$HEALTHZ_INTERVAL"
done
if [ "$HEALTHZ_OK" -ne 1 ]; then
  WAIT_SEC=$((HEALTHZ_ATTEMPTS * HEALTHZ_INTERVAL))
  echo "Fridge Display warning: $HEALTHZ_URL did not respond within ${WAIT_SEC}s" >&2
  send_pi_alert "fridge-display-healthz" \
    "Fridge Display: backend unreachable" \
    "Host: $(hostname 2>/dev/null || echo unknown). $HEALTHZ_URL did not respond within ${WAIT_SEC}s before launching Chromium."
fi

BROWSER="${FRIDGE_BROWSER:-}"
if [ -z "$BROWSER" ]; then
  for b in chromium chromium-browser; do
    command -v "$b" >/dev/null 2>&1 && { BROWSER="$b"; break; }
  done
fi
if [ -z "$BROWSER" ]; then
  command -v notify-send >/dev/null 2>&1 && notify-send "Fridge Display" "Chromium is not installed (sudo apt install chromium)."
  send_pi_alert "fridge-display-browser-missing" \
    "Fridge Display: Chromium missing" \
    "Host: $(hostname 2>/dev/null || echo unknown). Neither chromium nor chromium-browser is installed."
  exit 1
fi

# Keep the screen on while the fridge display is open.
command -v xset >/dev/null 2>&1 && [ -n "${DISPLAY:-}" ] && { xset s off; xset -dpms; xset s noblank; } 2>/dev/null

STOP_REQUESTED=0
BROWSER_PID=""
trap 'STOP_REQUESTED=1; [ -n "$BROWSER_PID" ] && kill "$BROWSER_PID" 2>/dev/null || true' TERM INT

restarts=0
delay="$RESTART_DELAY"
while true; do
  start_ts="$(date +%s)"
  "$BROWSER" \
    --user-data-dir="$PROFILE" \
    --kiosk "$URL" \
    --noerrdialogs --disable-infobars --no-first-run \
    --disable-session-crashed-bubble --disable-features=Translate \
    --password-store=basic --check-for-update-interval=31536000 \
    --autoplay-policy=no-user-gesture-required &
  BROWSER_PID=$!
  wait "$BROWSER_PID"
  rc=$?
  BROWSER_PID=""

  # Honor clean user exits (Alt+F4 / window close) and explicit stop signals.
  if [ "$rc" -eq 0 ] || [ "$STOP_REQUESTED" -eq 1 ]; then
    exit 0
  fi

  now_ts="$(date +%s)"
  uptime_sec=$((now_ts - start_ts))
  echo "Fridge Display warning: $BROWSER exited with status $rc after ${uptime_sec}s; restarting in ${delay}s" >&2
  send_pi_alert "fridge-display-crash" \
    "Fridge Display: Chromium crashed (exit $rc)" \
    "Host: $(hostname 2>/dev/null || echo unknown). $BROWSER exited with status $rc after ${uptime_sec}s. Restarting in ${delay}s."

  restarts=$((restarts + 1))
  if [ "$MAX_RESTARTS" -gt 0 ] && [ "$restarts" -ge "$MAX_RESTARTS" ]; then
    exit "$rc"
  fi

  sleep "$delay"
  if [ "$uptime_sec" -ge 60 ]; then
    delay="$RESTART_DELAY"
  else
    delay=$((delay * 2))
    [ "$delay" -gt "$MAX_RESTART_DELAY" ] && delay="$MAX_RESTART_DELAY"
  fi
done
