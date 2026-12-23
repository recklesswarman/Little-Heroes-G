#!/usr/bin/env bash
# Installs the Pi's voice extras: Kokoro (pre-read bedtime stories with word timings) and
# Moonshine (fast speech-to-text for the Read-Along reading check). Both are free and open
# (Kokoro: Apache 2.0, kokoro-onnx: MIT, Moonshine: MIT). About 400 MB of downloads, once.
# Piper and whisper.cpp stay as they are; the app falls back to them (and the browser voice).
#
# Run from the app folder: bash scripts/pi/setup-voice-extras.sh   (install-extras.sh runs it
# in the background the first time). Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/../.."
DIR="$HOME/apps/voice-extras"
MODELS="$DIR/models"
STATUS_FILE="$DIR/setup.status"
RELEASE="${VOICE_EXTRAS_RELEASE_URL:-https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0}"
CHECKSUMS_FILE="scripts/pi/voice-extras/SHA256SUMS"
REQUIREMENTS_FILE="scripts/pi/voice-extras/requirements.txt"
mkdir -p "$MODELS" "$HOME/.config/systemd/user"

printf 'status=running\nstarted_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATUS_FILE"
record_voice_status() {
  local rc=$?
  if [ "$rc" -eq 0 ]; then
    printf 'status=ok\nexit_code=0\nfinished_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATUS_FILE"
  else
    printf 'status=failed\nexit_code=%s\nfinished_at=%s\n' "$rc" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATUS_FILE"
  fi
}
trap record_voice_status EXIT

command -v ffmpeg >/dev/null 2>&1 || sudo -n apt-get install -y ffmpeg python3-venv >/dev/null 2>&1 || true
# Only `python` existing isn't enough to call the venv usable: a venv whose pip bootstrap
# never completed (e.g. ensurepip's wheels weren't available system-wide at creation time)
# leaves `bin/python` in place with no `bin/pip`, so every later run just hit "No such file
# or directory" on the install step below and quietly left the venv empty forever. Recreate
# the venv whenever pip is missing, not just when python is.
if [ ! -x "$DIR/venv/bin/python" ] || [ ! -x "$DIR/venv/bin/pip" ]; then
  rm -rf "$DIR/venv"
  python3 -m venv "$DIR/venv"
  "$DIR/venv/bin/python" -m ensurepip --upgrade
fi
"$DIR/venv/bin/pip" install --quiet --upgrade pip
"$DIR/venv/bin/pip" install --quiet -r "$REQUIREMENTS_FILE"

# useful-moonshine-onnx's setup.py has two problems on this Pi's Python 3.13:
# 1. It imports pkg_resources to build its wheel, but recent setuptools releases dropped
#    pkg_resources from pip's per-package isolated build environment, so a plain install
#    fails with "No module named 'pkg_resources'".
# 2. Its read_version() does `exec(open("src/version.py").read()); return locals()["__version__"]`
#    to read "src/version.py" -- a trick that PEP 667 (Python 3.13) broke, since locals()
#    inside a function no longer reflects names an exec() in that function defined, so it
#    raises KeyError before setuptools even gets as far as needing pkg_resources.
# Pin an older setuptools (still bundles pkg_resources) into the venv, clone the exact pinned
# moonshine commit to a scratch dir, patch just that one function to read the version with a
# regex instead, and install from the patched local clone with --no-build-isolation so its
# build step borrows the venv's own setuptools instead of a fresh isolated one.
# SKIP_MOONSHINE_INSTALL=1 skips this (network-dependent) section for offline tests that only
# care about what comes after it, same spirit as install-extras.sh's SKIP_INSTALL_EXTRAS.
MOONSHINE_COMMIT="54f98b6f6b88042c59af11fc16611dc14985dfa7"
if [ "${SKIP_MOONSHINE_INSTALL:-0}" != "1" ]; then
MOONSHINE_SCRATCH="$(mktemp -d)"
"$DIR/venv/bin/pip" install --quiet "setuptools<81" wheel
git clone --quiet https://github.com/usefulsensors/moonshine.git "$MOONSHINE_SCRATCH/moonshine"
git -C "$MOONSHINE_SCRATCH/moonshine" checkout --quiet "$MOONSHINE_COMMIT"
python3 - "$MOONSHINE_SCRATCH/moonshine/moonshine-onnx/setup.py" <<'PATCH_SCRIPT'
import sys

path = sys.argv[1]
with open(path, encoding="utf-8") as f:
    src = f.read()

broken = '''def read_version(fname="src/version.py"):
    exec(compile(open(fname, encoding="utf-8").read(), fname, "exec"))
    return locals()["__version__"]
'''
fixed = '''def read_version(fname="src/version.py"):
    import re
    with open(fname, encoding="utf-8") as f:
        match = re.search(r"""__version__\\s*=\\s*['"]([^'"]+)['"]""", f.read())
    return match.group(1)
'''
if broken not in src:
    sys.exit("read_version() in moonshine-onnx/setup.py no longer matches the expected "
              "broken form -- upstream may have fixed it, or changed again; re-check this patch.")
src = src.replace(broken, fixed, 1)
with open(path, "w", encoding="utf-8") as f:
    f.write(src)
PATCH_SCRIPT
"$DIR/venv/bin/pip" install --quiet --no-build-isolation "$MOONSHINE_SCRATCH/moonshine/moonshine-onnx"
rm -rf "$MOONSHINE_SCRATCH"
fi

for f in kokoro-v1.0.onnx voices-v1.0.bin; do
  if [ ! -s "$MODELS/$f" ]; then
    expected_sha="$(awk -v name="$f" '$2 == name { print $1; exit }' "$CHECKSUMS_FILE")"
    if [ -z "$expected_sha" ]; then
      echo "Missing SHA-256 digest for $f in $CHECKSUMS_FILE" >&2
      exit 1
    fi
    if ! curl -fsSL --retry 3 -o "$MODELS/$f.tmp" "$RELEASE/$f"; then
      rm -f "$MODELS/$f.tmp"
      exit 1
    fi
    if ! printf '%s  %s\n' "$expected_sha" "$MODELS/$f.tmp" | sha256sum -c - >/dev/null; then
      echo "SHA-256 verification failed for $f; removing $MODELS/$f.tmp" >&2
      rm -f "$MODELS/$f.tmp"
      exit 1
    fi
    mv "$MODELS/$f.tmp" "$MODELS/$f"
  fi
done

install -m 0644 scripts/pi/voice-extras/voice_extras.py "$DIR/voice_extras.py"
install -m 0644 scripts/pi/little-heroes-voice-extras.service "$HOME/.config/systemd/user/little-heroes-voice-extras.service"
systemctl --user daemon-reload
systemctl --user enable --now little-heroes-voice-extras.service
systemctl --user restart little-heroes-voice-extras.service

# The app server finds the service through KOKORO_URL / MOONSHINE_URL (default 127.0.0.1:5010).
for _ in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:5010/health 2>/dev/null; then echo; echo "voice extras ready"; exit 0; fi
  sleep 3
done
echo "voice extras installed, but the service did not answer yet: journalctl --user -u little-heroes-voice-extras" >&2
