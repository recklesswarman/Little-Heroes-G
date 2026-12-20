#!/usr/bin/env bash
# Pulls Little Heroes code (an exact commit SHA or main), builds it in an isolated
# release directory, swaps ~/apps/little-heroes/current atomically, restarts the Pi
# app service, and rolls back automatically if /healthz fails.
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
BASE_DIR="$HOME/apps/little-heroes"
REPO_DIR="$BASE_DIR/repo"
RELEASES_DIR="$BASE_DIR/releases"
CURRENT_LINK="$BASE_DIR/current"
REPO_URL="${LITTLE_HEROES_REPO_URL:-https://github.com/recklesswarman/Little-Heroes-G.git}"
HEALTHZ_URL="${LITTLE_HEROES_HEALTHZ_URL:-http://127.0.0.1:3000/healthz}"
HEALTHZ_ATTEMPTS="${LITTLE_HEROES_HEALTHZ_ATTEMPTS:-30}"
HEALTHZ_INTERVAL="${LITTLE_HEROES_HEALTHZ_INTERVAL:-2}"
KEEP_RELEASES="${LITTLE_HEROES_KEEP_RELEASES:-3}"

LOCK_DIR="${XDG_RUNTIME_DIR:-$HOME/.cache}"
if [ ! -d "$LOCK_DIR" ] || [ ! -w "$LOCK_DIR" ]; then
  LOCK_DIR="/tmp"
fi
LOCK_FILE="${PI_UPDATE_LOCK_FILE:-$LOCK_DIR/little-heroes-update.lock}"
LOCK_WAIT_SECONDS="${PI_UPDATE_LOCK_WAIT_SECONDS:-300}"

NTFY="${PI_ALERTS_URL:-http://192.168.1.163:8090/pi-alerts}"
NTFY_TOKEN_FILE="${PI_ALERTS_TOKEN_FILE:-$HOME/.config/ntfy/pi-scripts-token}"
NTFY_AUTH="Authorization: Bearer $(cat "$NTFY_TOKEN_FILE" 2>/dev/null || true)"
notify(){ curl -s -m 10 -H "$NTFY_AUTH" -H "Title: $1" -H "Tags: $2" -d "$3" "$NTFY" >/dev/null || true; }

BUILD_DIR=""
CLEANUP_BUILD_DIR=0
SWAPPED=0
PREV_RELEASE=""
BACKUP_DIR=""
TMP_LINK=""
ROLLBACK_ALERT_SENT=0
CHILD_PID=""

atomic_swap_current() {
  local target="$1"
  local link_tmp
  link_tmp="${BASE_DIR}/.current.tmp.$$"
  rm -f "$link_tmp"
  ln -s "$target" "$link_tmp"
  mv -Tf "$link_tmp" "$CURRENT_LINK"
}

wait_for_healthz() {
  local i
  for i in $(seq 1 "$HEALTHZ_ATTEMPTS"); do
    if curl -fsS -m 5 "$HEALTHZ_URL" >/dev/null 2>&1; then
      return 0
    fi
    if [ "$i" -lt "$HEALTHZ_ATTEMPTS" ]; then
      sleep "$HEALTHZ_INTERVAL"
    fi
  done
  return 1
}

cleanup_staging() {
  if [ -n "$TMP_LINK" ]; then
    rm -f "$TMP_LINK" || true
    TMP_LINK=""
  fi
  if [ "$CLEANUP_BUILD_DIR" -eq 1 ] && [ -n "$BUILD_DIR" ] && [ -d "$BUILD_DIR" ]; then
    rm -rf "$BUILD_DIR" || true
    CLEANUP_BUILD_DIR=0
  fi
}

on_interrupt() {
  trap - ERR
  if [ -n "$CHILD_PID" ]; then
    kill "$CHILD_PID" 2>/dev/null || true
    wait "$CHILD_PID" 2>/dev/null || true
    CHILD_PID=""
  fi
  cleanup_staging
  echo "Little Heroes update interrupted; cleaned up staging build and exiting." >&2
  exit 130
}

on_err() {
  cleanup_staging
  if [ "$SWAPPED" -eq 1 ] && [ "$ROLLBACK_ALERT_SENT" -eq 0 ] && [ -n "$PREV_RELEASE" ] && [ -d "$PREV_RELEASE" ]; then
    atomic_swap_current "$PREV_RELEASE" || true
    local svc="little-heroes.service"
    systemctl --user restart "$svc" >/dev/null 2>&1 || true
  fi
  if [ "$ROLLBACK_ALERT_SENT" -eq 0 ]; then
    notify "Little Heroes update FAILED" warning "Update to $TARGET_LABEL failed - see journalctl --user -u little-heroes"
  fi
}

trap on_interrupt INT TERM
trap on_err ERR

mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
if ! flock -w "$LOCK_WAIT_SECONDS" 9; then
  echo "Timed out waiting for Little Heroes update lock ($LOCK_FILE) after ${LOCK_WAIT_SECONDS}s" >&2
  exit 1
fi

# One-time migration from legacy in-place checkout (~/apps/little-heroes/.git)
# to the shared repo + releases/ + current symlink layout.
if [ -d "$BASE_DIR/.git" ] && [ ! -d "$REPO_DIR/.git" ]; then
  MIGRATE_TMP="${BASE_DIR}.migrate.$$"
  mv "$BASE_DIR" "$MIGRATE_TMP"
  mkdir -p "$BASE_DIR" "$RELEASES_DIR"
  mv "$MIGRATE_TMP" "$REPO_DIR"
  if [ ! -e "$CURRENT_LINK" ] && [ ! -L "$CURRENT_LINK" ] && [ -f "$REPO_DIR/server.js" ] && [ -f "$REPO_DIR/dist/index.html" ]; then
    atomic_swap_current "$REPO_DIR"
  fi
fi

mkdir -p "$BASE_DIR" "$RELEASES_DIR"
if [ ! -d "$REPO_DIR/.git" ]; then
  git clone -q "$REPO_URL" "$REPO_DIR"
fi

if [ -n "$TARGET_SHA" ]; then
  git -C "$REPO_DIR" fetch -q origin "$TARGET_SHA"
  RELEASE_SHA="$(git -C "$REPO_DIR" rev-parse --verify "${TARGET_SHA}^{commit}")"
  if [ "$RELEASE_SHA" != "$TARGET_SHA" ]; then
    echo "Resolved commit ($RELEASE_SHA) does not match requested SHA ($TARGET_SHA)" >&2
    exit 1
  fi
else
  git -C "$REPO_DIR" fetch -q origin "$BRANCH"
  RELEASE_SHA="$(git -C "$REPO_DIR" rev-parse --verify "origin/${BRANCH}^{commit}")"
fi
git -C "$REPO_DIR" update-ref "refs/deploy/$RELEASE_SHA" "$RELEASE_SHA"

if [ -L "$CURRENT_LINK" ]; then
  PREV_RELEASE="$(readlink -f "$CURRENT_LINK" || true)"
fi

RELEASE_DIR="$RELEASES_DIR/$RELEASE_SHA"
REDEPLOY_ACTIVE=0
RELEASE_DIR_REAL=""
if [ -e "$RELEASE_DIR" ]; then
  RELEASE_DIR_REAL="$(readlink -f "$RELEASE_DIR" || printf '%s' "$RELEASE_DIR")"
fi
if [ -n "$PREV_RELEASE" ] && [ "$PREV_RELEASE" = "$RELEASE_DIR_REAL" ]; then
  REDEPLOY_ACTIVE=1
  BUILD_DIR="$RELEASES_DIR/.staging-${RELEASE_SHA}-$$"
  rm -rf "$BUILD_DIR"
else
  rm -rf "$RELEASE_DIR"
  BUILD_DIR="$RELEASE_DIR"
fi
CLEANUP_BUILD_DIR=1

git clone -q --no-checkout "$REPO_DIR" "$BUILD_DIR"
git -C "$BUILD_DIR" checkout -q --detach "$RELEASE_SHA"
ACTUAL_SHA="$(git -C "$BUILD_DIR" rev-parse HEAD)"
if [ "$ACTUAL_SHA" != "$RELEASE_SHA" ]; then
  echo "Checked out HEAD ($ACTUAL_SHA) does not match requested SHA ($RELEASE_SHA)" >&2
  exit 1
fi

cd "$BUILD_DIR"
npm ci --no-audit --no-fund --loglevel=error &
CHILD_PID=$!
wait "$CHILD_PID"
CHILD_PID=""

# Build with the Pi's settings so VITE_* values (e.g. Umami) are baked in; only VITE_*
# names ever reach the browser bundle.
# shellcheck source=/dev/null
( set -a; [ -f "$HOME/apps/little-heroes.env" ] && . "$HOME/apps/little-heroes.env"; set +a; exec npm run build --silent >/dev/null ) &
CHILD_PID=$!
wait "$CHILD_PID"
CHILD_PID=""

if [ ! -f "$BUILD_DIR/server.js" ] || [ ! -f "$BUILD_DIR/dist/index.html" ]; then
  echo "Build verification failed: server.js and dist/index.html must exist in $BUILD_DIR" >&2
  exit 1
fi

if [ "$REDEPLOY_ACTIVE" -eq 1 ]; then
  BACKUP_DIR="$RELEASES_DIR/${RELEASE_SHA}.prev.$$"
  mv "$RELEASE_DIR" "$BACKUP_DIR"
  PREV_RELEASE="$BACKUP_DIR"
  mv "$BUILD_DIR" "$RELEASE_DIR"
  BUILD_DIR="$RELEASE_DIR"
  cd "$RELEASE_DIR"
fi

# Keep the installed copies of Pi helper scripts in step with the release.
mkdir -p "$HOME/bin" "$HOME/.config/systemd/user" "$HOME/.config/systemd/user/little-heroes.service.d"
install -m 0755 scripts/pi/update-little-heroes.sh "$HOME/bin/update-little-heroes.sh"
install -m 0755 scripts/pi/notify-pi-alert.sh "$HOME/bin/notify-pi-alert.sh"
# Failure alert and current-release drop-ins keep any custom Pi little-heroes.service intact
# while ensuring WorkingDirectory=%h/apps/little-heroes/current and OnFailure= are active.
install -m 0644 scripts/pi/little-heroes.service.d/pi-alert.conf "$HOME/.config/systemd/user/little-heroes.service.d/pi-alert.conf"
install -m 0644 scripts/pi/little-heroes.service.d/current-release.conf "$HOME/.config/systemd/user/little-heroes.service.d/current-release.conf"
if [ ! -f "$HOME/.config/systemd/user/little-heroes.service" ]; then
  install -m 0644 scripts/pi/little-heroes.service "$HOME/.config/systemd/user/little-heroes.service"
fi
for unit in pi-alert@.service \
            little-heroes-weekly-report.service little-heroes-weekly-report.timer \
            little-heroes-calendar-prep.service little-heroes-calendar-prep.timer \
            little-heroes-school-calendar.service little-heroes-school-calendar.timer; do
  install -m 0644 "scripts/pi/$unit" "$HOME/.config/systemd/user/$unit"
done

# Atomically swap ~/apps/little-heroes/current to the verified release.
TMP_LINK="${BASE_DIR}/.current.tmp.$$"
ln -s "$RELEASE_DIR" "$TMP_LINK"
mv -Tf "$TMP_LINK" "$CURRENT_LINK"
TMP_LINK=""
SWAPPED=1
CLEANUP_BUILD_DIR=0

systemctl --user daemon-reload
systemctl --user enable --now little-heroes-weekly-report.timer
systemctl --user enable --now little-heroes-calendar-prep.timer
systemctl --user enable --now little-heroes-school-calendar.timer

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

# Wait up to ~60s for the server to answer /healthz; automatically roll back on failure.
if ! wait_for_healthz; then
  echo "Little Heroes did not answer /healthz within $((HEALTHZ_ATTEMPTS * HEALTHZ_INTERVAL))s for $RELEASE_SHA" >&2
  if [ -n "$PREV_RELEASE" ] && [ -d "$PREV_RELEASE" ] && [ "$PREV_RELEASE" != "$RELEASE_DIR" ]; then
    echo "Rolling back $CURRENT_LINK to previous release $PREV_RELEASE" >&2
    atomic_swap_current "$PREV_RELEASE"
    systemctl --user restart little-heroes.service || true
    rm -rf "$RELEASE_DIR" || true
    if wait_for_healthz; then
      ROLLBACK_ALERT_SENT=1
      notify "Little Heroes rolled back" warning "Deploy of $TARGET_LABEL failed /healthz; automatically rolled back to $(basename "$PREV_RELEASE") and /healthz recovered."
      echo "Rollback to $PREV_RELEASE succeeded and /healthz recovered." >&2
    else
      ROLLBACK_ALERT_SENT=1
      notify "Little Heroes rollback FAILED" warning "Deploy of $TARGET_LABEL failed /healthz and rollback to $(basename "$PREV_RELEASE") also failed /healthz - see journalctl --user -u little-heroes"
      echo "Rollback to $PREV_RELEASE failed /healthz!" >&2
    fi
  fi
  exit 1
fi

# Healthy deploy: remove any redeploy backup and prune older releases, keeping the 3 most recent
# (always preserving the active target of current).
touch "$RELEASE_DIR"
ACTIVE_REAL="$(readlink -f "$CURRENT_LINK" || true)"
if [ -n "$BACKUP_DIR" ] && [ -d "$BACKUP_DIR" ] && [ "$(readlink -f "$BACKUP_DIR" || true)" != "$ACTIVE_REAL" ]; then
  rm -rf "$BACKUP_DIR"
fi

max_other=$((KEEP_RELEASES - 1))
if [ "$max_other" -lt 0 ]; then
  max_other=0
fi
other_kept=0
while IFS= read -r dir; do
  [ -n "$dir" ] || continue
  dir_real="$(readlink -f "$dir" || printf '%s' "$dir")"
  if [ "$dir_real" = "$ACTIVE_REAL" ]; then
    continue
  fi
  if [ "$other_kept" -lt "$max_other" ]; then
    other_kept=$((other_kept + 1))
  else
    rm -rf "$dir"
  fi
done < <(find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%T@\t%p\n' | sort -rn | cut -f2-)

notify "Little Heroes updated" rocket "Now running $(git -C "$RELEASE_DIR" log -1 --format='%h %s' | cut -c1-80)"
echo "Little Heroes is running $(git -C "$RELEASE_DIR" log -1 --oneline)"
