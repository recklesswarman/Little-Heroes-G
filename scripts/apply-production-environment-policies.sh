#!/usr/bin/env bash
set -euo pipefail

# Enforces `main`-only custom deployment branch policies on the live production
# GitHub environments (`firebase-production`, `cloudflare-production`, and
# `pi-production`), retires the unused legacy `Production` environment if
# present, and prints the verified branch policies for each environment.
#
# Prerequisites:
#   - GitHub CLI (`gh`) authenticated as a repository admin with `repo` scope.
#
# Usage:
#   ./scripts/apply-production-environment-policies.sh [owner/repo]

REPO="${1:-recklesswarman/Little-Heroes-G}"
PRODUCTION_ENVIRONMENTS=(
  "firebase-production"
  "cloudflare-production"
  "pi-production"
)
LEGACY_ENVIRONMENT="Production"
ALLOWED_BRANCH="main"

if ! command -v gh >/dev/null 2>&1; then
  echo "Error: GitHub CLI (gh) is required. Alternatively, configure main-only deployment branch policies in GitHub Settings -> Environments." >&2
  exit 1
fi

for env_name in "${PRODUCTION_ENVIRONMENTS[@]}"; do
  echo "Enabling custom_branch_policies on environment '${env_name}' (${REPO})..."
  gh api --method PUT "repos/${REPO}/environments/${env_name}" --input - >/dev/null <<'EOF'
{
  "deployment_branch_policy": {
    "protected_branches": false,
    "custom_branch_policies": true
  }
}
EOF

  stale_ids="$(
    gh api --paginate "repos/${REPO}/environments/${env_name}/deployment-branch-policies" \
      --jq ".branch_policies[]? | select(.name != \"${ALLOWED_BRANCH}\" or (.type // \"branch\") != \"branch\") | .id" \
      || true
  )"
  while IFS= read -r policy_id; do
    [ -n "${policy_id}" ] || continue
    echo "Removing non-${ALLOWED_BRANCH} branch policy #${policy_id} from '${env_name}'..."
    gh api --method DELETE "repos/${REPO}/environments/${env_name}/deployment-branch-policies/${policy_id}" >/dev/null
  done <<< "${stale_ids}"

  has_main_policy="$(
    gh api --paginate "repos/${REPO}/environments/${env_name}/deployment-branch-policies" \
      --jq "[.branch_policies[]? | select(.name == \"${ALLOWED_BRANCH}\" and (.type // \"branch\") == \"branch\")] | length"
  )"
  if [ "${has_main_policy}" -eq 0 ]; then
    echo "Adding '${ALLOWED_BRANCH}' branch policy to '${env_name}'..."
    gh api --method POST "repos/${REPO}/environments/${env_name}/deployment-branch-policies" --input - >/dev/null <<EOF
{
  "name": "${ALLOWED_BRANCH}",
  "type": "branch"
}
EOF
  else
    echo "Environment '${env_name}' already has the '${ALLOWED_BRANCH}' branch policy."
  fi
done

legacy_exists="$(
  gh api --paginate "repos/${REPO}/environments" \
    --jq ".environments[]? | select(.name == \"${LEGACY_ENVIRONMENT}\") | .name" \
    | head -n 1 || true
)"
if [ -n "${legacy_exists}" ]; then
  echo "Removing unused legacy '${LEGACY_ENVIRONMENT}' environment on ${REPO}..."
  gh api --method DELETE "repos/${REPO}/environments/${LEGACY_ENVIRONMENT}" >/dev/null
  echo "Removed legacy '${LEGACY_ENVIRONMENT}' environment successfully."
else
  echo "Legacy '${LEGACY_ENVIRONMENT}' environment is already absent on ${REPO}."
fi

echo ""
echo "Verified production environment branch policies on ${REPO}:"
verification_failed=0
for env_name in "${PRODUCTION_ENVIRONMENTS[@]}"; do
  custom_enabled="$(
    gh api "repos/${REPO}/environments/${env_name}" \
      --jq '.deployment_branch_policy.custom_branch_policies // false'
  )"
  active_policies="$(
    gh api --paginate "repos/${REPO}/environments/${env_name}/deployment-branch-policies" \
      --jq '[.branch_policies[]? | "\(.name) (\(.type // "branch"))"] | join(", ")'
  )"
  echo "  - ${env_name}: custom_branch_policies=${custom_enabled}; policies=[${active_policies}]"
  if [ "${custom_enabled}" != "true" ] || [ "${active_policies}" != "${ALLOWED_BRANCH} (branch)" ]; then
    echo "Error: environment '${env_name}' did not verify as custom_branch_policies=true with single '${ALLOWED_BRANCH} (branch)' policy." >&2
    verification_failed=1
  fi
done

if [ "${verification_failed}" -ne 0 ]; then
  exit 1
fi
