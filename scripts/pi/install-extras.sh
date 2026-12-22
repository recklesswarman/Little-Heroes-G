#!/usr/bin/env bash
# Pi desktop extras for Little Heroes. Run from the app folder (~/apps/little-heroes) by
# update-little-heroes.sh and by the "Deploy to family Pi" workflow. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/../.."
NTFY="${PI_ALERTS_URL:-http://192.168.1.163:8090/pi-alerts}"
NTFY_TOKEN_FILE="${PI_ALERTS_TOKEN_FILE:-$HOME/.config/ntfy/pi-scripts-token}"
notify_deploy_err() {
  if [ "${PI_DEPLOY_ALERT_HANDLED:-0}" = "1" ]; then
    return
  fi
  local curl_args=(-s -m 10 -H "Title: Little Heroes install-extras FAILED" -H "Tags: warning")
  if [ -r "$NTFY_TOKEN_FILE" ]; then
    local token
    token="$(tr -d '\r\n' < "$NTFY_TOKEN_FILE" 2>/dev/null || true)"
    [ -n "$token" ] && curl_args+=(-H "Authorization: Bearer $token")
  fi
  curl "${curl_args[@]}" -d "install-extras.sh failed on $(hostname 2>/dev/null || echo unknown) (line $1)" "$NTFY" >/dev/null 2>&1 || true
}
trap 'notify_deploy_err "$LINENO"' ERR

mkdir -p "$HOME/bin" "$HOME/.config/systemd/user"
install -m 0755 scripts/pi/notify-pi-alert.sh "$HOME/bin/notify-pi-alert.sh"
install -m 0644 scripts/pi/pi-alert@.service "$HOME/.config/systemd/user/pi-alert@.service"
# Evening "get ready for tomorrow" calendar heads-up (scripts/pi/calendar-prep.mjs, 6:30 PM)
# and district school calendar (no-school days, refreshed July 1 and August 1).
for unit in little-heroes-calendar-prep.service little-heroes-calendar-prep.timer \
            little-heroes-school-calendar.service little-heroes-school-calendar.timer; do
  install -m 0644 "scripts/pi/$unit" "$HOME/.config/systemd/user/$unit"
done
systemctl --user daemon-reload
systemctl --user enable --now little-heroes-calendar-prep.timer
systemctl --user enable --now little-heroes-school-calendar.timer
if [ ! -f "${SCHOOL_CALENDAR_FILE:-$HOME/apps/little-heroes-school-calendar.json}" ]; then
  systemctl --user start --no-block little-heroes-school-calendar.service
fi
# Math Lab: offline copies of the PhET math sims (served at /phet/ by the app). Downloads only the
# missing ones, in the background; run `node scripts/pi/phet-sims.mjs --force` to update them.
# The log stays outside ~/apps/phet, which the app serves publicly at /phet/.
nohup node scripts/pi/phet-sims.mjs >"$HOME/apps/phet-download.log" 2>&1 &
# Voice extras: Kokoro bedtime voice + Moonshine reading check (scripts/pi/setup-voice-extras.sh).
# First time: installs in the background (~400 MB). After that: keeps the service file current.
# A venv whose python binary exists but can no longer import the packages (e.g. a Pi OS
# package upgrade bumped the system Python minor version out from under it, which leaves
# the venv's bin/python in place but orphans its site-packages) is treated the same as a
# missing install below, so the next deploy self-heals it instead of restarting a service
# that will keep 500ing on every request.
VOICE_PY="$HOME/apps/voice-extras/venv/bin/python"
voice_installed=0
if [ -x "$VOICE_PY" ] && "$VOICE_PY" -c 'import kokoro_onnx, moonshine_onnx' >/dev/null 2>&1; then
  voice_installed=1
fi
if [ "$voice_installed" -eq 1 ]; then
  voice_changed=0
  if ! cmp -s scripts/pi/voice-extras/voice_extras.py "$HOME/apps/voice-extras/voice_extras.py"; then
    install -m 0644 scripts/pi/voice-extras/voice_extras.py "$HOME/apps/voice-extras/voice_extras.py"
    voice_changed=1
  fi
  if ! cmp -s scripts/pi/little-heroes-voice-extras.service "$HOME/.config/systemd/user/little-heroes-voice-extras.service"; then
    install -m 0644 scripts/pi/little-heroes-voice-extras.service "$HOME/.config/systemd/user/little-heroes-voice-extras.service"
    systemctl --user daemon-reload
    voice_changed=1
  fi
  if [ "$voice_changed" -eq 1 ]; then
    systemctl --user restart little-heroes-voice-extras.service
  fi
else
  mkdir -p "$HOME/apps/voice-extras"
  status_file="$HOME/apps/voice-extras/setup.status"
  printf 'status=running\nstarted_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$status_file"
  nohup bash -c '
    set +e
    bash "$1"
    rc=$?
    if [ "$rc" -eq 0 ]; then
      printf "status=ok\nexit_code=0\nfinished_at=%s\n" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$2"
    else
      printf "status=failed\nexit_code=%s\nfinished_at=%s\n" "$rc" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$2"
      curl_args=(-s -m 10 -H "Title: Little Heroes voice-extras setup FAILED" -H "Tags: warning")
      if [ -r "$4" ]; then
        token="$(tr -d "\r\n" < "$4" 2>/dev/null || true)"
        [ -n "$token" ] && curl_args+=(-H "Authorization: Bearer $token")
      fi
      curl "${curl_args[@]}" -d "setup-voice-extras.sh failed on $(hostname 2>/dev/null || echo unknown) (exit $rc) - see $HOME/apps/voice-extras/setup.log" "$3" >/dev/null 2>&1 || true
    fi
    exit "$rc"
  ' _ "scripts/pi/setup-voice-extras.sh" "$status_file" "$NTFY" "$NTFY_TOKEN_FILE" >"$HOME/apps/voice-extras/setup.log" 2>&1 &
fi
# Kids' tablet internet (Pi-hole): let the app manage the tablets' groups (scripts/pi/setup-netguard.sh).
bash scripts/pi/setup-netguard.sh
# Fridge Display: launcher script, app icon, and a "Fridge Display" shortcut on the desktop
# and in the app menu (scripts/pi/fridge-display.sh opens #fridge full screen in Chromium).
install -m 0755 scripts/pi/fridge-display.sh "$HOME/bin/fridge-display.sh"
mkdir -p "$HOME/.local/share/icons" "$HOME/.local/share/applications" "$HOME/Desktop"
install -m 0644 public/icon-512.png "$HOME/.local/share/icons/little-heroes.png"
sed "s#@HOME@#$HOME#g" scripts/pi/little-heroes-fridge.desktop > "$HOME/.local/share/applications/little-heroes-fridge.desktop"
install -m 0755 "$HOME/.local/share/applications/little-heroes-fridge.desktop" "$HOME/Desktop/little-heroes-fridge.desktop"
if command -v gio >/dev/null 2>&1; then
  if ! gio set "$HOME/Desktop/little-heroes-fridge.desktop" metadata::trusted true; then
    echo "Warning: gio set metadata::trusted failed for $HOME/Desktop/little-heroes-fridge.desktop" >&2
  fi
else
  echo "Warning: gio not found; skipping metadata::trusted for $HOME/Desktop/little-heroes-fridge.desktop" >&2
fi
# Let the desktop open the shortcut without an "Execute?" prompt (pcmanfm / libfm).
LIBFM="$HOME/.config/libfm/libfm.conf"
if [ -f "$LIBFM" ] && ! grep -q '^quick_exec=' "$LIBFM"; then
  if ! sed -i '/^\[config\]/a quick_exec=1' "$LIBFM"; then
    echo "Warning: could not update quick_exec in $LIBFM" >&2
  fi
fi
echo "Fridge Display shortcut is on the desktop: $HOME/Desktop/little-heroes-fridge.desktop"
