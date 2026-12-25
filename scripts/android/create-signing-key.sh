#!/usr/bin/env bash
# Makes the one permanent key that signs the Android app, and puts it where the release build finds it.
# For the owner, in Google Cloud Shell (https://shell.cloud.google.com), also from a phone:
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/recklesswarman/Little-Heroes-G/main/scripts/android/create-signing-key.sh)
#
# Safe to run again: it carries on with the key it made and never makes a second one.
# The key and its password are only shown to you. The lines at the end are public.
set -euo pipefail

REPO=recklesswarman/Little-Heroes-G
PROJECT=little-heroes-quest-8842
PACKAGE=com.littleheroes.app
ENVIRONMENT=android-release
FOLDER="$HOME/little-heroes-key"
KEY="$FOLDER/little-heroes-signing-key.p12"

say() { printf '\n%s\n' "$*"; }
stop() { say "Stopped: $*" >&2; exit 1; }
pause() { read -rp "$1 Press Enter to go on. " _; }
fingerprint() { KEY_PASSWORD="$password" keytool -list -v -keystore "$KEY" -storepass:env KEY_PASSWORD 2>/dev/null | sed -n "s/^[[:space:]]*$1: //p"; }
opens() { KEY_PASSWORD="$1" keytool -list -keystore "$KEY" -storepass:env KEY_PASSWORD >/dev/null 2>&1; }
firebase() { if command -v firebase >/dev/null; then command firebase "$@"; else npx -y firebase-tools "$@"; fi; }

command -v keytool >/dev/null || stop "keytool is missing. Open https://shell.cloud.google.com and run this there."

say "1 of 4. Sign in to GitHub and Firebase"
if ! command -v gh >/dev/null; then
  say "Installing GitHub's tool. This takes a minute."
  sudo apt-get update -qq && sudo apt-get install -y -qq gh >/dev/null
fi
gh auth status >/dev/null 2>&1 || gh auth login --hostname github.com --git-protocol https --web
[ "$(gh api "repos/$REPO" --jq .permissions.admin)" = true ] || stop "this GitHub account can't change the settings of $REPO."
saved_on_github=$(gh api "repos/$REPO/environments/$ENVIRONMENT/secrets" --jq '.secrets[].name' 2>/dev/null || true)
if [ ! -f "$KEY" ] && grep -qx ANDROID_KEYSTORE_BASE64 <<<"$saved_on_github"; then
  stop "GitHub already has a signing key. A second one would stop the app from updating. Upload your backup to $KEY and run this again."
fi
firebase apps:list ANDROID --project "$PROJECT" >/dev/null 2>&1 || firebase login --no-localhost
firebase apps:list ANDROID --project "$PROJECT" >/dev/null 2>&1 || stop "this Google account can't open the Firebase project $PROJECT."

say "2 of 4. The key and its password"
mkdir -p "$FOLDER" && chmod 700 "$FOLDER"
if [ ! -f "$KEY" ]; then
  password=$(LC_ALL=C tr -dc 'A-HJ-NP-Za-km-z2-9' < <(head -c 4096 /dev/urandom) | cut -c1-24)
  rm -f "$KEY.new"
  KEY_PASSWORD="$password" keytool -genkeypair -keystore "$KEY.new" -storetype PKCS12 -storepass:env KEY_PASSWORD \
    -alias littleheroes -keyalg RSA -keysize 4096 -validity 18250 -dname "CN=Little Heroes" >/dev/null 2>&1 \
    || stop "the key could not be made."
  say "This is the key's password. Copy it into Google Password Manager now:"
  printf '\n    %s\n\n' "$password"
  echo "    Site or app: little-heroes-quest-8842.web.app"
  echo "    Username:    Little Heroes signing key"
  pause "Saved it?"
  clear || true
  mv "$KEY.new" "$KEY"
fi
while true; do
  read -rsp "Paste the password from Google Password Manager: " password; echo
  opens "$password" && break
  echo "That isn't it. Copy it from Google Password Manager again."
done

say "3 of 4. The backup"
echo "Your browser now offers to download the key. Save it, then upload that file to your Google Drive."
echo "The file is no use to anyone without the password."
if command -v cloudshell >/dev/null; then cloudshell download "$KEY" || echo "The download didn't start. The file is $KEY"; else echo "The file is $KEY"; fi
pause "Is the file in Google Drive?"

say "4 of 4. GitHub and Firebase"
echo '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' \
  | gh api -X PUT "repos/$REPO/environments/$ENVIRONMENT" --input - --silent
branches=$(gh api "repos/$REPO/environments/$ENVIRONMENT/deployment-branch-policies" --jq '.branch_policies[].name')
if ! grep -qx main <<<"$branches"; then
  gh api -X POST "repos/$REPO/environments/$ENVIRONMENT/deployment-branch-policies" -f name=main --silent
fi
base64 -w0 "$KEY" | gh secret set ANDROID_KEYSTORE_BASE64 --env "$ENVIRONMENT" --repo "$REPO"
printf %s "$password" | gh secret set ANDROID_KEYSTORE_PASSWORD --env "$ENVIRONMENT" --repo "$REPO"

sha1=$(fingerprint SHA1)
sha256=$(fingerprint SHA256)
unset password
find_app() {
  firebase apps:list ANDROID --project "$PROJECT" --json \
    | python3 -c 'import json, sys; print(next((a["appId"] for a in json.load(sys.stdin)["result"] if a.get("packageName", a.get("namespace")) == sys.argv[1]), ""))' "$PACKAGE"
}
app=$(find_app)
if [ -z "$app" ]; then
  firebase apps:create ANDROID "Little Heroes" --package-name "$PACKAGE" --project "$PROJECT" >/dev/null
  app=$(find_app)
fi
[ -n "$app" ] || stop "Firebase didn't list the app. Run this again in a minute."
known=$(firebase apps:android:sha:list "$app" --project "$PROJECT" --json | tr -d ':' | tr '[:upper:]' '[:lower:]')
for print in "$sha1" "$sha256"; do
  plain=$(tr -d ':' <<<"$print" | tr '[:upper:]' '[:lower:]')
  grep -q "$plain" <<<"$known" || firebase apps:android:sha:create "$app" "$plain" --project "$PROJECT" >/dev/null
done
config=$(firebase apps:sdkconfig ANDROID "$app" --project "$PROJECT")
# Type 3 is the web client, the one the app signs in to Google with.
web_client=$(python3 -c 'import re, sys; print(next(iter(re.findall(r"\"client_id\":\s*\"([^\"]+)\",\s*\"client_type\":\s*3", sys.stdin.read())), "none"))' <<<"$config")

say "Done. Copy these lines to Claude. They are public, so that is safe:"
printf '\nAPP %s\nSHA1 %s\nSHA256 %s\nWEB_CLIENT %s\n' "$app" "$sha1" "$sha256" "$web_client"
say "Never send anyone the key file or its password, Claude included."
