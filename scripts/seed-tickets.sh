#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SEED_DIR="${SCRIPT_DIR}/seed"
# shellcheck source=lib/common.sh
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib/common.sh"

parse_common_args "$@"
require_cmd node npm

DRY_RUN=false
if ((${#COMMON_REMAINING_ARGS[@]} > 0)); then
  for argument in "${COMMON_REMAINING_ARGS[@]}"; do
    if [[ "$argument" == '--dry-run' ]]; then
      DRY_RUN=true
    fi
  done
fi

if [[ -f "${SEED_DIR}/package-lock.json" ]]; then
  npm ci --silent --prefix "$SEED_DIR"
else
  npm install --silent --prefix "$SEED_DIR"
fi

if [[ "$DRY_RUN" == true ]]; then
  node "${SEED_DIR}/seed.mjs" --region "$REGION" "${COMMON_REMAINING_ARGS[@]}"
  exit 0
fi

require_cmd aws
TICKETS_TABLE="$(stack_output TicketsTableName)"
COUNTERS_TABLE="$(stack_output CountersTableName)"
STACK_REGION="$(stack_output Region)"
if ((${#COMMON_REMAINING_ARGS[@]} > 0)); then
  node "${SEED_DIR}/seed.mjs" \
    --tickets-table "$TICKETS_TABLE" \
    --counters-table "$COUNTERS_TABLE" \
    --region "$STACK_REGION" \
    "${COMMON_REMAINING_ARGS[@]}"
else
  node "${SEED_DIR}/seed.mjs" \
    --tickets-table "$TICKETS_TABLE" \
    --counters-table "$COUNTERS_TABLE" \
    --region "$STACK_REGION"
fi
