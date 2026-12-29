#!/usr/bin/env bash
# Connect the family Google Calendar to Little Heroes on the Pi.
#   bash ~/apps/little-heroes/current/scripts/pi/set-calendar.sh
# Asks for the calendar's "Secret address in iCal format" (typed text stays hidden), saves it
# as GOOGLE_CALENDAR_ICS_URL in ~/apps/little-heroes.env, does the same for an optional calendar of
# the whole family (GOOGLE_FAMILY_CALENDAR_ICS_URL), restarts the app and prints what the
# Fridge Display will show this week.
set -euo pipefail
APP_DIR="${APP_DIR:-$HOME/apps/little-heroes/current}"
ENV_FILE="${ENV_FILE:-$HOME/apps/little-heroes.env}"

saved() { # saved NAME -> the address in ENV_FILE, or nothing
  [[ -f "$ENV_FILE" ]] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1
}

# Download to a temp file first: piping curl into head/grep under pipefail reports a
# good download as a failure when the reader stops early (curl error 23).
ics="$(mktemp)"
tmp="$(mktemp)"
trap 'rm -f "$ics" "$tmp"' EXIT

ask() { # ask -> reads an address without showing it, into URL
  read -rsp "then press Enter: " URL
  echo
  URL="$(printf '%s' "$URL" | tr -d '[:space:]\r"'"'"'<>')"
}

check() { # check URL -> stops the script unless a calendar can be read there
  local url="$1" status
  if [[ ! "$url" =~ ^https://[^[:space:]]+\.ics$ ]]; then
    echo "That doesn't look like an iCal address (https://... ending in .ics). Nothing was changed." >&2
    exit 1
  fi
  status="$(curl -sS -L --max-time 30 -o "$ics" -w '%{http_code}' "$url" || true)"
  if [[ "$status" == "404" || "$status" == "403" || "$status" == "401" ]]; then
    echo "Google says that address doesn't exist (HTTP $status). That usually means it's the *public* address," >&2
    echo "or the secret address was reset. In Google Calendar > Settings > your calendar > Integrate calendar," >&2
    echo "copy the one under \"Secret address in iCal format\" (it ends in basic.ics). Nothing was changed." >&2
    exit 1
  fi
  if [[ "$status" != "200" ]] || ! grep -q 'BEGIN:VCALENDAR' "$ics"; then
    echo "Couldn't read a calendar from that address (HTTP ${status:-no answer}). Check the Pi's internet and try again. Nothing was changed." >&2
    exit 1
  fi
  echo "Found your calendar ($(grep -c '^BEGIN:VEVENT' "$ics" || true) events)."
}

MAIN="$(saved GOOGLE_CALENDAR_ICS_URL)"
FAMILY="$(saved GOOGLE_FAMILY_CALENDAR_ICS_URL)"

echo "Paste the secret iCal address (it starts with https://calendar.google.com/calendar/ical/ and ends in .ics),"
[[ -z "$MAIN" ]] || echo "or leave it empty to keep the calendar you have,"
ask
if [[ -n "$URL" || -z "$MAIN" ]]; then
  check "$URL"
  MAIN="$URL"
fi

echo
echo "Optional: a second calendar that the whole family shares. Its events show for every kid."
echo "You don't need this if the first calendar is the one called \"Family\"."
if [[ -n "$FAMILY" ]]; then
  echo "Paste its secret iCal address, leave it empty to keep the one you have, or type none to remove it,"
else
  echo "Paste its secret iCal address, or leave it empty to skip this,"
fi
ask
if [[ "$URL" == "none" ]]; then
  FAMILY=""
elif [[ -n "$URL" ]]; then
  check "$URL"
  FAMILY="$URL"
fi

touch "$ENV_FILE"
chmod 600 "$ENV_FILE"
grep -v -e '^GOOGLE_CALENDAR_ICS_URL=' -e '^GOOGLE_FAMILY_CALENDAR_ICS_URL=' "$ENV_FILE" > "$tmp" || true
printf 'GOOGLE_CALENDAR_ICS_URL=%s\n' "$MAIN" >> "$tmp"
printf 'GOOGLE_FAMILY_CALENDAR_ICS_URL=%s\n' "$FAMILY" >> "$tmp"
cat "$tmp" > "$ENV_FILE"
echo "Saved to $ENV_FILE."

systemctl --user restart little-heroes.service
echo "Restarted the app."

cd "$APP_DIR"
node --env-file="$ENV_FILE" scripts/pi/calendar-prep.mjs --check
