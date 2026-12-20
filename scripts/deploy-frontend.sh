#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
# shellcheck source=lib/common.sh
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib/common.sh"

parse_common_args "$@"
if ((${#COMMON_REMAINING_ARGS[@]} > 0)); then
  fail "Unknown arguments: ${COMMON_REMAINING_ARGS[*]}"
fi
require_cmd aws jq zip curl

FRONTEND_DIR="${ROOT_DIR}/frontend/public"
CONFIG_FILE="${FRONTEND_DIR}/config.js"
if [[ ! -f "$CONFIG_FILE" ]]; then
  fail "Missing ${CONFIG_FILE}. Run scripts/deploy-infra.sh first."
fi

AMPLIFY_APP_ID="$(stack_output AmplifyAppId)"
AMPLIFY_BRANCH="$(stack_output AmplifyBranchName)"
AMPLIFY_URL="$(stack_output AmplifyUrl)"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf -- "$TEMP_DIR"' EXIT
ZIP_FILE="${TEMP_DIR}/frontend.zip"

log 'Packaging frontend/public'
(
  cd "$FRONTEND_DIR"
  zip -r -q "$ZIP_FILE" . -x '*.DS_Store'
)

log 'Creating Amplify manual deployment'
DEPLOYMENT="$(aws amplify create-deployment \
  --app-id "$AMPLIFY_APP_ID" \
  --branch-name "$AMPLIFY_BRANCH" \
  --region "$REGION" \
  --output json)"
JOB_ID="$(jq -r '.jobId // empty' <<<"$DEPLOYMENT")"
UPLOAD_URL="$(jq -r '.zipUploadUrl // empty' <<<"$DEPLOYMENT")"
[[ -n "$JOB_ID" && -n "$UPLOAD_URL" ]] || fail 'Amplify did not return a job ID and upload URL'

log "Uploading frontend bundle for job ${JOB_ID}"
curl --fail --silent --show-error --request PUT \
  --header 'Content-Type: application/zip' \
  --upload-file "$ZIP_FILE" \
  "$UPLOAD_URL" >/dev/null

aws amplify start-deployment \
  --app-id "$AMPLIFY_APP_ID" \
  --branch-name "$AMPLIFY_BRANCH" \
  --job-id "$JOB_ID" \
  --region "$REGION" >/dev/null

log 'Waiting for Amplify deployment'
for ((attempt = 1; attempt <= 120; attempt += 1)); do
  JOB_JSON="$(aws amplify get-job \
    --app-id "$AMPLIFY_APP_ID" \
    --branch-name "$AMPLIFY_BRANCH" \
    --job-id "$JOB_ID" \
    --region "$REGION" \
    --output json)"
  STATUS="$(jq -r '.job.summary.status // "UNKNOWN"' <<<"$JOB_JSON")"
  case "$STATUS" in
    SUCCEED)
      log "Frontend deployed successfully: ${AMPLIFY_URL}"
      exit 0
      ;;
    FAILED|CANCELLED|CANCELLING)
      printf '%s\n' "$JOB_JSON" >&2
      fail "Amplify job ${JOB_ID} ended with status ${STATUS}"
      ;;
  esac
  sleep 5
done

fail "Timed out waiting for Amplify job ${JOB_ID}"
