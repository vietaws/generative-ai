#!/usr/bin/env bash
# Module 09: delete every AWS resource the OneX Agent demo (modules 02-08) created.
#
# Deletes: AgentCore Browser, Gateways and targets, Policy engines and policies,
# OAuth2 credential providers and their Secrets Manager secrets, Memory, the
# Knowledge Base, the Runtime, leftover workload identities, log deliveries and
# log groups of these resources, the KB and recordings buckets, ECR onex-agent,
# IAM roles OneXAgent*Role (and the console-created KB role), SSM /onex-agent/*,
# and the Amplify app onex-ui.
#
# Never touches the Ticket App: CloudFormation stack ticket-demo, its Cognito
# user pool and app clients (onex-connector, onex-user-connector, onex-ui stay in
# the stack and keep working), the Ticket API, the web app, AWS Quick resources,
# the default token vault and account-wide settings such as Transaction Search.
#
# Resources are found from SSM /onex-agent/* (the IDs actually deployed) and the
# names in PLAN.md section 4, so the script also works when a resource was
# created with another name (for example from the console). It is idempotent:
# run it again after a failure.
#
# Usage:
#   ./destroy-bedrock-agentcore.sh --dry-run     # list what would be deleted, change nothing
#   ./destroy-bedrock-agentcore.sh               # asks before every step
#   ./destroy-bedrock-agentcore.sh --yes         # no questions (CI or a rehearsed demo)
#
# Bash 3.2 compatible (default macOS bash). Needs: aws (CLI v2), jq.

set -euo pipefail
set -o noglob   # IDs are split on whitespace below; never expand them as globs

REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-ap-southeast-1}}"
DRY_RUN=false
ASSUME_YES=false
WAIT_SECONDS=10
WAIT_TRIES=60          # 10 minutes per resource
FAILED=0

# Fixed names from PLAN.md section 4 and the module READMEs.
RUNTIME_NAME='onex_agent'
RUNTIME_ROLE='OneXAgentRuntimeRole'
GATEWAY_ROLE='OneXAgentGatewayRole'
KB_ROLE='OneXAgentKbRole'
BROWSER_ROLE='OneXAgentBrowserRole'
GATEWAY_NAMES='onex-agent-gateway onex-agent-gateway-user'
PROVIDER_NAMES='onex-connector onex-user-connector'
MEMORY_PREFIX='onex_agent_memory-'
POLICY_ENGINE_PREFIX='onex_agent_policy'
BROWSER_NAME='onex_ticket_app_browser'
KB_NAME='onex-agent-kb'
ECR_REPO='onex-agent'
AMPLIFY_APP='onex-ui'
SSM_PATH='/onex-agent/'

log()  { printf '[onex-cleanup] %s\n' "$*"; }
warn() { printf '[onex-cleanup] WARN: %s\n' "$*" >&2; }
fail() { printf '[onex-cleanup] ERROR: %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
  printf 'Options:\n  --dry-run        only list resources and print the delete commands\n'
  printf '  --yes            do not ask for confirmation\n'
  printf '  --region REGION  default: AWS_REGION, AWS_DEFAULT_REGION or ap-southeast-1\n'
}

while (($# > 0)); do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --yes|-y) ASSUME_YES=true; shift ;;
    --region)
      (($# >= 2)) || fail '--region requires a value'
      REGION="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Unknown argument: $1 (see --help)" ;;
  esac
done
[[ "$REGION" =~ ^[a-z]{2}(-[a-z]+)+-[0-9]$ ]] || fail "Invalid region: $REGION"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION" AWS_PAGER=''

for cmd in aws jq; do
  command -v "$cmd" >/dev/null 2>&1 || fail "Required command not found: $cmd"
done
if ! $ASSUME_YES && ! $DRY_RUN; then
  { : </dev/tty; } 2>/dev/null || fail 'No terminal to ask for confirmation; use --dry-run or --yes'
fi

# ---------------------------------------------------------------- helpers

# Read-only AWS call printed as one value per line; empty on error or "None".
text() {
  local out
  out="$(aws "$@" --output text 2>/dev/null)" || return 0
  printf '%s\n' "$out" | tr '\t' '\n' | sed -e '/^None$/d' -e '/^$/d'
}

# Read-only AWS call as JSON; "{}" on error.
json() { aws "$@" --output json 2>/dev/null || printf '{}\n'; }

# Mutating AWS call. Printed; skipped in dry-run; a failure is counted, not fatal.
try() {
  local shown="$*"
  ((${#shown} > 220)) && shown="${shown:0:217}..."
  if $DRY_RUN; then
    printf '  [dry-run] %s\n' "$shown"
    return 0
  fi
  printf '  + %s\n' "$shown"
  if ! "$@" >/dev/null; then
    warn "failed: $shown"
    FAILED=$((FAILED + 1))
  fi
  return 0
}

# add LIST_VAR value: append a value once (newline-separated list).
add() {
  local var="$1" val="${2:-}"
  [[ -z "$val" || "$val" == None || "$val" == null ]] && return 0
  case $'\n'"${!var}" in
    *$'\n'"$val"$'\n'*) return 0 ;;
  esac
  printf -v "$var" '%s%s\n' "${!var}" "$val"
}

has() {  # has LIST_VAR value
  local var="$1"
  case $'\n'"${!var}" in *$'\n'"$2"$'\n'*) return 0 ;; esac
  return 1
}

count() { printf '%s' "${!1}" | grep -c . || true; }

confirm() {
  $DRY_RUN && return 0
  $ASSUME_YES && return 0
  local answer=''
  printf '%s [y/N] ' "$1"
  read -r answer </dev/tty || answer=''
  [[ "$answer" =~ ^[Yy]([Ee][Ss])?$ ]]
}

# step "Title" LIST_VAR: prints the items; returns 1 when empty or declined.
step() {
  local title="$1" var="$2" item
  printf '\n== %s\n' "$title"
  if [[ -z "${!var}" ]]; then
    log 'nothing to delete'
    return 1
  fi
  for item in ${!var}; do printf '  - %s\n' "$item"; done
  if ! confirm "Delete these?"; then
    log 'skipped'
    return 1
  fi
}

# wait_gone "label" command...: polls while the command succeeds (resource exists).
wait_gone() {
  local label="$1" i
  shift
  $DRY_RUN && return 0
  for ((i = 1; i <= WAIT_TRIES; i++)); do
    if ! "$@" >/dev/null 2>&1; then
      log "  $label deleted"
      return 0
    fi
    sleep "$WAIT_SECONDS"
  done
  warn "$label still exists after $((WAIT_SECONDS * WAIT_TRIES))s"
  FAILED=$((FAILED + 1))
}

ssm_value() { text ssm get-parameter --name "${SSM_PATH}$1" --query Parameter.Value; }

# A role owned by a CloudFormation stack (for example ticket-demo) is never deleted.
role_deletable() {
  local role="$1" stack
  aws iam get-role --role-name "$role" >/dev/null 2>&1 || return 1
  stack="$(text iam list-role-tags --role-name "$role" \
    --query "Tags[?Key=='aws:cloudformation:stack-name'].Value | [0]")"
  if [[ -n "$stack" ]]; then
    warn "role $role belongs to stack $stack; keeping it"
    return 1
  fi
}

# ---------------------------------------------------------------- discovery

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)" \
  || fail 'No AWS credentials (set AWS_PROFILE or similar)'
CALLER="$(aws sts get-caller-identity --query Arn --output text)"

log "Account $ACCOUNT_ID, Region $REGION, caller $CALLER"
log 'Finding OneX Agent demo resources (read-only)...'

RUNTIME_IDS='' MEMORY_IDS='' GATEWAY_IDS='' POLICY_ENGINE_IDS='' BROWSER_IDS=''
PROVIDERS='' SECRETS='' KB_IDS='' BUCKETS='' ROLES='' ECR_REPOS='' AMPLIFY_APPS=''
SSM_NAMES='' WORKLOAD_IDS='' DELIVERY_SOURCES='' LOG_GROUPS='' RESOURCE_IDS=''
CANDIDATE_ROLES=''

# Runtime: the ARN saved in SSM, the conventional name, or any Runtime using the demo role.
runtime_arn="$(ssm_value runtime_arn)"
if [[ -n "$runtime_arn" ]] && aws bedrock-agentcore-control get-agent-runtime \
     --agent-runtime-id "${runtime_arn##*/}" >/dev/null 2>&1; then
  add RUNTIME_IDS "${runtime_arn##*/}"
fi
while read -r rt_id rt_name; do
  [[ -n "${rt_id:-}" ]] || continue
  if [[ "$rt_name" == "$RUNTIME_NAME" ]]; then
    add RUNTIME_IDS "$rt_id"
    continue
  fi
  rt_role="$(text bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$rt_id" --query roleArn)"
  [[ "$rt_role" == */"$RUNTIME_ROLE" ]] && add RUNTIME_IDS "$rt_id"
done < <(text bedrock-agentcore-control list-agent-runtimes \
           --query 'agentRuntimes[].[agentRuntimeId, agentRuntimeName]' | paste - - 2>/dev/null || true)

# Memory: SSM memory_id and the conventional name prefix.
memory_id="$(ssm_value memory_id)"
if [[ -n "$memory_id" ]] && aws bedrock-agentcore-control get-memory --memory-id "$memory_id" >/dev/null 2>&1; then
  add MEMORY_IDS "$memory_id"
fi
for id in $(text bedrock-agentcore-control list-memories \
              --query "memories[?starts_with(id, '${MEMORY_PREFIX}')].id"); do
  add MEMORY_IDS "$id"
done

# Gateways: the IDs in the SSM URLs, the conventional names, or any Gateway using the demo role.
for p in gateway_url user_gateway_url; do
  url="$(ssm_value "$p")"
  [[ -n "$url" ]] || continue
  gw="${url#https://}"; gw="${gw%%.*}"
  aws bedrock-agentcore-control get-gateway --gateway-identifier "$gw" >/dev/null 2>&1 && add GATEWAY_IDS "$gw"
done
while read -r gw_id gw_name; do
  [[ -n "${gw_id:-}" ]] || continue
  case " $GATEWAY_NAMES " in *" $gw_name "*) add GATEWAY_IDS "$gw_id"; continue ;; esac
  gw_role="$(text bedrock-agentcore-control get-gateway --gateway-identifier "$gw_id" --query roleArn)"
  [[ "$gw_role" == */"$GATEWAY_ROLE" ]] && add GATEWAY_IDS "$gw_id"
done < <(text bedrock-agentcore-control list-gateways --query 'items[].[gatewayId, name]' | paste - - 2>/dev/null || true)

# Policy engines: attached to a demo Gateway, or the conventional name.
for gw in $GATEWAY_IDS; do
  pe_arn="$(text bedrock-agentcore-control get-gateway --gateway-identifier "$gw" --query policyEngineConfiguration.arn)"
  [[ -n "$pe_arn" ]] && add POLICY_ENGINE_IDS "${pe_arn##*/}"
done
for id in $(text bedrock-agentcore-control list-policy-engines \
              --query "policyEngines[?starts_with(name, '${POLICY_ENGINE_PREFIX}')].policyEngineId"); do
  add POLICY_ENGINE_IDS "$id"
done

# Browser: SSM browser_id and the conventional name; its role and recordings bucket.
browser_id="$(ssm_value browser_id)"
if [[ -n "$browser_id" ]] && aws bedrock-agentcore-control get-browser --browser-id "$browser_id" >/dev/null 2>&1; then
  add BROWSER_IDS "$browser_id"
fi
for id in $(text bedrock-agentcore-control list-browsers --type CUSTOM \
              --query "browserSummaries[?name=='${BROWSER_NAME}'].browserId"); do
  add BROWSER_IDS "$id"
done
for id in $BROWSER_IDS; do
  b_json="$(json bedrock-agentcore-control get-browser --browser-id "$id")"
  b_role="$(jq -r '.executionRoleArn // empty' <<<"$b_json")"
  [[ "${b_role##*/}" == OneXAgent* ]] && add CANDIDATE_ROLES "${b_role##*/}"
  b_bucket="$(jq -r '.recording.s3Location.bucket // empty' <<<"$b_json")"
  [[ "$b_bucket" == onex-agent-* ]] && add BUCKETS "$b_bucket"
done

# Credential providers and their token vault secrets.
for name in $PROVIDER_NAMES; do
  secret="$(text bedrock-agentcore-control get-oauth2-credential-provider --name "$name" \
              --query clientSecretArn.secretArn)" || true
  if aws bedrock-agentcore-control get-oauth2-credential-provider --name "$name" >/dev/null 2>&1; then
    add PROVIDERS "$name"
    add SECRETS "$secret"
  fi
done

# Knowledge Base: SSM knowledge_base_id and the conventional name; its buckets and role.
kb_id="$(ssm_value knowledge_base_id)"
if [[ -n "$kb_id" ]] && aws bedrock-agent get-knowledge-base --knowledge-base-id "$kb_id" >/dev/null 2>&1; then
  add KB_IDS "$kb_id"
fi
for id in $(text bedrock-agent list-knowledge-bases --query "knowledgeBaseSummaries[?name=='${KB_NAME}'].knowledgeBaseId"); do
  add KB_IDS "$id"
done
KB_SERVICE_ROLES=''
for id in $KB_IDS; do
  add KB_SERVICE_ROLES "$(text bedrock-agent get-knowledge-base --knowledge-base-id "$id" --query knowledgeBase.roleArn)"
  for ds in $(text bedrock-agent list-data-sources --knowledge-base-id "$id" --query 'dataSourceSummaries[].dataSourceId'); do
    ds_bucket="$(json bedrock-agent get-data-source --knowledge-base-id "$id" --data-source-id "$ds" | jq -r '
      .dataSource.dataSourceConfiguration
      | (.s3Configuration.bucketArn
         // (try (.managedKnowledgeBaseConnectorConfiguration.connectorParameters | fromjson
                  | .connectionConfiguration.bucketArn) catch null))
      // empty' 2>/dev/null || true)"
    ds_bucket="${ds_bucket##*:}"
    [[ "$ds_bucket" == onex-agent-* ]] && add BUCKETS "$ds_bucket"
  done
done
# A KB service role is deleted only if no other (non-demo) Knowledge Base uses it.
if [[ -n "$KB_SERVICE_ROLES" ]]; then
  for other in $(text bedrock-agent list-knowledge-bases --query 'knowledgeBaseSummaries[].knowledgeBaseId'); do
    has KB_IDS "$other" && continue
    other_role="$(text bedrock-agent get-knowledge-base --knowledge-base-id "$other" --query knowledgeBase.roleArn)"
    if has KB_SERVICE_ROLES "$other_role"; then
      warn "KB role ${other_role##*/} is also used by Knowledge Base $other; keeping it"
      KB_SERVICE_ROLES="$(printf '%s' "$KB_SERVICE_ROLES" | grep -vxF "$other_role" || true)"
      [[ -n "$KB_SERVICE_ROLES" ]] && KB_SERVICE_ROLES="$KB_SERVICE_ROLES"$'\n'
    fi
  done
fi
for arn in $KB_SERVICE_ROLES; do add CANDIDATE_ROLES "${arn##*/}"; done

# Buckets by convention and from SSM.
for b in "onex-agent-kb-${ACCOUNT_ID}" "onex-agent-browser-${ACCOUNT_ID}" "$(ssm_value recordings_bucket)"; do
  [[ -n "$b" ]] && aws s3api head-bucket --bucket "$b" >/dev/null 2>&1 && add BUCKETS "$b"
done

# IAM roles.
for r in "$RUNTIME_ROLE" "$GATEWAY_ROLE" "$KB_ROLE" "$BROWSER_ROLE"; do add CANDIDATE_ROLES "$r"; done
for r in $CANDIDATE_ROLES; do role_deletable "$r" && add ROLES "$r"; done

# ECR, Amplify, SSM.
aws ecr describe-repositories --repository-names "$ECR_REPO" >/dev/null 2>&1 && add ECR_REPOS "$ECR_REPO"
for id in $(text amplify list-apps --query "apps[?name=='${AMPLIFY_APP}'].appId"); do add AMPLIFY_APPS "$id"; done
for n in $(text ssm get-parameters-by-path --path "$SSM_PATH" --recursive --query 'Parameters[].Name'); do
  add SSM_NAMES "$n"
done

# Workload identities: AgentCore names them after the Runtime or Gateway ID.
for name in $(text bedrock-agentcore-control list-workload-identities --query 'workloadIdentities[].name'); do
  if has RUNTIME_IDS "$name" || has GATEWAY_IDS "$name" \
     || [[ "$name" == "${RUNTIME_NAME}"* || "$name" == onex-agent* ]]; then
    add WORKLOAD_IDS "$name"
  fi
done

# Observability: log delivery sources of these resources, and their log groups.
for id in $RUNTIME_IDS $MEMORY_IDS $GATEWAY_IDS $BROWSER_IDS $KB_IDS; do add RESOURCE_IDS "$id"; done
if [[ -n "$RESOURCE_IDS" ]]; then
  sources_json="$(json logs describe-delivery-sources)"
  for id in $RESOURCE_IDS; do
    for src in $(jq -r --arg id "$id" \
        '.deliverySources[]? | select(any(.resourceArns[]?; endswith("/" + $id))) | .name' <<<"$sources_json"); do
      add DELIVERY_SOURCES "$src"
    done
    for lg in $(text logs describe-log-groups --log-group-name-pattern "$id" --query 'logGroups[].logGroupName'); do
      case "$lg" in
        /aws/bedrock-agentcore/*"$id"*|/aws/vendedlogs/*"$id"*) add LOG_GROUPS "$lg" ;;
      esac
    done
  done
fi

# ---------------------------------------------------------------- plan

printf '\nResources to delete in %s (account %s):\n' "$REGION" "$ACCOUNT_ID"
printf '  %-28s %s\n' \
  'Browsers' "$(count BROWSER_IDS)" \
  'Gateways (with targets)' "$(count GATEWAY_IDS)" \
  'Policy engines' "$(count POLICY_ENGINE_IDS)" \
  'Credential providers' "$(count PROVIDERS)" \
  'Token vault secrets' "$(count SECRETS)" \
  'Memories' "$(count MEMORY_IDS)" \
  'Knowledge Bases' "$(count KB_IDS)" \
  'Runtimes' "$(count RUNTIME_IDS)" \
  'Workload identities' "$(count WORKLOAD_IDS)" \
  'Log delivery sources' "$(count DELIVERY_SOURCES)" \
  'Log groups' "$(count LOG_GROUPS)" \
  'S3 buckets' "$(count BUCKETS)" \
  'ECR repositories' "$(count ECR_REPOS)" \
  'IAM roles' "$(count ROLES)" \
  'SSM parameters' "$(count SSM_NAMES)" \
  'Amplify apps' "$(count AMPLIFY_APPS)"
printf 'Kept: stack ticket-demo (Cognito pool and app clients, Ticket API, web app), AWS Quick.\n'

if $DRY_RUN; then
  log 'Dry run: nothing will be changed.'
elif ! $ASSUME_YES; then
  printf '\nThis permanently deletes the resources above, including Memory facts, KB documents,\n'
  printf 'browser recordings, container images and stored user tokens.\n'
  printf 'Type the account ID (%s) to continue: ' "$ACCOUNT_ID"
  read -r answer </dev/tty || answer=''
  [[ "$answer" == "$ACCOUNT_ID" ]] || { log 'Aborted; nothing was deleted.'; exit 0; }
fi

# ---------------------------------------------------------------- delete

# Log deliveries first, so no delivery points to a deleted resource. Log groups go at the end.
if step 'CloudWatch log deliveries' DELIVERY_SOURCES; then
  deliveries_json="$(json logs describe-deliveries)"
  for src in $DELIVERY_SOURCES; do
    dests=''
    for d in $(jq -r --arg s "$src" '.deliveries[]? | select(.deliverySourceName == $s) | .id' <<<"$deliveries_json"); do
      add dests "$(jq -r --arg d "$d" '.deliveries[] | select(.id == $d) | .deliveryDestinationArn' <<<"$deliveries_json")"
      try aws logs delete-delivery --id "$d"
    done
    for dest in $dests; do
      # Delete a destination only if no delivery of another source uses it.
      if jq -e --arg a "$dest" --arg s "$src" \
           'any(.deliveries[]?; .deliveryDestinationArn == $a and .deliverySourceName != $s)' \
           <<<"$deliveries_json" >/dev/null; then
        log "  keeping destination ${dest##*:} (used by another source)"
      else
        try aws logs delete-delivery-destination --name "${dest##*:}"
      fi
    done
    try aws logs delete-delivery-source --name "$src"
  done
fi

if step 'AgentCore Browser (stops active sessions first)' BROWSER_IDS; then
  for id in $BROWSER_IDS; do
    for s in $(text bedrock-agentcore list-browser-sessions --browser-identifier "$id" --status READY \
                 --query 'items[].sessionId'); do
      try aws bedrock-agentcore stop-browser-session --browser-identifier "$id" --session-id "$s"
    done
    try aws bedrock-agentcore-control delete-browser --browser-id "$id"
    wait_gone "browser $id" aws bedrock-agentcore-control get-browser --browser-id "$id"
  done
fi

# Gateways before Policy engines: deleting the Gateway also removes its engine attachment.
targets_left() {
  [[ -n "$(text bedrock-agentcore-control list-gateway-targets --gateway-identifier "$1" --query 'items[].targetId')" ]]
}
if step 'AgentCore Gateways and targets' GATEWAY_IDS; then
  for gw in $GATEWAY_IDS; do
    for t in $(text bedrock-agentcore-control list-gateway-targets --gateway-identifier "$gw" --query 'items[].targetId'); do
      try aws bedrock-agentcore-control delete-gateway-target --gateway-identifier "$gw" --target-id "$t"
    done
    wait_gone "targets of $gw" targets_left "$gw"
    try aws bedrock-agentcore-control delete-gateway --gateway-identifier "$gw"
    wait_gone "gateway $gw" aws bedrock-agentcore-control get-gateway --gateway-identifier "$gw"
  done
fi

policies_left() {
  [[ -n "$(text bedrock-agentcore-control list-policies --policy-engine-id "$1" --query 'policies[].policyId')" ]]
}
if step 'AgentCore Policy engines and Cedar policies' POLICY_ENGINE_IDS; then
  for pe in $POLICY_ENGINE_IDS; do
    for p in $(text bedrock-agentcore-control list-policies --policy-engine-id "$pe" --query 'policies[].policyId'); do
      try aws bedrock-agentcore-control delete-policy --policy-engine-id "$pe" --policy-id "$p"
    done
    wait_gone "policies of $pe" policies_left "$pe"
    try aws bedrock-agentcore-control delete-policy-engine --policy-engine-id "$pe"
    wait_gone "policy engine $pe" aws bedrock-agentcore-control get-policy-engine --policy-engine-id "$pe"
  done
fi

if step 'AgentCore Identity credential providers (deletes stored user tokens and secrets)' PROVIDERS; then
  for name in $PROVIDERS; do
    try aws bedrock-agentcore-control delete-oauth2-credential-provider --name "$name"
  done
  # AgentCore deletes the provider's managed secret; remove any that is left.
  $DRY_RUN || sleep 5
  for s in $SECRETS; do
    if $DRY_RUN; then
      printf '  [dry-run] check secret %s is gone\n' "${s##*:secret:}"
      continue
    fi
    if ! deleted="$(aws secretsmanager describe-secret --secret-id "$s" --query DeletedDate --output text 2>/dev/null)"; then
      log "  secret ${s##*:secret:} is gone"
    elif [[ "$deleted" == None ]]; then
      try aws secretsmanager delete-secret --secret-id "$s" --force-delete-without-recovery
    else
      log "  secret ${s##*:secret:} is scheduled for deletion ($deleted)"
    fi
  done
fi

if step 'AgentCore Memory (deletes all conversations and facts)' MEMORY_IDS; then
  for id in $MEMORY_IDS; do
    try aws bedrock-agentcore-control delete-memory --memory-id "$id"
    wait_gone "memory $id" aws bedrock-agentcore-control get-memory --memory-id "$id"
  done
fi

if step 'Bedrock Knowledge Base and data sources' KB_IDS; then
  for id in $KB_IDS; do
    for ds in $(text bedrock-agent list-data-sources --knowledge-base-id "$id" --query 'dataSourceSummaries[].dataSourceId'); do
      try aws bedrock-agent delete-data-source --knowledge-base-id "$id" --data-source-id "$ds"
    done
    try aws bedrock-agent delete-knowledge-base --knowledge-base-id "$id"
    wait_gone "knowledge base $id" aws bedrock-agent get-knowledge-base --knowledge-base-id "$id"
  done
fi

if step 'AgentCore Runtime and endpoints' RUNTIME_IDS; then
  for id in $RUNTIME_IDS; do
    for ep in $(text bedrock-agentcore-control list-agent-runtime-endpoints --agent-runtime-id "$id" \
                  --query "runtimeEndpoints[?name!='DEFAULT'].name"); do
      try aws bedrock-agentcore-control delete-agent-runtime-endpoint --agent-runtime-id "$id" --endpoint-name "$ep"
    done
    try aws bedrock-agentcore-control delete-agent-runtime --agent-runtime-id "$id"
    wait_gone "runtime $id" aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$id"
  done
fi

# Usually removed together with the Runtime or Gateway; delete only what is left.
if step 'AgentCore workload identities (left over)' WORKLOAD_IDS; then
  for name in $WORKLOAD_IDS; do
    if $DRY_RUN || aws bedrock-agentcore-control get-workload-identity --name "$name" >/dev/null 2>&1; then
      try aws bedrock-agentcore-control delete-workload-identity --name "$name"
    else
      log "  $name already deleted with its resource"
    fi
  done
fi

if step 'CloudWatch log groups of these resources' LOG_GROUPS; then
  for lg in $LOG_GROUPS; do
    try aws logs delete-log-group --log-group-name "$lg"
  done
fi

if step 'S3 buckets (all object versions, then the bucket)' BUCKETS; then
  for b in $BUCKETS; do
    batch="$(mktemp)"
    while :; do
      aws s3api list-object-versions --bucket "$b" --max-items 1000 --output json 2>/dev/null \
        | jq -c '{Objects: ([.Versions[]?, .DeleteMarkers[]?] | map({Key, VersionId})), Quiet: true}' >"$batch" \
        || printf '{"Objects":[]}' >"$batch"
      n="$(jq '.Objects | length' "$batch")"
      ((n > 0)) || break
      log "  $b: deleting $n object versions"
      try aws s3api delete-objects --bucket "$b" --delete "file://$batch"
      $DRY_RUN && break
    done
    rm -f "$batch"
    try aws s3api delete-bucket --bucket "$b"
  done
fi

if step 'ECR repository and all images' ECR_REPOS; then
  for r in $ECR_REPOS; do
    try aws ecr delete-repository --repository-name "$r" --force
  done
fi

# Customer managed policies are deleted only if demo-specific and no longer attached.
delete_policy_if_unused() {
  local arn="$1" name="${1##*/}" attached v
  [[ "$arn" == "arn:aws:iam::${ACCOUNT_ID}:policy/"* ]] || return 0   # AWS managed: never
  case "$name" in
    OneXAgent*|AmazonBedrock*PolicyForKnowledgeBase_*) ;;
    *) log "  keeping policy $name (not created by this demo)"; return 0 ;;
  esac
  if $DRY_RUN; then
    printf '  [dry-run] aws iam delete-policy --policy-arn %s (if no longer attached)\n' "$arn"
    return 0
  fi
  attached="$(text iam get-policy --policy-arn "$arn" --query Policy.AttachmentCount)"
  if [[ "$attached" != 0 ]]; then
    log "  keeping policy $name (still attached elsewhere)"
    return 0
  fi
  for v in $(text iam list-policy-versions --policy-arn "$arn" --query 'Versions[?!IsDefaultVersion].VersionId'); do
    try aws iam delete-policy-version --policy-arn "$arn" --version-id "$v"
  done
  try aws iam delete-policy --policy-arn "$arn"
}

if step 'IAM roles and their policies' ROLES; then
  for role in $ROLES; do
    for p in $(text iam list-role-policies --role-name "$role" --query 'PolicyNames[]'); do
      try aws iam delete-role-policy --role-name "$role" --policy-name "$p"
    done
    for arn in $(text iam list-attached-role-policies --role-name "$role" --query 'AttachedPolicies[].PolicyArn'); do
      try aws iam detach-role-policy --role-name "$role" --policy-arn "$arn"
      delete_policy_if_unused "$arn"
    done
    for ip in $(text iam list-instance-profiles-for-role --role-name "$role" --query 'InstanceProfiles[].InstanceProfileName'); do
      try aws iam remove-role-from-instance-profile --instance-profile-name "$ip" --role-name "$role"
    done
    try aws iam delete-role --role-name "$role"
  done
fi

if step "SSM parameters under ${SSM_PATH}" SSM_NAMES; then
  # delete-parameters accepts at most 10 names per call.
  batch=()
  for n in $SSM_NAMES; do
    batch+=("$n")
    if ((${#batch[@]} == 10)); then
      try aws ssm delete-parameters --names "${batch[@]}"
      batch=()
    fi
  done
  if ((${#batch[@]} > 0)); then
    try aws ssm delete-parameters --names "${batch[@]}"
  fi
fi

if step "Amplify app ${AMPLIFY_APP} (OneX UI hosting)" AMPLIFY_APPS; then
  for id in $AMPLIFY_APPS; do
    try aws amplify delete-app --app-id "$id"
  done
fi

# ---------------------------------------------------------------- summary

printf '\n'
if $DRY_RUN; then
  log 'Dry run finished; nothing was changed. Run without --dry-run to delete.'
elif ((FAILED > 0)); then
  log "Finished with $FAILED failed call(s). Fix the cause and run the script again; it only deletes what is left."
else
  log 'OneX Agent demo resources deleted.'
fi
cat <<'EOF'
Left in place on purpose (Ticket App keeps working):
  - Stack ticket-demo with the Cognito app clients onex-connector, onex-user-connector
    and onex-ui, and their entries in the Ticket API authorizer audience. They are
    harmless without OneX; removing them needs a ticket-demo stack update (PLAN.md section 6).
  - Tickets created by OneX Agent stay in the Ticket App ("Tạo bởi AI Agent").
  - Account-wide CloudWatch Transaction Search and the aws/spans log group.
  - Local folders such as */.venv: delete them by hand if no longer needed.
EOF
((FAILED == 0))
