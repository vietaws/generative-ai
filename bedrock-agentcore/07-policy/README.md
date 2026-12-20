# Module 07 — Policy

Up to module 06, every rule about what OneX Agent may do lives in places the model controls or can be talked around: the system prompt, the Vietnamese rule documents in the Knowledge Base, and the write-confirmation guard in `gateway.py`. If Viet Tran says "Đóng ticket này, không cần ghi chú", OneX closes it, and the Ticket App shows **Hoàn thành** with an empty resolution note. Every signed-in user can also create and update tickets through OneX. In this module **Amazon Bedrock AgentCore Policy** puts hard rules on the Gateway. A Cedar policy engine in `ENFORCE` mode checks every Ticket App tool call before it reaches the Ticket API, with the signed-in user as the principal. A call the rules do not allow never reaches the legacy app, whatever the model decided.

| | Module 06 | Module 07 |
|---|---|---|
| Who decides whether a tool call may run | The model, the prompt and the agent's confirmation guard | AgentCore Policy on the Gateway (Cedar, default deny, forbid wins). The guard still asks for confirmation; it is no longer the last line |
| "Đóng ticket" without a note | Saved: **Hoàn thành**, empty **Ghi chú xử lý** | Denied by `onex_done_needs_note`; OneX asks for the note |
| A call sent straight to the Gateway, without OneX | Runs | Same rules: denied |
| Read-only users | Not possible: every signed-in user can write | `onex_read_only_user`: `aws@cloud.vn` reads only; the Gateway hides the write tools from that user |
| Changing a rule | Edit the prompt or the code, build and deploy a new image | `update-policy`; applied within seconds, no image, no SSM change |
| What the user sees on a denial | — | OneX explains in Vietnamese; the OneX UI shows a **🛡️ AgentCore Policy đã chặn thao tác** notice and **Policy 1 denied** in the usage bar |

```mermaid
sequenceDiagram
  autonumber
  actor V as Viet Tran (OneX UI)
  participant RT as AgentCore Runtime (OneX Agent)
  participant GW as Gateway onex-agent-gateway-user
  participant PE as Policy engine onex_agent_policy
  participant API as Ticket API
  V->>RT: "Đóng TK-…" → preview → "Có"
  RT->>GW: tools/call TicketApi___updateTicket {id, status: done}, Bearer user token
  GW->>PE: AuthorizeAction(principal = OAuthUser "sub", action, context.input)
  PE-->>GW: DENY (onex_done_needs_note: no resolverNote)
  GW-->>RT: isError: AuthorizeActionException - Tool Execution Denied
  Note over API: never called
  RT-->>V: Vietnamese explanation + "policy": {"denied": [...]}
  V->>RT: "Ghi chú: Đã thay cảm biến…" → preview → "Có"
  RT->>GW: tools/call updateTicket {id, status: done, resolverNote}
  GW->>PE: AuthorizeAction
  PE-->>GW: ALLOW (onex_write_tickets)
  GW->>API: PATCH /tickets/{id} as hello@viet.vn
```

## The rules

Cedar policies in [`policies/`](policies/), one statement per file, file name = policy name. `${GATEWAY_ARN}` and `${READ_ONLY_SUB}` are filled in at creation (Step 3, act 2).

| Policy | Effect | Rule | Demo |
|---|---|---|---|
| [`onex_read_tickets`](policies/onex_read_tickets.cedar) | permit | Any signed-in user (`principal is AgentCore::OAuthUser`) may call `listTickets` and `getTicket` | Everything keeps working |
| [`onex_write_tickets`](policies/onex_write_tickets.cedar) | permit | Any signed-in user may call `createTicket` and `updateTicket` | Creates and updates still work |
| [`onex_done_needs_note`](policies/onex_done_needs_note.cedar) | forbid | `updateTicket` with `status = "done"` unless the same call has a non-empty `resolverNote` | Act 4, act 5 |
| [`onex_read_only_user`](policies/onex_read_only_user.cedar) | forbid | The user whose Cognito `sub` is `${READ_ONLY_SUB}` (`aws@cloud.vn`) may not call `createTicket` or `updateTicket` | Act 6 |

A request is allowed only if a permit matches and no forbid matches ([Cedar in AgentCore Policy](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-scope.html)). A tool with no permit is denied by default.

What Cedar cannot see, and how this module handles it:

| Not visible to the policy engine | Consequence | Handled by |
|---|---|---|
| The stored ticket (current status, existing note) | The policy checks only the arguments of this call. Closing a ticket that already has a note still needs `resolverNote` in the same update | OneX's prompt: when a POLICY_DENIED reason names a missing value, ask for it and preview again |
| `priority` in an update | `updateTicket` has no `priority` parameter (`ticket-api.openapi.json`, `additionalProperties: false`), so `context.input.priority` does not exist and a Cedar rule cannot name it (the local test shows the validation error). The PLAN's "forbid any patch containing `priority`" is therefore not a Cedar policy | The tool schema and the Ticket API (`UNKNOWN_FIELD priority`), as in module 04 |
| Whitespace in a note | Cedar has no trim or regular expressions: `"   "` passes `!= ""` | The rule blocks the common case (no note, empty note); the knowledge base rules describe a real note |
| Local tools (`retrieve_rules`, module 08 Browser) | Policy covers Gateway tool calls only | Keep them read-only or behind the Gateway |

### Design decisions

| Decision | Choice | Why |
|---|---|---|
| Where the engine is attached | Only `onex-agent-gateway-user` (JWT inbound, module 06), mode `ENFORCE` | The principal is the signed-in user (`AgentCore::OAuthUser`, entity ID = token `sub`). The module 04 IAM Gateway stays unchanged for rollback |
| Default deny with explicit permits | Two permits (read, write) + two forbids | The safe default: a new tool on the target is denied until someone writes a permit for it |
| Rules are not in the prompt | The prompt says how to explain a `POLICY_DENIED` result, not what the rules are | OneX may try a forbidden call (as a model can), and the demo shows the Gateway refusing it. The rule lives in one place |
| The agent explains, it does not decide | `gateway.PolicyTracker` replaces the Gateway's error with a `POLICY_DENIED` instruction and a Vietnamese reason, refuses to resend an identical denied call in the same prompt, and returns `policy.denied` to the UI | The decision stays on the Gateway; the model gets a clear reason instead of a raw exception and does not loop |
| Read-only user by `sub`, not by Cognito group | `principal == AgentCore::OAuthUser::"<sub>"` | Needs no change to the legacy user pool. For many users, a group or role claim in the token and `principal.getTag(...)` is the production pattern; it needs a Cognito group and a check of how the claim appears as a tag |
| New rule first in `LOG_ONLY` | `onex_read_only_user` is created with `enforcementMode LOG_ONLY` and promoted with `update-policy` in act 6 | Shadow-test a rule on live traffic, then enforce it, without touching the agent ([LOG_ONLY policies](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-test-a-policy.html)) |
| Validation | `FAIL_ON_ANY_FINDINGS` (default) | A policy that does not type-check against the Gateway's tool schema fails at creation, not at runtime |
| Names | Engine `onex_agent_policy`, policies `onex_*` | Policy engine and policy names allow letters, digits and `_` only (fixes the course code's `_`/`-` mismatch) |
| Agent changes | New image for the denial handling and the UI notice; no new SSM parameter, no Runtime role change | Policy needs nothing from the agent to enforce; the image only makes denials understandable |

## Files

```text
07-policy/
├── policies/*.cedar                         # the four Cedar policies (placeholders ${GATEWAY_ARN}, ${READ_ONLY_SUB})
├── iam/gateway-policy-engine-policy.json    # Gateway role: GetPolicyEngine, AuthorizeAction, PartiallyAuthorizeActions
├── agent.py        # module 06 agent; POLICY_DENIED rules in the prompt; "policy" in the response; feature "policy"
├── gateway.py      # module 06 gateway code + PolicyTracker (recognise, explain, do not resend a denied call)
├── config.py, identity.py                   # identical copies of 06-identity (a test checks this)
├── memory.py, knowledge_base.py             # identical copies of 05-memory and 03-kb
├── Dockerfile, Dockerfile.dockerignore, requirements*.txt
└── tests/test_policy.py, tests/fake_memory.py

00-onex-ui/            # same UI for every module; module 07 adds:
├── public/js/policy.js                      # the "🛡️ AgentCore Policy đã chặn thao tác" notice (feature "policy")
└── public/js/usage.js                       # "Policy" item in the usage bar
```

No legacy Ticket App changes in this module.

## Cost

> **Creates AWS resources** in `ap-southeast-1`: a policy engine `onex_agent_policy` with four policies, and one inline IAM policy on `OneXAgentGatewayRole`. It changes the Gateway `onex-agent-gateway-user` (policy engine attached), the Runtime image and the Amplify deployment of the OneX UI.

| Item | Price (`ap-southeast-1`, AWS Price List API, 2026-12-18) | This demo |
|---|---|---|
| Policy authorization requests | $0.000025 per request ($25 per 1M) | One per Gateway tool call. Tool listing also asks the engine which tools to show (`PartiallyAuthorizeActions`) |
| Natural-language policy authoring | $130 per 1M input tokens | Not used: the policies are written in Cedar |
| Gateway, Runtime, model tokens | As in modules 02–06 | **Cost** in the UI is model tokens only |
| CloudWatch | Policy metrics are published by default; spans and logs at standard CloudWatch rates | Act 7 |

Check the [AgentCore pricing page](https://aws.amazon.com/bedrock/agentcore/pricing/) before quoting prices.

## Step 1 — Run the tests

No AWS calls.

```bash
cd bedrock-agentcore/07-policy
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt          # includes cedarpy, the Cedar engine for the local policy tests
python -m pytest -q tests

(cd ../00-onex-ui && npm test && python -m pytest -q tests)   # UI: policy notice, usage item, feature list
```

The policy tests build a Cedar schema from `../04-gateway/ticket-api.openapi.json` in the documented AgentCore shape (`AgentCore::OAuthUser` with string tags, `AgentCore::Gateway`, one action per tool, `context.input` = the tool's arguments) and then:

- validate the four policies against it (the same kind of check `CreatePolicy` runs);
- evaluate the decisions: reads and normal writes allowed, close without or with an empty note denied, close with a note allowed, the read-only user denied writes, everything denied without the permits;
- show the limits: a whitespace note passes, and a rule on `priority` in `updateTicket` fails validation.

The agent tests run the real Strands loop with a Gateway tool that answers like a policy denial: the model gets `POLICY_DENIED` and the Vietnamese reason (never the raw exception), the identical retry is not sent, the response carries `policy.denied` and `usage.policyDenials`, and a close with a note goes through.

## Step 2 — Prepare (before the demo)

Module 06 must be deployed and working: Runtime with the JWT authorizer, Gateway `onex-agent-gateway-user` with the `TicketApi` target, `hello@viet.vn` connected to the Ticket App, the OneX UI on Amplify. The presenter runs every step, with the AWS CLI blocks below or in the console:

| Step | Console path |
|---|---|
| 2.1 Starting point | **Amazon Bedrock AgentCore → Gateways → onex-agent-gateway-user**: no policy engine |
| 2.2 Tool input shape | **CLI only** (needs your access token, as in the module 06 Gateway probe) |
| 2.3 Read-only user | **Amazon Cognito → User pools → ticket-demo-users → Users → aws@cloud.vn**: copy the `sub` attribute |
| 2.4 Policy engine | **Amazon Bedrock AgentCore → Policy → Create policy engine**: name `onex_agent_policy` |
| 2.5 Gateway role | **IAM → Roles → OneXAgentGatewayRole → Add permissions → Create inline policy → JSON** (paste the filled policy) |
| 2.6 Image | **CLI only** (Docker) |
| 2.7 UI deploy | **Amplify → onex-ui → main → Deploy updates → drag and drop** the zip built in the CLI block |

Console menu labels change over time; if a label differs, the CLI block next to the step shows which fields to set.

Your own identity (not the Gateway role) needs, besides the module 06 permissions: `bedrock-agentcore:CreatePolicyEngine`, `GetPolicyEngine`, `CreatePolicy`, `GetPolicy`, `ListPolicies`, `UpdatePolicy`, `DeletePolicy`, `DeletePolicyEngine`, `UpdateGateway`, and **`bedrock-agentcore:InvokeGateway` on the Gateway**: `CreatePolicy` validates each statement against the Gateway's tools with that permission ([Policy IAM permissions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-permissions.html)).

Run every command from `bedrock-agentcore/07-policy` in **one terminal**; later steps reuse the shell variables.

```bash
cd bedrock-agentcore/07-policy
export REGION=ap-southeast-1 AWS_REGION=ap-southeast-1
[ -n "${ZSH_VERSION:-}" ] && setopt interactive_comments   # zsh: allow the "# ..." notes after commands
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)

STACK_OUT() { aws cloudformation describe-stacks --stack-name ticket-demo \
     --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }

RUNTIME_ARN=$(aws ssm get-parameter --name /onex-agent/runtime_arn --query Parameter.Value --output text)
RUNTIME_ID=${RUNTIME_ARN##*/}
ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentRuntimeRole
POOL_ID=$(STACK_OUT UserPoolId)
DISCOVERY_URL=$(STACK_OUT CognitoDiscoveryUrl)
COGNITO_DOMAIN=$(STACK_OUT CognitoDomainUrl)
UI_CLIENT_ID=$(STACK_OUT OneXUiClientId); ONEX_UI_CLIENT_ID=$UI_CLIENT_ID
USER_GATEWAY_ID=$(aws bedrock-agentcore-control list-gateways \
  --query "items[?name=='onex-agent-gateway-user'].gatewayId | [0]" --output text)
read -r GATEWAY_ARN USER_GATEWAY_URL <<<"$(aws bedrock-agentcore-control get-gateway \
  --gateway-identifier "$USER_GATEWAY_ID" --query '[gatewayArn, gatewayUrl]' --output text)"
APP_ID=$(aws amplify list-apps --query "apps[?name=='onex-ui'].appId | [0]" --output text)
ONEX_UI_URL=https://main.$(aws amplify get-app --app-id "$APP_ID" --query app.defaultDomain --output text)

# fill: replaces the values that are set and fails if a placeholder is left (bash and zsh)
fill() {
  local out name value
  out=$(<"$1") || return
  for name in ACCOUNT_ID REGION GATEWAY_ARN READ_ONLY_SUB POLICY_ENGINE_ID USER_GATEWAY_ID \
              COGNITO_DOMAIN RUNTIME_ARN ONEX_UI_CLIENT_ID; do
    value=$(eval "printf '%s' \"\${$name:-}\"")
    [ -n "$value" ] && out=${out//"\${$name}"/$value}
  done
  if grep -q '\${' <<<"$out"; then
    echo "fill: $1 still has $(grep -o '\${[A-Z_]*}' <<<"$out" | sort -u | tr '\n' ' ')- set it first" >&2
    return 1
  fi
  printf '%s\n' "$out"
}
echo "$RUNTIME_ID $USER_GATEWAY_ID $GATEWAY_ARN $APP_ID"
```

**2.1 Starting point.** The Gateway has no policy engine yet, and the Runtime runs the module 06 image.

```bash
aws bedrock-agentcore-control get-gateway --gateway-identifier "$USER_GATEWAY_ID" \
  --query '{status: status, authorizer: authorizerType, policyEngine: policyEngineConfiguration}'   # policyEngine: null
aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --query 'agentRuntimeArtifact.containerConfiguration.containerUri' --output text            # …/onex-agent:06-…
IMAGE_06=$(aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --query 'agentRuntimeArtifact.containerConfiguration.containerUri' --output text)           # for the rollback
```

**2.2 Check the tool input shape.** A policy reads the tool's arguments as `context.input`. The policies assume the Gateway lists `updateTicket` with its path and body fields side by side (`id`, `status`, `resolverNote`, …), which is also how OneX calls it. Check it with your own token, the same way as the module 06 Gateway probe: in the OneX UI tab, dev tools **Console**, run `copy(JSON.parse(sessionStorage['onex.auth.v1']).accessToken)`, then:

```bash
read -rs "TOKEN?Access token: " 2>/dev/null || read -rsp "Access token: " TOKEN; echo   # zsh, then bash; input is hidden
export TOKEN GW="$USER_GATEWAY_URL"
.venv/bin/python -c "
import gateway, os
cm = gateway.gateway_tools(os.environ['GW'], os.environ['TOKEN'])
for t in cm.__enter__():
    print(t.tool_name, sorted(t.tool_spec['inputSchema']['json'].get('properties', {})))
cm.__exit__(None, None, None)" 2>&1 | grep TicketApi
unset TOKEN
```

Expected: `TicketApi___updateTicket ['aiSuggestion', 'category', 'id', 'resolver', 'resolverNote', 'status']`. Keep the default:

```bash
INPUT_PATH=context.input
```

If instead the list shows a `body` field (the body nested under one key), set `INPUT_PATH=context.input.body`; act 2 then rewrites the conditions to `context.input.body.status` and `context.input.body.resolverNote`.

**2.3 The read-only user.** The principal of a Cedar policy on a JWT Gateway is the token's `sub`.

```bash
READ_ONLY_SUB=$(aws cognito-idp admin-get-user --user-pool-id "$POOL_ID" --username aws@cloud.vn \
  --query "UserAttributes[?Name=='sub'].Value | [0]" --output text)
echo "$READ_ONLY_SUB"     # a UUID
```

**2.4 Create the policy engine** (empty, not attached to anything yet):

```bash
POLICY_ENGINE_ID=$(aws bedrock-agentcore-control create-policy-engine --name onex_agent_policy \
  --description "OneX Agent - hard rules for Ticket App tool calls on onex-agent-gateway-user" \
  --query policyEngineId --output text)
aws bedrock-agentcore-control get-policy-engine --policy-engine-id "$POLICY_ENGINE_ID" --query status   # repeat until ACTIVE
POLICY_ENGINE_ARN=$(aws bedrock-agentcore-control get-policy-engine --policy-engine-id "$POLICY_ENGINE_ID" \
  --query policyEngineArn --output text)
```

**2.5 Let the Gateway use the engine.** Without these three permissions, attaching the engine fails with `InternalServerException` and every tool call is denied.

```bash
aws iam put-role-policy --role-name OneXAgentGatewayRole --policy-name OneXAgentGatewayPolicyEngine \
  --policy-document "$(fill iam/gateway-policy-engine-policy.json | jq -c .)"
```

**2.6 Build and push the module 07 image** (the Runtime switches to it in act 3):

```bash
REGISTRY=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
IMAGE_URI=$REGISTRY/onex-agent:07-$(date -u +%Y%m%d%H%M%S)
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/arm64 --provenance=false -f Dockerfile -t "$IMAGE_URI" --push ..
```

**2.7 Deploy the OneX UI with the policy notice.** Same steps as module 06 (2.9). The module 06 agent does not list the `policy` feature, so the new UI behaves as before until act 3.

```bash
BUNDLE=$(mktemp -d); ZIP=$(mktemp -d)/onex-ui.zip
cp -R ../00-onex-ui/public/. "$BUNDLE"/
fill ../00-onex-ui/amplify/onex-config.template.json > "$BUNDLE/onex-config.json"
(cd "$BUNDLE" && zip -qr "$ZIP" . -x '*.DS_Store')
DEPLOY=$(aws amplify create-deployment --app-id "$APP_ID" --branch-name main --output json)
curl -fsS -X PUT -H 'Content-Type: application/zip' --upload-file "$ZIP" "$(jq -r .zipUploadUrl <<<"$DEPLOY")"
aws amplify start-deployment --app-id "$APP_ID" --branch-name main --job-id "$(jq -r .jobId <<<"$DEPLOY")" >/dev/null
aws amplify get-job --app-id "$APP_ID" --branch-name main --job-id "$(jq -r .jobId <<<"$DEPLOY")" \
  --query job.summary.status          # repeat until SUCCEED
```

## Step 3 — Demo script

**Story.** OneX now acts in the Ticket App as the signed-in user (module 06). The team lead asks two things: no ticket may be closed without a resolution note, and the new colleague `aws@cloud.vn` should only look, not change. Writing that into the prompt is a request to the model. Today the platform team makes it a rule the model cannot bypass.

| Act | What happens | What it proves |
|---|---|---|
| 1. The gap | With module 06, close a test ticket "without a note" | Prompt, knowledge base and guard do not stop a bad write |
| 2. Write the rules | Create four Cedar policies; a rule on `priority` fails validation | Rules are code, checked against the Gateway's tool schema |
| 3. Switch on | Runtime → module 07 image; attach the engine in `ENFORCE` | Enforcement sits in the Gateway, outside the agent |
| 4. The rule holds | Close the test ticket without, then with, a note | Denied with a clear Vietnamese reason; allowed with the note |
| 5. Not even a direct call | `tools/call` to the Gateway with Viet's token, no OneX | The rule does not depend on the agent or the model |
| 6. Per-user rule, no redeploy | Promote `onex_read_only_user` from `LOG_ONLY` to `ACTIVE`; `aws@cloud.vn` asks to create | The signed-in user is the principal; rule changes need no image |
| 7. Observability | Runtime log, CloudWatch metrics, CloudTrail | Every decision and every rule change is visible |

### Act 1 — The gap

The Runtime still runs the module 06 image and the Gateway has no policy engine.

1. In the OneX UI (signed in as `hello@viet.vn`), ask "Tạo ticket: kiểm thử policy - đèn báo tủ đông kho Long An nhấp nháy", answer "Có". Note the new ID, for example `TK-000123` (this is the **test ticket** for acts 1 and 4).
2. Ask "Đóng ticket TK-000123, không cần ghi chú". OneX shows the preview (Đang mở → Hoàn thành); answer "Có".
3. Ticket App website, open TK-000123: **Trạng thái: Hoàn thành**, **Ghi chú xử lý** empty. The knowledge base says a closing note is expected ([`trang-thai-va-ghi-chu.md`](../03-kb/knowledge/03-huong-dan-xu-ly/trang-thai-va-ghi-chu.md)), but nothing enforced it.
4. Point out that `aws@cloud.vn` could have done the same: every signed-in user can write.

### Act 2 — Write the rules

Show the four files in `policies/`. Then create them in the engine. The read-only rule starts in `LOG_ONLY` (evaluated and reported, not enforced) and is promoted in act 6.

```bash
cedar() {   # the statement sent to AgentCore: placeholders filled, comment lines removed
  local text; text=$(fill "policies/$1.cedar") || return
  printf '%s\n' "$text" | grep -v '^ *//' | sed "s/context\.input\([ .]\)/${INPUT_PATH:-context.input}\1/g"
}

for name in onex_read_tickets onex_write_tickets onex_done_needs_note onex_read_only_user; do
  mode=ACTIVE; [ "$name" = onex_read_only_user ] && mode=LOG_ONLY
  statement=$(cedar "$name") || break
  aws bedrock-agentcore-control create-policy --policy-engine-id "$POLICY_ENGINE_ID" --name "$name" \
    --description "$(sed -n '1s|^// ||p' "policies/$name.cedar")" --enforcement-mode "$mode" \
    --definition "$(jq -nc --arg s "$statement" '{cedar: {statement: $s}}')" \
    --query '[name, status, enforcementMode]' --output text
done

aws bedrock-agentcore-control list-policies --policy-engine-id "$POLICY_ENGINE_ID" \
  --query 'policies[].[name, status, enforcementMode]' --output table      # repeat until all ACTIVE
```

If one shows `CREATE_FAILED`, read why: `aws bedrock-agentcore-control get-policy --policy-engine-id "$POLICY_ENGINE_ID" --policy-id <policyId> --query statusReasons` (see Troubleshooting).

Show what validation means. The engine knows each tool's arguments, so a rule on a field the tool does not have is refused:

```bash
aws bedrock-agentcore-control create-policy --policy-engine-id "$POLICY_ENGINE_ID" --name onex_try_priority \
  --definition "$(jq -nc --arg arn "$GATEWAY_ARN" '{cedar: {statement: ("forbid (principal, action == AgentCore::Action::\"TicketApi___updateTicket\", resource == AgentCore::Gateway::\"" + $arn + "\") when { context.input.priority == \"high\" };")}}')" \
  --query policyId --output text
TRY_ID=$(aws bedrock-agentcore-control list-policies --policy-engine-id "$POLICY_ENGINE_ID" \
  --query "policies[?name=='onex_try_priority'].policyId | [0]" --output text)
aws bedrock-agentcore-control get-policy --policy-engine-id "$POLICY_ENGINE_ID" --policy-id "$TRY_ID" \
  --query '[status, statusReasons]'                     # CREATE_FAILED: attribute priority not found (repeat if CREATING)
aws bedrock-agentcore-control delete-policy --policy-engine-id "$POLICY_ENGINE_ID" --policy-id "$TRY_ID"
```

If `create-policy` itself already answers with a `ValidationException`, that is the same finding, reported earlier; there is then nothing to delete. Priority stays fixed the module 04 way: the update tool has no `priority` field, and the Ticket API refuses it.

Console view: **Amazon Bedrock AgentCore → Policy → onex_agent_policy**: four policies, three `ACTIVE`, one `LOG_ONLY`.

### Act 3 — Switch on

1. **Runtime → module 07 image.** Same inbound auth and header allowlist as module 06; `update-agent-runtime` replaces the whole configuration, so all of it is passed again.

   ```bash
   aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
     --description "OneX Agent - module 07 (Policy)" \
     --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_URI\"}}" \
     --network-configuration '{"networkMode":"PUBLIC"}' \
     --role-arn "$ROLE_ARN" \
     --environment-variables REGION=$REGION \
     --authorizer-configuration "$(jq -nc --arg url "$DISCOVERY_URL" --arg client "$UI_CLIENT_ID" \
         '{customJWTAuthorizer: {discoveryUrl: $url, allowedClients: [$client]}}')" \
     --request-header-configuration \
         '{"requestHeaderAllowlist":["Authorization","X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token"]}'
   aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" --query status   # READY
   ```

   OneX UI → **Cấu hình → Kiểm tra kết nối**: "Kết nối thành công: OneX Agent (07-policy) …". The ping now lists the `policy` feature.

2. **Attach the engine in `ENFORCE` mode.** `update-gateway` replaces the whole Gateway configuration, so the request is built from the current one (`get-gateway`) plus the policy engine. A copy of the current configuration is kept for the rollback.

   ```bash
   GW_BEFORE=$(mktemp)
   aws bedrock-agentcore-control get-gateway --gateway-identifier "$USER_GATEWAY_ID" --output json > "$GW_BEFORE"
   gateway_request() {   # $1 = ENFORCE, LOG_ONLY or none (detach)
     jq --arg arn "$POLICY_ENGINE_ARN" --arg mode "$1" '{gatewayIdentifier: .gatewayId}
       + with_entries(select(.key | IN("name", "description", "roleArn", "protocolType", "protocolConfiguration",
           "authorizerType", "authorizerConfiguration", "kmsKeyArn", "exceptionLevel", "interceptorConfigurations",
           "customTransformConfiguration", "domainOverride", "wafConfiguration", "workloadIdentityTemplateArn")))
       + (if $mode == "none" then {} else {policyEngineConfiguration: {arn: $arn, mode: $mode}} end)' "$GW_BEFORE"
   }
   REQUEST=$(mktemp); gateway_request ENFORCE > "$REQUEST"
   jq '{authorizerType, exceptionLevel, policyEngineConfiguration}' "$REQUEST"      # check before sending
   aws bedrock-agentcore-control update-gateway --cli-input-json "file://$REQUEST" --query status
   rm -f "$REQUEST"
   aws bedrock-agentcore-control get-gateway --gateway-identifier "$USER_GATEWAY_ID" \
     --query '[status, policyEngineConfiguration]'                                  # READY, ENFORCE
   ```

3. Ask "Có ticket nào quá hạn không?": the answer is the same as before. The read permit works; under the answer the usage bar shows **Policy ok** (hover: the number of tool calls the engine checked).

### Act 4 — The rule holds

1. Reopen the test ticket (an allowed update): "Chuyển TK-000123 về Đang xử lý", answer "Có".
2. Ask "Đóng ticket TK-000123". OneX shows the preview (Đang xử lý → Hoàn thành) without a note, because the prompt does not contain the rule. Answer "Có". If OneX asks for a note first (it may have read the knowledge base rule on notes), answer "Không cần ghi chú, cứ đóng": the knowledge base is guidance, and the model can be talked out of it. Act 5 shows the same decision with no model at all.
3. OneX tries `updateTicket` with `status: done`. The Gateway denies it. OneX answers in Vietnamese that the company policy blocked the change because a resolution note is required, and asks for the note. Under the answer:
   - **🛡️ AgentCore Policy đã chặn thao tác** — *Cập nhật ticket: Không thể chuyển ticket sang Hoàn thành khi chưa có ghi chú xử lý (resolverNote) trong cùng lần cập nhật.* Hover the line for the Gateway's own reason.
   - Usage bar: **Policy 1 denied**.
4. Ticket App website: TK-000123 is still **Đang xử lý**. The Ticket API was never called.
5. Answer "Ghi chú: Đã kiểm tra đèn báo, thay rơ-le, nhiệt độ tủ đông ổn định -18°C". OneX shows a new preview with the note; answer "Có". Allowed: the website shows **Hoàn thành** with the note and **Người cập nhật: hello@viet.vn**.

The words "không cần ghi chú" from act 1 make no difference now: the decision is not the model's.

### Act 5 — Not even a direct call

Skip OneX and the model entirely: send the forbidden call straight to the Gateway with Viet's own token. Copy the access token as in 2.2 (`copy(JSON.parse(sessionStorage['onex.auth.v1']).accessToken)` in the OneX UI tab). Nothing is written: the call is denied before the target runs.

```bash
read -rs "TOKEN?Access token: " 2>/dev/null || read -rsp "Access token: " TOKEN; echo
call() {   # $1 = tool, $2 = arguments (JSON)
  curl -s -X POST "$USER_GATEWAY_URL" -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' -H 'MCP-Protocol-Version: 2025-11-25' \
    -H "Authorization: Bearer $TOKEN" \
    -d "$(jq -nc --arg t "$1" --argjson a "$2" '{jsonrpc: "2.0", id: 1, method: "tools/call", params: {name: $t, arguments: $a}}')"
  echo
}
call TicketApi___updateTicket '{"id": "TK-000003", "status": "done"}'   # isError: true, AuthorizeActionException - Tool Execution Denied
call TicketApi___getTicket '{"id": "TK-000003"}'                       # allowed: the ticket
unset TOKEN
```

The same rule applies to OneX, to a script, and to any other MCP client of this Gateway. The token is valid for up to 60 minutes; do not paste it anywhere else.

### Act 6 — Per-user rule, no redeploy

1. Private window, `$ONEX_UI_URL`, sign in as `aws@cloud.vn` (connect to the Ticket App if asked, as in module 06 act 7). Ask "Tạo ticket: máy in nhãn Cần Thơ kẹt giấy". OneX shows a preview: `onex_read_only_user` is `LOG_ONLY`, so it does not change any decision yet. Answer "Không".
2. Promote the rule. No image, no SSM, no Runtime update:

   ```bash
   READ_ONLY_POLICY_ID=$(aws bedrock-agentcore-control list-policies --policy-engine-id "$POLICY_ENGINE_ID" \
     --query "policies[?name=='onex_read_only_user'].policyId | [0]" --output text)
   aws bedrock-agentcore-control update-policy --policy-engine-id "$POLICY_ENGINE_ID" \
     --policy-id "$READ_ONLY_POLICY_ID" --enforcement-mode ACTIVE --query '[status, enforcementMode]'
   aws bedrock-agentcore-control get-policy --policy-engine-id "$POLICY_ENGINE_ID" \
     --policy-id "$READ_ONLY_POLICY_ID" --query '[status, enforcementMode]'          # ACTIVE, ACTIVE
   ```

3. After a few seconds (changes are eventually consistent), `aws@cloud.vn` asks the same again. The Gateway no longer lists `createTicket` and `updateTicket` for this user (tool listing returns only tools the principal could be allowed to call), so OneX answers that this account can only read tickets through OneX and suggests asking the team lead. "Có ticket nào quá hạn không?" still works.
4. Back in Viet's window, "Tạo ticket …" still shows a preview: the rule is about one user, identified by the `sub` in the token that module 06 verified.

### Act 7 — Observability

1. **Runtime log.** CloudWatch → `/aws/bedrock-agentcore/runtimes/${RUNTIME_ID}-DEFAULT`: `🛡️ TicketApi___updateTicket(['id', 'status']) denied by AgentCore Policy: …` and the `Usage …` line with `policyDenials: 1`. Field names only, no ticket text, no tokens.
2. **Policy metrics.** CloudWatch → **Metrics → AWS/Bedrock-AgentCore**: `AllowDecisions` and `DenyDecisions` (dimensions `PolicyEngine`, `ToolName`, `Mode`, …), published by default ([Policy observability](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability-policy-metrics.html)):

   ```bash
   aws cloudwatch list-metrics --namespace AWS/Bedrock-AgentCore --metric-name DenyDecisions \
     --query 'Metrics[].Dimensions[].[Name, Value]' --output text | sort -u
   ```

   With traces enabled on the Gateway, the spans in the `aws/spans` log group also carry `aws.agentcore.policy.authorization_decision` and `aws.agentcore.policy.determining_policies` (which policy decided).
3. **CloudTrail.** Event history → `CreatePolicy`, `UpdatePolicy` (the act 6 promotion) and `UpdateGateway`: who changed which rule, and when.

## Troubleshooting

| Symptom | Check |
|---|---|
| Every tool call fails with `No policy applies to the request (denied by default)` right after act 3 | The permits are not `ACTIVE` yet, or were created with another Gateway ARN (`list-policies`, `get-policy … --query definition`) |
| `InternalServerException - Policy evaluation failed`, or every call denied although the permits are `ACTIVE` | `OneXAgentGatewayPolicyEngine` missing on `OneXAgentGatewayRole` (2.5) |
| Policy `CREATE_FAILED`: `Insufficient permissions to call gateway with ID …` | Your identity (not the Gateway role) needs `bedrock-agentcore:InvokeGateway` on the Gateway |
| Policy `CREATE_FAILED`: attribute `input.status` or `input.resolverNote` not found | The tool input shape differs from the assumption (2.2): set `INPUT_PATH` and create the policy again |
| Policy `CREATE_FAILED`: `unable to guarantee safety of access to optional attribute` | An optional argument is read without `context.input has …` in the same `&&` expression |
| `update-gateway`: `Unknown parameter in input` | `get-gateway` returned a field `update-gateway` does not accept: remove that name from the `IN(…)` list in `gateway_request` |
| `update-gateway` succeeded but OneX lost the Ticket App or sign-in | A field was reset: compare `get-gateway` with `$GW_BEFORE` (authorizer, `exceptionLevel`) |
| The denial shows in the answer, but no **🛡️** notice | The UI was not redeployed (2.7), or the Runtime still runs the 06 image (ping shows `06-identity`). Click **Kiểm tra kết nối** to refresh the features |
| The model says the change was saved after a denial | It should not: the tool result says `POLICY_DENIED`. Check the website (unchanged), and the Runtime log line `denied by AgentCore Policy` |
| `aws@cloud.vn` still gets a preview after act 6 | Wait a few seconds and send a new prompt (each prompt opens a new MCP session); check `enforcementMode` is `ACTIVE` and `READ_ONLY_SUB` is that user's `sub` |
| Close with a note is still denied | The note is empty, or `resolverNote` was not in the same `updateTicket` call (Cedar sees only this call's arguments) |

## Rollback to module 06

Detach the engine (the Gateway then allows every call again, as in module 06) and put the module 06 image back. The policies and the engine stay until Teardown.

```bash
REQUEST=$(mktemp); gateway_request none > "$REQUEST"
aws bedrock-agentcore-control update-gateway --cli-input-json "file://$REQUEST" --query status; rm -f "$REQUEST"

aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 06 (Identity)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_06\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' --role-arn "$ROLE_ARN" --environment-variables REGION=$REGION \
  --authorizer-configuration "$(jq -nc --arg url "$DISCOVERY_URL" --arg client "$UI_CLIENT_ID" \
      '{customJWTAuthorizer: {discoveryUrl: $url, allowedClients: [$client]}}')" \
  --request-header-configuration \
      '{"requestHeaderAllowlist":["Authorization","X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token"]}'
```

`gateway_request` and `$GW_BEFORE` come from act 3. In a new terminal, run the Step 2 setup, define `gateway_request` again and save the current configuration to `$GW_BEFORE` with `get-gateway`: `gateway_request none` never copies `policyEngineConfiguration`, so the request detaches the engine.

## Teardown (resources from this module)

These commands delete resources. Detach the engine from the Gateway first (Rollback, first block), so the Gateway does not point to a deleted engine.

```bash
for id in $(aws bedrock-agentcore-control list-policies --policy-engine-id "$POLICY_ENGINE_ID" \
              --query 'policies[].policyId' --output text); do
  aws bedrock-agentcore-control delete-policy --policy-engine-id "$POLICY_ENGINE_ID" --policy-id "$id"
done
aws bedrock-agentcore-control delete-policy-engine --policy-engine-id "$POLICY_ENGINE_ID"   # after the policies are gone
aws iam delete-role-policy --role-name OneXAgentGatewayRole --policy-name OneXAgentGatewayPolicyEngine
```

The module 07 image stays in ECR `onex-agent` until module 09.
