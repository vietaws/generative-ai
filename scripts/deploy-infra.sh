#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
# shellcheck source=lib/common.sh
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib/common.sh"

QUICK_REDIRECT_URLS="${QUICK_REDIRECT_URLS:-}"
QUICK_REDIRECT_URLS_SET=false
if [[ -n "$QUICK_REDIRECT_URLS" ]]; then
  QUICK_REDIRECT_URLS_SET=true
fi

# OneX Agent module 06: onex-ui sign-in URLs and the AgentCore Identity
# callback URL of the onex-user-connector client. Unset = keep the stack's
# current values (or the template defaults on first deploy).
ONEX_UI_URLS="${ONEX_UI_URLS:-}"
ONEX_CONNECTOR_CALLBACK_URLS="${ONEX_CONNECTOR_CALLBACK_URLS:-}"

PREVIEW=false
parse_common_args "$@"
QUICK_REMAINING_ARGS=()
if ((${#COMMON_REMAINING_ARGS[@]} > 0)); then
  set -- "${COMMON_REMAINING_ARGS[@]}"
  while (($# > 0)); do
    case "$1" in
      --quick-redirect-urls)
        (($# >= 2)) || fail '--quick-redirect-urls requires a value'
        [[ -n "$2" ]] || fail '--quick-redirect-urls requires a non-empty value'
        QUICK_REDIRECT_URLS="$2"
        QUICK_REDIRECT_URLS_SET=true
        shift 2
        ;;
      --onex-ui-urls)
        (($# >= 2)) || fail '--onex-ui-urls requires a value'
        ONEX_UI_URLS="$2"
        shift 2
        ;;
      --onex-connector-callback-urls)
        (($# >= 2)) || fail '--onex-connector-callback-urls requires a value'
        ONEX_CONNECTOR_CALLBACK_URLS="$2"
        shift 2
        ;;
      --preview)
        # Create the change set but do not execute it (review first).
        PREVIEW=true
        shift
        ;;
      *)
        QUICK_REMAINING_ARGS+=("$1")
        shift
        ;;
    esac
  done
fi
if ((${#QUICK_REMAINING_ARGS[@]} > 0)); then
  fail "Unknown arguments: ${QUICK_REMAINING_ARGS[*]}"
fi
require_cmd aws jq node

if [[ "$QUICK_REDIRECT_URLS_SET" == true ]]; then
  node -e '
const value = process.argv[1];
if (!value) process.exit(1);
for (const url of value.split(",")) {
  if (!url.startsWith("https://") || url.length > 1024 || /\s|,/.test(url)) {
    process.exit(1);
  }
  try {
    new URL(url);
  } catch {
    process.exit(1);
  }
}
' "$QUICK_REDIRECT_URLS" || fail 'Invalid Quick redirect URLs: expected comma-separated https:// URLs without whitespace, each at most 1024 characters'
fi

# Comma-separated URLs: https://, or http://localhost / http://127.0.0.1 when
# $2 is "local-ok"; no whitespace, at most 1024 characters each.
validate_url_list() {
  node -e '
const [value, local] = process.argv.slice(1);
if (!value) process.exit(1);
for (const url of value.split(",")) {
  if (url.length > 1024 || /\s/.test(url)) process.exit(1);
  let parsed;
  try { parsed = new URL(url); } catch { process.exit(1); }
  const loopback = parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(local === "local-ok" && loopback)) process.exit(1);
}
' "$1" "${2:-}"
}
if [[ -n "$ONEX_UI_URLS" ]]; then
  validate_url_list "$ONEX_UI_URLS" local-ok \
    || fail 'Invalid OneX UI URLs: expected comma-separated https:// (or http://localhost) URLs'
fi
if [[ -n "$ONEX_CONNECTOR_CALLBACK_URLS" ]]; then
  validate_url_list "$ONEX_CONNECTOR_CALLBACK_URLS" \
    || fail 'Invalid OneX connector callback URLs: expected comma-separated https:// URLs'
fi

trap 'printf "[ticket-demo] ERROR: deployment failed near line %s\n" "$LINENO" >&2' ERR

TEMPLATE_FILE="${ROOT_DIR}/infra/template.yaml"
CONFIG_FILE="${ROOT_DIR}/frontend/public/config.js"
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text --region "$REGION")"
PROJECT_NAME="$(printf '%s' "$STACK_NAME" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-' '-' | cut -c1-32)"
PROJECT_NAME="${PROJECT_NAME#-}"
PROJECT_NAME="${PROJECT_NAME%-}"
[[ "$PROJECT_NAME" =~ ^[a-z] ]] || PROJECT_NAME="t-${PROJECT_NAME}"
PROJECT_NAME="$(printf '%s' "$PROJECT_NAME" | cut -c1-32)"
PROJECT_NAME="${PROJECT_NAME%-}"
COGNITO_DOMAIN_PREFIX="${PROJECT_NAME}-${ACCOUNT_ID}"
if ((${#COGNITO_DOMAIN_PREFIX} > 63)); then
  fail "Invalid Cognito domain prefix '${COGNITO_DOMAIN_PREFIX}': must be at most 63 characters"
fi
if [[ "$COGNITO_DOMAIN_PREFIX" == *aws* || "$COGNITO_DOMAIN_PREFIX" == *amazon* || "$COGNITO_DOMAIN_PREFIX" == *cognito* ]]; then
  fail "Invalid Cognito domain prefix '${COGNITO_DOMAIN_PREFIX}': must not contain 'aws', 'amazon', or 'cognito'"
fi
ARTIFACT_BUCKET="$(printf '%s-artifacts-%s-%s\n' "$STACK_NAME" "$ACCOUNT_ID" "$REGION" | tr '[:upper:]' '[:lower:]')"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf -- "$TEMP_DIR"' EXIT
LAMBDA_STAGE_DIR="${TEMP_DIR}/lambda-package"
STAGED_TEMPLATE_FILE="${LAMBDA_STAGE_DIR}/template.yaml"

log "Using stack ${STACK_NAME} in ${REGION}"
if ! aws s3api head-bucket --bucket "$ARTIFACT_BUCKET" --region "$REGION" >/dev/null 2>&1; then
  log "Creating artifact bucket ${ARTIFACT_BUCKET}"
  if [[ "$REGION" == 'us-east-1' ]]; then
    aws s3api create-bucket --bucket "$ARTIFACT_BUCKET" --region "$REGION" >/dev/null
  else
    aws s3api create-bucket \
      --bucket "$ARTIFACT_BUCKET" \
      --region "$REGION" \
      --create-bucket-configuration "LocationConstraint=${REGION}" >/dev/null
  fi
  aws s3api put-public-access-block \
    --bucket "$ARTIFACT_BUCKET" \
    --region "$REGION" \
    --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  aws s3api put-bucket-encryption \
    --bucket "$ARTIFACT_BUCKET" \
    --region "$REGION" \
    --server-side-encryption-configuration \
    '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
fi

log 'Validating CloudFormation template'
aws cloudformation validate-template \
  --template-body "file://${TEMPLATE_FILE}" \
  --region "$REGION" >/dev/null

log 'Packaging Lambda source'
node "${SCRIPT_DIR}/stage-lambda.mjs" \
  --root "$ROOT_DIR" \
  --template "$TEMPLATE_FILE" \
  --output-dir "$LAMBDA_STAGE_DIR"

aws cloudformation package \
  --template-file "$STAGED_TEMPLATE_FILE" \
  --s3-bucket "$ARTIFACT_BUCKET" \
  --s3-prefix lambda \
  --output-template-file "${TEMP_DIR}/packaged.yaml" \
  --region "$REGION" >/dev/null

PARAMETER_OVERRIDES=("ProjectName=${PROJECT_NAME}")
if [[ "$QUICK_REDIRECT_URLS_SET" == true ]]; then
  PARAMETER_OVERRIDES+=("QuickRedirectUrls=${QUICK_REDIRECT_URLS}")
fi
if [[ -n "$ONEX_UI_URLS" ]]; then
  PARAMETER_OVERRIDES+=("OneXUiUrls=${ONEX_UI_URLS}")
fi
if [[ -n "$ONEX_CONNECTOR_CALLBACK_URLS" ]]; then
  PARAMETER_OVERRIDES+=("OneXConnectorCallbackUrls=${ONEX_CONNECTOR_CALLBACK_URLS}")
fi

DEPLOY_ARGS=()
if [[ "$PREVIEW" == true ]]; then
  DEPLOY_ARGS+=(--no-execute-changeset)
  log 'Creating a change set for review (not executed)'
else
  log 'Deploying CloudFormation stack'
fi
aws cloudformation deploy \
  --template-file "${TEMP_DIR}/packaged.yaml" \
  --stack-name "$STACK_NAME" \
  --region "$REGION" \
  --capabilities CAPABILITY_IAM \
  --no-fail-on-empty-changeset \
  --parameter-overrides "${PARAMETER_OVERRIDES[@]}" \
  ${DEPLOY_ARGS[@]+"${DEPLOY_ARGS[@]}"}

if [[ "$PREVIEW" == true ]]; then
  log 'Preview only: nothing was changed. Review the change set with the command above,'
  log 'then run aws cloudformation execute-change-set, or this script without --preview.'
  exit 0
fi

API_URL="$(stack_output ApiUrl)"
OUTPUT_REGION="$(stack_output Region)"
USER_POOL_ID="$(stack_output UserPoolId)"
USER_POOL_CLIENT_ID="$(stack_output UserPoolClientId)"
mkdir -p -- "$(dirname -- "$CONFIG_FILE")"
cat > "$CONFIG_FILE" <<EOF
export const CONFIG = Object.freeze({
  region: $(json_string "$OUTPUT_REGION"),
  apiUrl: $(json_string "$API_URL"),
  userPoolId: $(json_string "$USER_POOL_ID"),
  userPoolClientId: $(json_string "$USER_POOL_CLIENT_ID")
});
EOF

log "Wrote ${CONFIG_FILE}"
aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" \
  --region "$REGION" \
  --query 'Stacks[0].Outputs' \
  --output table
