#!/usr/bin/env bash
set -euo pipefail

STACK_NAME='ticket-demo'
REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-ap-southeast-1}}"
COMMON_REMAINING_ARGS=()

log() {
  printf '[ticket-demo] %s\n' "$*"
}

fail() {
  printf '[ticket-demo] ERROR: %s\n' "$*" >&2
  exit 1
}

require_cmd() {
  local command_name
  for command_name in "$@"; do
    command -v "$command_name" >/dev/null 2>&1 || fail "Required command not found: ${command_name}"
  done
}

parse_common_args() {
  COMMON_REMAINING_ARGS=()
  while (($# > 0)); do
    case "$1" in
      --stack-name)
        (($# >= 2)) || fail '--stack-name requires a value'
        STACK_NAME="$2"
        shift 2
        ;;
      --region)
        (($# >= 2)) || fail '--region requires a value'
        REGION="$2"
        shift 2
        ;;
      --)
        shift
        COMMON_REMAINING_ARGS+=("$@")
        break
        ;;
      *)
        COMMON_REMAINING_ARGS+=("$1")
        shift
        ;;
    esac
  done
  [[ "$STACK_NAME" =~ ^[a-zA-Z][-a-zA-Z0-9]*$ ]] || fail "Invalid CloudFormation stack name: ${STACK_NAME}"
  export AWS_REGION="$REGION"
  export AWS_DEFAULT_REGION="$REGION"
}

stack_output() {
  local key="$1"
  local value
  value="$(aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='${key}'].OutputValue | [0]" \
    --output text)"
  if [[ -z "$value" || "$value" == 'None' || "$value" == 'null' ]]; then
    fail "Stack output ${key} was not found in ${STACK_NAME} (${REGION})"
  fi
  printf '%s\n' "$value"
}

artifact_bucket_name() {
  local account_id
  account_id="$(aws sts get-caller-identity --query Account --output text --region "$REGION")"
  printf '%s-artifacts-%s-%s\n' "$STACK_NAME" "$account_id" "$REGION" | tr '[:upper:]' '[:lower:]'
}

json_string() {
  jq -Rn --arg value "$1" '$value'
}
