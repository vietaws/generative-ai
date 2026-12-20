#!/usr/bin/env bash
set -euo pipefail
# A caller may invoke this script with `bash -x`; never trace the client secret.
set +x

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=../../scripts/lib/common.sh
# shellcheck disable=SC1091
source "${ROOT_DIR}/scripts/lib/common.sh"

# Do not let the AWS CLI open a pager or create files while handling the secret.
export AWS_PAGER=''
umask 077

validate_https_url() {
  local label="$1"
  local value="$2"
  [[ "$value" =~ ^https://[^[:space:][:cntrl:],]+$ ]] || fail "${label} is not a valid HTTPS URL"
}

validate_redirect_urls() {
  local value="$1"
  local url
  local -a urls=()

  [[ -n "$value" ]] || fail 'Stack output QuickRedirectUrls is empty'
  [[ "$value" != ,* && "$value" != *, && "$value" != *,,* ]] || \
    fail 'Stack output QuickRedirectUrls contains an empty URL'

  IFS=',' read -r -a urls <<< "$value"
  for url in "${urls[@]}"; do
    validate_https_url 'QuickRedirectUrls' "$url"
  done
}

parse_common_args "$@"
SHOW_SECRET=false
if ((${#COMMON_REMAINING_ARGS[@]} > 0)); then
  for argument in "${COMMON_REMAINING_ARGS[@]}"; do
    case "$argument" in
      --show-secret)
        SHOW_SECRET=true
        ;;
      *)
        fail 'Unknown argument. Usage: show-oauth-config.sh [--stack-name NAME] [--region REGION] [--show-secret]'
        ;;
    esac
  done
fi

require_cmd aws

QUICK_CLIENT_ID="$(stack_output QuickClientId)"
COGNITO_DOMAIN_URL="$(stack_output CognitoDomainUrl)"
OAUTH_AUTHORIZE_URL="$(stack_output OAuthAuthorizeUrl)"
OAUTH_TOKEN_URL="$(stack_output OAuthTokenUrl)"
QUICK_REDIRECT_URLS="$(stack_output QuickRedirectUrls)"

[[ "$QUICK_CLIENT_ID" =~ ^[[:alnum:]_+.=-]+$ ]] || fail 'Stack output QuickClientId is invalid'
validate_https_url 'CognitoDomainUrl' "$COGNITO_DOMAIN_URL"
validate_https_url 'OAuthAuthorizeUrl' "$OAUTH_AUTHORIZE_URL"
validate_https_url 'OAuthTokenUrl' "$OAUTH_TOKEN_URL"
validate_redirect_urls "$QUICK_REDIRECT_URLS"

printf 'Client ID: %s\n' "$QUICK_CLIENT_ID"
printf 'Domain URL: %s\n' "$COGNITO_DOMAIN_URL"
printf 'Authorization URL: %s\n' "$OAUTH_AUTHORIZE_URL"
printf 'Token URL: %s\n' "$OAUTH_TOKEN_URL"
printf 'Redirect URLs: %s\n' "$QUICK_REDIRECT_URLS"

if [[ "$SHOW_SECRET" == true ]]; then
  USER_POOL_ID="$(stack_output UserPoolId)"
  [[ "$USER_POOL_ID" =~ ^[[:alnum:]_-]+$ ]] || fail 'Stack output UserPoolId is invalid'

  # The secret is returned on stdout, not passed in argv, so it is not exposed
  # in the AWS CLI process command line. printf is a shell builtin.
  COGNITO_SECRET_LOOKUP_SUCCEEDED=true
  if ! CLIENT_SECRET="$(aws cognito-idp describe-user-pool-client \
    --user-pool-id "$USER_POOL_ID" \
    --client-id "$QUICK_CLIENT_ID" \
    --query 'UserPoolClient.ClientSecret' \
    --output text \
    --region "$REGION" \
    --no-cli-pager)"; then
    COGNITO_SECRET_LOOKUP_SUCCEEDED=false
    CLIENT_SECRET=''
  fi

  if [[ -n "$CLIENT_SECRET" && "$CLIENT_SECRET" != 'None' && "$CLIENT_SECRET" != 'null' ]]; then
    [[ "$CLIENT_SECRET" != *$'\n'* && "$CLIENT_SECRET" != *$'\r'* ]] || \
      fail 'Cognito returned an invalid Quick client secret'
  else
    CLIENT_SECRET=''
    if [[ "$COGNITO_SECRET_LOOKUP_SUCCEEDED" == true ]]; then
      printf '[ticket-demo] Cognito did not return the original Quick client secret.\n' >&2
    else
      printf '[ticket-demo] Cognito could not return the Quick client secret.\n' >&2
    fi
    cat >&2 <<'EOF'
[ticket-demo] Cognito does not expose rotated secret values. DescribeUserPoolClient exposes only the original create-time secret, and ListUserPoolClientSecrets returns metadata only.
[ticket-demo] The active secret must come from the secure rotation record. Use that record when configuring the Quick connector after a rotation.
EOF

    if [[ ! -t 0 || ! -t 1 || ! -t 2 ]]; then
      fail 'Cannot prompt for the active secret in a non-interactive session or with output redirected; use an interactive terminal or the secure rotation record'
    fi

    printf 'Enter the active Quick client secret from the secure rotation record (input hidden): ' >&2
    if ! IFS= read -r -s CLIENT_SECRET; then
      printf '\n' >&2
      fail 'No active Quick client secret was provided'
    fi
    printf '\n' >&2
    [[ -n "$CLIENT_SECRET" ]] || fail 'The active Quick client secret is empty'
    [[ "$CLIENT_SECRET" != *$'\n'* && "$CLIENT_SECRET" != *$'\r'* ]] || \
      fail 'The active Quick client secret is invalid'
  fi

  printf 'Client secret: %s\n' "$CLIENT_SECRET"
  unset CLIENT_SECRET
fi