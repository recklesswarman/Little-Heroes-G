#!/usr/bin/env bash
set -euo pipefail

# Applies or updates the "Protect main" GitHub repository ruleset defined in
# .github/rulesets/main-merge-queue.json (enforcing PRs, deletion/force-push
# protection, and the single required `test` status check on refs/heads/main)
# and retires any unused zero-target "lock" ruleset.
#
# Prerequisites:
#   - GitHub CLI (`gh`) authenticated as a repository admin with `repo` / `admin:repo_hook` scope.
#
# Usage:
#   ./scripts/apply-main-merge-queue-ruleset.sh [--dry-run] [owner/repo]

DRY_RUN=false
REPO=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--dry-run] [owner/repo]"
      exit 0
      ;;
    -*)
      echo "Error: Unknown option '$1'. Usage: $0 [--dry-run] [owner/repo]" >&2
      exit 1
      ;;
    *)
      if [ -n "${REPO}" ]; then
        echo "Error: Unexpected argument '$1'. Usage: $0 [--dry-run] [owner/repo]" >&2
        exit 1
      fi
      REPO="$1"
      shift
      ;;
  esac
done

REPO="${REPO:-recklesswarman/Little-Heroes-G}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RULESET_FILE="${SCRIPT_DIR}/../.github/rulesets/main-merge-queue.json"
VERIFY_SCRIPT="${SCRIPT_DIR}/verify-main-branch-ruleset.mjs"
RULESET_NAME="Protect main"
LEGACY_RULESET_NAME="Protect main with Merge Queue"

if [ ! -f "${RULESET_FILE}" ]; then
  echo "Error: Ruleset file not found: ${RULESET_FILE}" >&2
  exit 1
fi

if command -v jq >/dev/null 2>&1; then
  jq empty "${RULESET_FILE}"
elif command -v node >/dev/null 2>&1; then
  node -e 'const fs = require("node:fs"); JSON.parse(fs.readFileSync(process.argv[1], "utf8"));' "${RULESET_FILE}"
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "Error: GitHub CLI (gh) is required. Alternatively, import ${RULESET_FILE} in GitHub Settings -> Rules -> Rulesets." >&2
  exit 1
fi

EXISTING_ID="$(gh api "repos/${REPO}/rulesets" --jq ".[] | select(.name == \"${RULESET_NAME}\" or .name == \"${LEGACY_RULESET_NAME}\") | .id" | head -n 1 || true)"

if [ "${DRY_RUN}" = "true" ]; then
  if [ -n "${EXISTING_ID}" ]; then
    echo "[dry-run] Would update existing ruleset #${EXISTING_ID} (${RULESET_NAME}) on ${REPO} from ${RULESET_FILE} (PUT repos/${REPO}/rulesets/${EXISTING_ID})."
  else
    echo "[dry-run] Would create ruleset (${RULESET_NAME}) on ${REPO} from ${RULESET_FILE} (POST repos/${REPO}/rulesets)."
  fi
else
  if [ -n "${EXISTING_ID}" ]; then
    echo "Updating existing ruleset #${EXISTING_ID} (${RULESET_NAME}) on ${REPO}..."
    gh api --method PUT "repos/${REPO}/rulesets/${EXISTING_ID}" --input "${RULESET_FILE}" >/dev/null
    echo "Updated ruleset #${EXISTING_ID} successfully."
  else
    echo "Creating ruleset (${RULESET_NAME}) on ${REPO}..."
    gh api --method POST "repos/${REPO}/rulesets" --input "${RULESET_FILE}" >/dev/null
    echo "Created ruleset successfully."
  fi
fi

LOCK_IDS="$(gh api "repos/${REPO}/rulesets" --jq '.[] | select(.name == "lock") | .id' || true)"
while IFS= read -r lock_id; do
  [ -n "${lock_id}" ] || continue
  INCLUDE_COUNT="$(gh api "repos/${REPO}/rulesets/${lock_id}" --jq '(.conditions.ref_name.include // []) | length')"
  if [ "${INCLUDE_COUNT}" -eq 0 ]; then
    if [ "${DRY_RUN}" = "true" ]; then
      echo "[dry-run] Would remove unused zero-target 'lock' ruleset #${lock_id} on ${REPO} (DELETE repos/${REPO}/rulesets/${lock_id})."
    else
      echo "Removing unused zero-target 'lock' ruleset #${lock_id} on ${REPO}..."
      gh api --method DELETE "repos/${REPO}/rulesets/${lock_id}" >/dev/null
      echo "Removed ruleset #${lock_id} successfully."
    fi
  fi
done <<< "${LOCK_IDS}"

echo "Active rules on ${REPO} refs/heads/main:"
gh api "repos/${REPO}/rules/branches/main" --jq '[.[].type] | join(", ")'

if [ "${DRY_RUN}" = "true" ]; then
  echo "[dry-run] Preview complete; zero write API calls were made."
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is required to run post-apply verification (${VERIFY_SCRIPT})." >&2
  exit 1
fi

if [ -z "${GITHUB_TOKEN:-}" ] && [ -z "${GH_TOKEN:-}" ]; then
  GITHUB_TOKEN="$(gh auth token)"
  export GITHUB_TOKEN
fi

echo "Verifying live main branch ruleset parity on ${REPO}..."
node "${VERIFY_SCRIPT}" "${REPO}"
