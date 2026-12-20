#!/usr/bin/env bash
# Pulls the latest Little Heroes code, rebuilds it, and restarts the Pi app service.
# Usage: update-little-heroes.sh [branch]   (default: main)
set -euo pipefail
BRANCH="${1:-main}"
APP_DIR="$HOME/apps/little-heroes"
LOCK_DIR="${XDG_RUNTIME_DIR:-$HOME/.cache}"
if [ ! -d "$LOCK_DIR" ] || [ ! -w "$LOCK_DIR" ]; then
  LOCK_DIR="/tmp"
fi
LOCK_FILE="${PI_UPDATE_LOCK_FILE:-$LOCK_DIR/little-heroes-update.lock}"
LOCK_WAIT_SECONDS="${PI_UPDATE_LOCK_WAIT_SECONDS:-300}"
BUILD_TMP_DIR=""
BUILD_PREV_DIR=""
CHILD_PID=""

NTFY="${PI_ALERTS_URL:-http://192.168.1.163:8090/pi-alerts}"
NTFY_TOKEN_FILE="${PI_ALERTS_TOKEN_FILE:-$HOME/.config/ntfy/pi-scripts-token}"
NTFY_AUTH="Authorization: Bearer $(cat "$NTFY_TOKEN_FILE" 2>/dev/null || true)"
notify(){ curl -s -m 10 -H "$NTFY_AUTH" -H "Title: $1" -H "Tags: $2" -d "$3" "$NTFY" >/dev/null || true; }

cleanup() {
  if [ -n "$BUILD_PREV_DIR" ] && [ -d "$BUILD_PREV_DIR" ] && [ ! -d "$APP_DIR/dist" ]; then
    mv "$BUILD_PREV_DIR" "$APP_DIR/dist" || true
  fi
  if [ -n "$BUILD_TMP_DIR" ]; then
    rm -rf "$BUILD_TMP_DIR"
  fi
  if [ -n "$BUILD_PREV_DIR" ]; then
    rm -rf "$BUILD_PREV_DIR"
  fi
}

on_interrupt() {
  trap - ERR
  if [ -n "$CHILD_PID" ]; then
    kill "$CHILD_PID" 2>/dev/null || true
    wait "$CHILD_PID" 2>/dev/null || true
  fi
  cleanup
  echo "Little Heroes update interrupted; cleaned up staging build and exiting." >&2
  exit 130
}

trap cleanup EXIT
trap on_interrupt INT TERM
trap 'notify "Little Heroes update FAILED" warning "Update to $BRANCH failed - see journalctl --user -u little-heroes"' ERR

mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
if ! flock -w "$LOCK_WAIT_SECONDS" 9; then
  echo "Timed out waiting for Little Heroes update lock ($LOCK_FILE) after ${LOCK_WAIT_SECONDS}s" >&2
  exit 1
fi

if [ ! -d "$APP_DIR/.git" ]; then
  git clone -q https://github.com/recklesswarman/Little-Heroes-G.git "$APP_DIR"
fi
cd "$APP_DIR"
git fetch -q origin "$BRANCH"
git checkout -q -B "$BRANCH" "origin/$BRANCH"
npm ci --no-audit --no-fund --loglevel=error &
CHILD_PID=$!
wait "$CHILD_PID"
CHILD_PID=""

# Build into a staging directory with the Pi's settings so VITE_* values (e.g. Umami) are baked in
# and an interrupted build never leaves a partial dist/ on disk; only VITE_* names ever reach the
# browser bundle.
BUILD_TMP_DIR="$APP_DIR/dist.staging.$$"
BUILD_PREV_DIR="$APP_DIR/dist.prev.$$"
rm -rf "$BUILD_TMP_DIR" "$BUILD_PREV_DIR"
( set -a; [ -f "$HOME/apps/little-heroes.env" ] && . "$HOME/apps/little-heroes.env"; set +a; exec npm run build --silent -- --outDir "$BUILD_TMP_DIR" >/dev/null ) &
CHILD_PID=$!
wait "$CHILD_PID"
CHILD_PID=""

if [ -d "$APP_DIR/dist" ]; then
  mv "$APP_DIR/dist" "$BUILD_PREV_DIR"
fi
mv "$BUILD_TMP_DIR" "$APP_DIR/dist"
rm -rf "$BUILD_PREV_DIR"
BUILD_TMP_DIR=""
BUILD_PREV_DIR=""
# Keep the installed copies of Pi helper scripts in step with the repo.
mkdir -p "$HOME/bin" "$HOME/.config/systemd/user"
install -m 0755 scripts/pi/update-little-heroes.sh "$HOME/bin/update-little-heroes.sh"
install -m 0755 scripts/pi/notify-pi-alert.sh "$HOME/bin/notify-pi-alert.sh"
# Failure alert template and timer units come from the repo. The app's own unit on the Pi is
# left as it is; a drop-in adds OnFailure= so a crash alerts pi-alerts.
mkdir -p "$HOME/.config/systemd/user/little-heroes.service.d"
install -m 0644 scripts/pi/little-heroes.service.d/pi-alert.conf "$HOME/.config/systemd/user/little-heroes.service.d/pi-alert.conf"
for unit in pi-alert@.service \
            little-heroes-weekly-report.service little-heroes-weekly-report.timer \
            little-heroes-calendar-prep.service little-heroes-calendar-prep.timer; do
  install -m 0644 "scripts/pi/$unit" "$HOME/.config/systemd/user/$unit"
done
systemctl --user daemon-reload
systemctl --user enable --now little-heroes-weekly-report.timer
systemctl --user enable --now little-heroes-calendar-prep.timer
# Fridge Display shortcut + launcher and other Pi extras (scripts/pi/install-extras.sh).
# A failure here is alerted but must not stop the app restart below (the new build is already
# in place); the deploy workflow runs install-extras.sh again on its own and fails loudly there.
if ! PI_DEPLOY_ALERT_HANDLED=1 bash scripts/pi/install-extras.sh; then
  echo "install-extras.sh failed; restarting the app anyway" >&2
  notify "Little Heroes install-extras FAILED" warning "Pi extras failed during the update to $BRANCH; the app is still being restarted. See the deploy log."
fi
systemctl --user restart little-heroes.service
# Wait up to ~60s for the server to start listening before declaring the deploy failed
# (a fixed 3s sleep raced the restart when the Pi was busy).
for i in $(seq 1 30); do
  curl -fsS -m 5 http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break
  if [ "$i" -eq 30 ]; then
    echo "Little Heroes did not answer /healthz within 60s" >&2
    curl -fsS -m 5 http://127.0.0.1:3000/healthz >/dev/null
  fi
  sleep 2
done
notify "Little Heroes updated" rocket "Now running $(git log -1 --format='%h %s' | cut -c1-80)"
echo "Little Heroes is running $(git log -1 --oneline)"
