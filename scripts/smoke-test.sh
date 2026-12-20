#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib/common.sh"

parse_common_args "$@"
if ((${#COMMON_REMAINING_ARGS[@]} > 0)); then
  fail "Unknown arguments: ${COMMON_REMAINING_ARGS[*]}"
fi
require_cmd aws jq curl

USER_POOL_ID="$(stack_output UserPoolId)"
USER_POOL_CLIENT_ID="$(stack_output UserPoolClientId)"
API_URL="$(stack_output ApiUrl)"
TEMP_DIR="$(mktemp -d)"
TEMP_EMAIL="smoke-$(date +%s)-$$@demo.local"
TEMP_PASSWORD="Smoke-$(date +%s)-Aa1"
FAILURES=0

cleanup() {
  aws cognito-idp admin-delete-user \
    --user-pool-id "$USER_POOL_ID" \
    --username "$TEMP_EMAIL" \
    --region "$REGION" >/dev/null 2>&1 || true
  rm -rf -- "$TEMP_DIR"
}
trap cleanup EXIT

pass() {
  printf 'PASS: %s\n' "$*"
}

fail_check() {
  printf 'FAIL: %s\n' "$*" >&2
  FAILURES=$((FAILURES + 1))
}

aws cognito-idp admin-create-user \
  --user-pool-id "$USER_POOL_ID" \
  --username "$TEMP_EMAIL" \
  --user-attributes "Name=email,Value=${TEMP_EMAIL}" Name=email_verified,Value=true \
  --message-action SUPPRESS \
  --region "$REGION" >/dev/null
aws cognito-idp admin-set-user-password \
  --user-pool-id "$USER_POOL_ID" \
  --username "$TEMP_EMAIL" \
  --password "$TEMP_PASSWORD" \
  --permanent \
  --region "$REGION" >/dev/null

ID_TOKEN="$(aws cognito-idp initiate-auth \
  --client-id "$USER_POOL_CLIENT_ID" \
  --auth-flow USER_PASSWORD_AUTH \
  --auth-parameters "USERNAME=${TEMP_EMAIL},PASSWORD=${TEMP_PASSWORD}" \
  --query 'AuthenticationResult.IdToken' \
  --output text \
  --region "$REGION")"
[[ -n "$ID_TOKEN" && "$ID_TOKEN" != 'None' ]] || fail 'Could not obtain a Cognito ID token'

CREATE_STATUS="$(curl -sS -o "${TEMP_DIR}/create.json" -w '%{http_code}' \
  -X POST "${API_URL}/tickets" \
  -H "Authorization: Bearer ${ID_TOKEN}" \
  -H 'Content-Type: application/json' \
  --data '{"title":"Smoke test - cảm biến kho lạnh","description":"Kiểm tra tự động sau triển khai.","category":"technical","priority":"high"}')"
TICKET_ID="$(jq -r '.ticketId // empty' "${TEMP_DIR}/create.json" 2>/dev/null || true)"
if [[ "$CREATE_STATUS" == '201' && "$TICKET_ID" =~ ^TK-[0-9]{6,}$ ]]; then
  pass "create ticket returned 201 and ${TICKET_ID}"
else
  fail_check "create ticket expected HTTP 201 and a ticket ID (received HTTP ${CREATE_STATUS})"
fi

if [[ -n "$TICKET_ID" ]]; then
  GET_STATUS="$(curl -sS -o "${TEMP_DIR}/get.json" -w '%{http_code}' \
    "${API_URL}/tickets/${TICKET_ID}" \
    -H "Authorization: Bearer ${ID_TOKEN}")"
  if [[ "$GET_STATUS" == '200' ]] && jq -e --arg id "$TICKET_ID" '.ticketId == $id' "${TEMP_DIR}/get.json" >/dev/null; then
    pass 'get ticket returned the created ticket'
  else
    fail_check "get ticket expected HTTP 200 and matching data (received HTTP ${GET_STATUS})"
  fi
else
  fail_check 'get ticket skipped because creation returned no ticket ID'
fi

UNAUTH_STATUS="$(curl -sS -o "${TEMP_DIR}/unauthorized.json" -w '%{http_code}' "${API_URL}/tickets")"
if [[ "$UNAUTH_STATUS" == '401' ]]; then
  pass 'request without a token returned HTTP 401'
else
  fail_check "request without a token expected HTTP 401 (received HTTP ${UNAUTH_STATUS})"
fi

if ((FAILURES > 0)); then
  exit 1
fi
log 'Smoke test completed successfully'
