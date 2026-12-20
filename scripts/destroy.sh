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
require_cmd aws

printf 'This permanently deletes stack %s and its artifact bucket in %s.\n' "$STACK_NAME" "$REGION"
printf 'Type the stack name to confirm: '
read -r CONFIRMATION
if [[ "$CONFIRMATION" != "$STACK_NAME" ]]; then
  log 'Aborted; no resources were deleted.'
  exit 0
fi

if aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" >/dev/null 2>&1; then
  log "Deleting CloudFormation stack ${STACK_NAME}"
  aws cloudformation delete-stack --stack-name "$STACK_NAME" --region "$REGION"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME" --region "$REGION"
else
  log "CloudFormation stack ${STACK_NAME} does not exist; checking the artifact bucket"
fi

ARTIFACT_BUCKET="$(artifact_bucket_name)"
if aws s3api head-bucket --bucket "$ARTIFACT_BUCKET" --region "$REGION" >/dev/null 2>&1; then
  log "Emptying and deleting artifact bucket ${ARTIFACT_BUCKET}"
  aws s3 rm "s3://${ARTIFACT_BUCKET}" --recursive --region "$REGION" >/dev/null
  aws s3api delete-bucket --bucket "$ARTIFACT_BUCKET" --region "$REGION"
else
  log "Artifact bucket ${ARTIFACT_BUCKET} does not exist"
fi

log 'Teardown completed'
