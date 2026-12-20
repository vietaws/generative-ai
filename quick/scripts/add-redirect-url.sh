#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
QUICK_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
ROOT_DIR="$(cd -- "${QUICK_DIR}/.." && pwd)"
# shellcheck source=../../scripts/lib/common.sh
# shellcheck disable=SC1091
source "${ROOT_DIR}/scripts/lib/common.sh"

parse_common_args "$@"
if ((${#COMMON_REMAINING_ARGS[@]} != 1)); then
  fail "Usage: ${0##*/} [--stack-name <name>] [--region <region>] <url>"
fi
REDIRECT_URL="${COMMON_REMAINING_ARGS[0]}"

require_cmd aws node

# Let the shared redirect URL CLI validate both the stack value and the new URL.
CURRENT_REDIRECT_URLS="$(stack_output QuickRedirectUrls)"
merge_status=0
MERGED_REDIRECT_URLS="$(node "${QUICK_DIR}/lib/redirect-urls.mjs" merge "$CURRENT_REDIRECT_URLS" "$REDIRECT_URL")" || merge_status=$?
if ((merge_status != 0)); then
  fail 'Redirect URL validation failed; no deployment was made'
fi

# An existing URL is a successful no-op, even if the stack's current CSV is not
# in the canonical form produced by mergeRedirectUrls.
case ",${CURRENT_REDIRECT_URLS}," in
  *",${REDIRECT_URL},"*)
    log "Redirect URL is already registered: ${REDIRECT_URL}; no deployment needed"
    exit 0
    ;;
esac

if [[ "$MERGED_REDIRECT_URLS" == "$CURRENT_REDIRECT_URLS" ]]; then
  log 'Redirect URLs are unchanged; no deployment needed'
  exit 0
fi

log "Registering redirect URL: ${REDIRECT_URL}"
"${ROOT_DIR}/scripts/deploy-infra.sh" \
  --quick-redirect-urls "$MERGED_REDIRECT_URLS" \
  --stack-name "$STACK_NAME" \
  --region "$REGION"
