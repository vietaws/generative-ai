#!/usr/bin/env bash
set -euo pipefail
# A caller may invoke this script with `bash -x`; never trace the code or tokens.
set +x

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=../../scripts/lib/common.sh
# shellcheck disable=SC1091
source "${ROOT_DIR}/scripts/lib/common.sh"

# Do not let the AWS CLI open a pager or create files while handling secrets.
export AWS_PAGER=''
umask 077

validate_https_url() {
  local label="$1"
  local value="$2"
  [[ "$value" =~ ^https://[^[:space:][:cntrl:]]+$ ]] || fail "${label} is not a valid HTTPS URL"
}

validate_redirect_urls() {
  local value="$1"
  local remaining="${value},"
  local url

  [[ -n "$value" ]] || fail 'Stack output QuickRedirectUrls is empty'
  [[ "$value" != *$'\n'* && "$value" != *$'\r'* ]] || \
    fail 'Stack output QuickRedirectUrls contains a newline'

  while [[ "$remaining" == *,* ]]; do
    url="${remaining%%,*}"
    [[ -n "$url" ]] || fail 'Stack output QuickRedirectUrls contains an empty URL'
    validate_https_url 'QuickRedirectUrls' "$url"
    remaining="${remaining#*,}"
  done
}

urlencode() {
  jq -rn --arg value "$1" '$value | @uri'
}

read_rotated_client_secret() {
  printf '%s\n' \
    'Cognito can return only the original create-time client secret.' \
    'The active rotated secret cannot be listed from Cognito; it must come from the secure rotation record (the AddUserPoolClientSecret response saved when the secret was generated).' >&2

  # A redirected stdin can be captured by another process. Require a terminal
  # for both the prompt and the hidden input so the secret cannot be piped in.
  if [[ ! -t 0 || ! -t 2 ]]; then
    fail 'Cannot securely prompt for the active client secret in non-interactive execution. Rerun in an interactive terminal; do not pipe the secret or read it from a file.'
  fi

  printf '%s\n' 'The next prompt reads the secret with echo disabled; it stays only in memory for the token exchange.' >&2
  printf 'Paste the active Quick client secret: ' >&2
  if ! IFS= read -r -s CLIENT_SECRET; then
    printf '\n' >&2
    fail 'No active Quick client secret was provided'
  fi
  printf '\n' >&2
}

parse_common_args "$@"
if ((${#COMMON_REMAINING_ARGS[@]} > 0)); then
  fail "Unknown arguments: ${COMMON_REMAINING_ARGS[*]}"
fi

require_cmd aws jq curl

USER_POOL_ID="$(stack_output UserPoolId)"
QUICK_CLIENT_ID="$(stack_output QuickClientId)"
API_URL="$(stack_output ApiUrl)"
OAUTH_AUTHORIZE_URL="$(stack_output OAuthAuthorizeUrl)"
OAUTH_TOKEN_URL="$(stack_output OAuthTokenUrl)"
QUICK_REDIRECT_URLS="$(stack_output QuickRedirectUrls)"

[[ "$USER_POOL_ID" =~ ^[[:alnum:]_-]+$ ]] || fail 'Stack output UserPoolId is invalid'
[[ "$QUICK_CLIENT_ID" =~ ^[[:alnum:]_+.=-]+$ ]] || \
  fail 'Stack output QuickClientId is invalid'
validate_https_url 'ApiUrl' "$API_URL"
validate_https_url 'OAuthAuthorizeUrl' "$OAUTH_AUTHORIZE_URL"
validate_https_url 'OAuthTokenUrl' "$OAUTH_TOKEN_URL"
validate_redirect_urls "$QUICK_REDIRECT_URLS"

# The first registered redirect URL is the one used for this manual check.
REDIRECT_URI="${QUICK_REDIRECT_URLS%%,*}"
ENCODED_CLIENT_ID="$(urlencode "$QUICK_CLIENT_ID")" || fail 'Could not encode QuickClientId'
ENCODED_REDIRECT_URI="$(urlencode "$REDIRECT_URI")" || fail 'Could not encode the redirect URL'
AUTHORIZATION_URL="${OAUTH_AUTHORIZE_URL}?response_type=code&client_id=${ENCODED_CLIENT_ID}&redirect_uri=${ENCODED_REDIRECT_URI}&scope=openid+email+profile"

printf 'Open this URL, sign in, and approve the request:\n%s\n' "$AUTHORIZATION_URL"
printf 'Paste the authorization code from the redirect URL: ' >&2
if ! IFS= read -r -s AUTHORIZATION_CODE; then
  printf '\n' >&2
  fail 'No authorization code was provided'
fi
printf '\n' >&2
[[ -n "$AUTHORIZATION_CODE" ]] || fail 'The authorization code is empty'
[[ "$AUTHORIZATION_CODE" != *$'\n'* && "$AUTHORIZATION_CODE" != *$'\r'* ]] || \
  fail 'The authorization code is invalid'
ENCODED_AUTHORIZATION_CODE="$(urlencode "$AUTHORIZATION_CODE")" || \
  fail 'Could not encode the authorization code'

# Read the original create-time secret only after a code is supplied. Cognito
# cannot return secrets added by rotation after the original has been deleted.
if ! CLIENT_SECRET="$(aws cognito-idp describe-user-pool-client \
  --user-pool-id "$USER_POOL_ID" \
  --client-id "$QUICK_CLIENT_ID" \
  --query 'UserPoolClient.ClientSecret' \
  --output text \
  --region "$REGION" \
  --no-cli-pager)"; then
  fail 'Could not retrieve the Quick client secret from Cognito'
fi

if [[ -z "$CLIENT_SECRET" || "$CLIENT_SECRET" == 'None' || "$CLIENT_SECRET" == 'null' ]]; then
  unset CLIENT_SECRET
  read_rotated_client_secret
  [[ -n "$CLIENT_SECRET" ]] || fail 'The pasted Quick client secret is empty'
  [[ "$CLIENT_SECRET" != *$'\n'* && "$CLIENT_SECRET" != *$'\r'* ]] || \
    fail 'The pasted Quick client secret is invalid'
else
  [[ "$CLIENT_SECRET" != *$'\n'* && "$CLIENT_SECRET" != *$'\r'* ]] || \
    fail 'Cognito returned an invalid Quick client secret'
fi

TOKEN_FORM="grant_type=authorization_code&code=${ENCODED_AUTHORIZATION_CODE}&redirect_uri=${ENCODED_REDIRECT_URI}"

# --disable prevents a user's .curlrc from enabling traces or output files.
# The response body stays in this shell and is never printed.
if ! TOKEN_RESULT="$(printf '%s' "$TOKEN_FORM" | curl --disable --silent --show-error \
  --request POST \
  --header 'Accept: application/json' \
  --header 'Content-Type: application/x-www-form-urlencoded' \
  --user "${QUICK_CLIENT_ID}:${CLIENT_SECRET}" \
  --data-binary '@-' \
  --write-out $'\n%{http_code}' \
  "$OAUTH_TOKEN_URL")"; then
  fail 'Token endpoint request failed'
fi

TOKEN_HTTP_STATUS="${TOKEN_RESULT##*$'\n'}"
TOKEN_BODY="${TOKEN_RESULT%$'\n'*}"
[[ "$TOKEN_HTTP_STATUS" =~ ^[0-9]{3}$ ]] || fail 'Token endpoint returned an invalid HTTP status'
if [[ "$TOKEN_HTTP_STATUS" != '200' ]]; then
  fail "Token exchange failed (HTTP ${TOKEN_HTTP_STATUS})"
fi

# A successful response must be JSON with a non-empty string access_token.
if ! ACCESS_TOKEN="$(printf '%s' "$TOKEN_BODY" | jq -er '.access_token | strings | select(length > 0)' \
  2>/dev/null)"; then
  fail 'Token endpoint returned a malformed token response'
fi
[[ "$ACCESS_TOKEN" != *$'\n'* && "$ACCESS_TOKEN" != *$'\r'* ]] || \
  fail 'Token endpoint returned an invalid access token'

printf 'Token exchange succeeded (HTTP %s).\n' "$TOKEN_HTTP_STATUS"

# Discard secret material as soon as it is no longer needed.
unset AUTHORIZATION_CODE ENCODED_AUTHORIZATION_CODE TOKEN_FORM CLIENT_SECRET TOKEN_RESULT TOKEN_BODY

# Discard the ticket response body; only its status is part of this check.
if ! API_HTTP_STATUS="$(curl --disable --silent --show-error \
  --request GET \
  --output /dev/null \
  --write-out '%{http_code}' \
  --header 'Accept: application/json' \
  --header "Authorization: Bearer ${ACCESS_TOKEN}" \
  "${API_URL%/}/tickets?limit=1")"; then
  fail 'Ticket API request failed'
fi
[[ "$API_HTTP_STATUS" =~ ^[0-9]{3}$ ]] || fail 'Ticket API returned an invalid HTTP status'
if [[ "$API_HTTP_STATUS" != '200' ]]; then
  fail "Ticket API request failed (HTTP ${API_HTTP_STATUS})"
fi

printf 'GET /tickets?limit=1 succeeded (HTTP %s).\n' "$API_HTTP_STATUS"
log 'OAuth check passed'

unset ACCESS_TOKEN