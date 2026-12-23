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
#   ./scripts/apply-main-merge-queue-ruleset.sh [owner/repo]

REPO="${1:-recklesswarman/Little-Heroes-G}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RULESET_FILE="${SCRIPT_DIR}/../.github/rulesets/main-merge-queue.json"
RULESET_NAME="Protect main"
LEGACY_RULESET_NAME="Protect main with Merge Queue"

if ! command -v gh >/dev/null 2>&1; then
  echo "Error: GitHub CLI (gh) is required. Alternatively, import ${RULESET_FILE} in GitHub Settings -> Rules -> Rulesets." >&2
  exit 1
fi

EXISTING_ID="$(gh api "repos/${REPO}/rulesets" --jq ".[] | select(.name == \"${RULESET_NAME}\" or .name == \"${LEGACY_RULESET_NAME}\") | .id" | head -n 1 || true)"

if [ -n "${EXISTING_ID}" ]; then
  echo "Updating existing ruleset #${EXISTING_ID} (${RULESET_NAME}) on ${REPO}..."
  gh api --method PUT "repos/${REPO}/rulesets/${EXISTING_ID}" --input "${RULESET_FILE}" >/dev/null
  echo "Updated ruleset #${EXISTING_ID} successfully."
else
  echo "Creating ruleset (${RULESET_NAME}) on ${REPO}..."
  gh api --method POST "repos/${REPO}/rulesets" --input "${RULESET_FILE}" >/dev/null
  echo "Created ruleset successfully."
fi

LOCK_IDS="$(gh api "repos/${REPO}/rulesets" --jq '.[] | select(.name == "lock") | .id' || true)"
while IFS= read -r lock_id; do
  [ -n "${lock_id}" ] || continue
  INCLUDE_COUNT="$(gh api "repos/${REPO}/rulesets/${lock_id}" --jq '(.conditions.ref_name.include // []) | length')"
  if [ "${INCLUDE_COUNT}" -eq 0 ]; then
    echo "Removing unused zero-target 'lock' ruleset #${lock_id} on ${REPO}..."
    gh api --method DELETE "repos/${REPO}/rulesets/${lock_id}" >/dev/null
    echo "Removed ruleset #${lock_id} successfully."
  fi
done <<< "${LOCK_IDS}"

echo "Active rules on ${REPO} refs/heads/main:"
gh api "repos/${REPO}/rules/branches/main" --jq '[.[].type] | join(", ")'
