#!/usr/bin/env bash
# Pulls Little Heroes code (an exact commit SHA or main), rebuilds it, and restarts the Pi app service.
# Usage: update-little-heroes.sh [commit-sha|main]   (or DEPLOY_SHA=<40-hex-sha>; default: main)
set -euo pipefail
SHA_RE='^[0-9a-fA-F]{40}$'
TARGET_SHA=""
BRANCH=""
if [ -n "${DEPLOY_SHA:-}" ]; then
  if [[ ! "$DEPLOY_SHA" =~ $SHA_RE ]]; then
    echo "Invalid DEPLOY_SHA '$DEPLOY_SHA': expected a 40-character hexadecimal commit SHA" >&2
    exit 1
  fi
fi
if [ "$#" -ge 1 ]; then
  if [[ "$1" =~ $SHA_RE ]]; then
    TARGET_SHA="$(printf '%s' "$1" | tr 'A-F' 'a-f')"
  elif [ "$1" = "main" ]; then
    BRANCH="main"
  else
    echo "Invalid target '$1': expected a 40-character hexadecimal commit SHA or 'main'" >&2
    exit 1
  fi
elif [ -n "${DEPLOY_SHA:-}" ]; then
  TARGET_SHA="$(printf '%s' "$DEPLOY_SHA" | tr 'A-F' 'a-f')"
else
  BRANCH="main"
fi
TARGET_LABEL="${TARGET_SHA:-$BRANCH}"
APP_DIR="$HOME/apps/little-heroes"
NTFY="${PI_ALERTS_URL:-http://192.168.1.163:8090/pi-alerts}"
NTFY_TOKEN_FILE="${PI_ALERTS_TOKEN_FILE:-$HOME/.config/ntfy/pi-scripts-token}"
NTFY_AUTH="Authorization: Bearer $(cat "$NTFY_TOKEN_FILE" 2>/dev/null || true)"
notify(){ curl -s -m 10 -H "$NTFY_AUTH" -H "Title: $1" -H "Tags: $2" -d "$3" "$NTFY" >/dev/null || true; }
trap 'notify "Little Heroes update FAILED" warning "Update to $TARGET_LABEL failed - see journalctl --user -u little-heroes"' ERR
if [ ! -d "$APP_DIR/.git" ]; then
  git clone -q https://github.com/recklesswarman/Little-Heroes-G.git "$APP_DIR"
fi
cd "$APP_DIR"
if [ -n "$TARGET_SHA" ]; then
  git fetch -q origin "$TARGET_SHA"
  git checkout -q --detach "$TARGET_SHA"
  ACTUAL_SHA="$(git rev-parse HEAD)"
  if [ "$ACTUAL_SHA" != "$TARGET_SHA" ]; then
    echo "Checked out HEAD ($ACTUAL_SHA) does not match requested SHA ($TARGET_SHA)" >&2
    exit 1
  fi
else
  git fetch -q origin "$BRANCH"
  git checkout -q -B "$BRANCH" "origin/$BRANCH"
fi
npm ci --no-audit --no-fund --loglevel=error
# Build with the Pi's settings so VITE_* values (e.g. Umami) are baked in; only VITE_*
# names ever reach the browser bundle.
( set -a; [ -f "$HOME/apps/little-heroes.env" ] && . "$HOME/apps/little-heroes.env"; set +a; npm run build --silent >/dev/null )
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
# When invoked from deploy-pi.yml (SKIP_INSTALL_EXTRAS=1), the workflow runs install-extras.sh
# once in its own step so failures surface directly without running it twice. For manual runs,
# a failure here is alerted without stopping the app restart below.
if [ "${SKIP_INSTALL_EXTRAS:-0}" != "1" ]; then
  if ! PI_DEPLOY_ALERT_HANDLED=1 bash scripts/pi/install-extras.sh; then
    echo "install-extras.sh failed; restarting the app anyway" >&2
    notify "Little Heroes install-extras FAILED" warning "Pi extras failed during the update to $TARGET_LABEL; the app is still being restarted. See the deploy log."
  fi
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
