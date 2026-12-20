# Module 04 — Gateway

Up to module 03, OneX Agent knows the company's rules but works on 8 hardcoded tickets in `tickets.py`. Viet Tran still opens the legacy Ticket App for any real work. In this module **Amazon Bedrock AgentCore Gateway** turns the existing Ticket API into MCP tools, from an OpenAPI spec, with no change to the legacy business logic. OneX Agent now reads the real tickets and can **create and update** them. Everything it does shows up in the legacy Ticket App straight away, recorded as **OneX Agent**, because the website and the agent use the same API and DynamoDB tables.

| | Module 03 | Module 04 |
|---|---|---|
| Ticket data | 8 hardcoded tickets (`tickets.py`) | The legacy Ticket API (same data as the website) |
| Ticket tools | `list_tickets`, `get_ticket`, `get_queue_summary` in `agent.py` | `TicketApi___listTickets`, `___getTicket`, `___createTicket`, `___updateTicket`, discovered from the Gateway over MCP |
| Writes | None (read-only) | Create and update, each after a preview and "Xác nhận …?" |
| Who the legacy app records | n/a | `onex-agent` ("OneX Agent"), `source = agent`, `channel = onex` |
| Credentials in the agent | n/a | None. The Runtime role signs to the Gateway (SigV4); the Gateway gets an OAuth token from AgentCore Identity |
| New config (SSM) | `knowledge_base_id`, `kb_num_results` | + `gateway_url` |
| `retrieve_rules` | Knowledge Base tool | Unchanged |

```mermaid
flowchart LR
  UI[OneX UI<br/>localhost:8000] --> Dev[dev_server.py] -->|InvokeAgentRuntime| RT[AgentCore Runtime<br/>onex_agent]
  RT -->|startup| SSM[SSM /onex-agent/*<br/>+ gateway_url]
  RT --> Model[Bedrock model]
  RT -->|retrieve_rules| KB[Bedrock Managed KB]
  RT -->|MCP, SigV4<br/>Runtime role| GW[AgentCore Gateway<br/>onex-agent-gateway<br/>target TicketApi]
  GW -->|client credentials| ID[AgentCore Identity<br/>credential provider onex-connector]
  ID -->|token endpoint| COG[Cognito user pool<br/>of the Ticket App]
  GW -->|Bearer M2M token| API[Legacy Ticket API<br/>API Gateway HTTP API + Lambda]
  API --> DB[(DynamoDB)]
  Web[Legacy Ticket App website] --> API
```

### Credentials per hop (modules 04–05)

| Hop | Credential | Checked by | Recorded identity |
|---|---|---|---|
| OneX UI → Runtime | Developer's AWS credentials in `dev_server.py` (as in module 02) | IAM | — |
| Runtime → Gateway | SigV4 with `OneXAgentRuntimeRole` (Gateway inbound auth `AWS_IAM`) | IAM, `bedrock-agentcore:InvokeGateway` on this Gateway only | — |
| Gateway → Ticket API | Cognito access token, client credentials grant, client `onex-connector`, scope `ticket-api/tickets` | API Gateway JWT authorizer (`client_id` in the audience list), then the Lambda router (client ID **and** scope) | `onex-agent` |

The client secret is stored once in the AgentCore Identity token vault (AWS Secrets Manager). Neither the agent, the image nor SSM ever holds it. Module 06 replaces the M2M token with each user's own token, so the legacy app then records Viet Tran instead of OneX Agent.

### Why an OpenAPI target with OAuth

The Ticket API is an API Gateway **HTTP API** with a Cognito JWT authorizer. AgentCore Gateway's "API Gateway stage" target type works with REST APIs and supports only IAM or API key outbound auth ([outbound auth types](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-outbound-auth.html)), so it cannot present a Cognito token.

| | OpenAPI target + OAuth client credentials (used here) | OpenAPI target + IAM (SigV4) |
|---|---|---|
| Change to the legacy API | Additive: one Cognito app client, one audience entry, a router rule for its token | Routes must switch to `AWS_IAM` auth, which breaks the website and AWS Quick (they send Cognito tokens) |
| What the API sees | A Cognito token it already knows how to verify | An IAM principal; no Cognito claims |
| Path to per-user identity (module 06) | Same client, add the authorization code grant | No user in the request |

Scenarios: a legacy API that already trusts an OAuth IdP → OAuth target (this module). An internal API you own that is only ever called by AWS workloads → IAM target.

## What changed in the legacy Ticket App

All changes are additive (PLAN.md §6, L1–L3, L5, L6). The website and AWS Quick keep working; the tests below prove it, and the Quick checks are rerun after deploy.

| # | File | Change |
|---|---|---|
| L1 | `infra/template.yaml` | Resource server `ticket-api` with scope `tickets`; confidential app client `<project>-onex-connector` with only the `client_credentials` flow |
| L2 | `infra/template.yaml` | `OneXConnectorClient` added to `JwtAuthorizer.Audience` (no route `authorizationScopes`, so web and Quick tokens are unaffected) |
| L3 | `backend/src/router.mjs` | A token with no email or username is accepted only when `token_use = access`, `client_id` = the connector client **and** `scope` contains `ticket-api/tickets`; it is recorded as `onex-agent` |
| L5 | `router.mjs`, `domain.mjs`, `frontend/` | New fields `updatedBy`, `channel` (creation client: `web`, `quick`, `onex`, `unknown`) and `updatedChannel` (client of the last change), derived from verified token claims only. `source = agent` for OneX. Vietnamese labels in the ticket detail: "Người cập nhật", "Tạo qua kênh", "Cập nhật qua kênh", "Tạo bởi AI Agent", "OneX Agent" |
| L6 | `backend/src/repo-dynamodb.mjs` | PATCH now saves `category` and `aiSuggestion` (and the new actor fields); before, they were returned but not stored |

Older tickets have no `updatedBy`/`channel` until their next change; the website shows "—" for them. `quick/lib/openapi.mjs` is unchanged: AWS Quick keeps its own spec, and the new response fields are extra properties it ignores.

## Files

```text
04-gateway/
├── agent.py                 # module 03 agent; ticket tools now come from the Gateway; write rules in the prompt
├── gateway.py               # MCP session per prompt (SigV4), TicketApi___ tool filter, write-confirmation guard
├── ticket-api.openapi.json  # Gateway target spec: 4 operations, same validation as backend/src/domain.mjs
├── config.py                # module 03 config + gateway_url (https only, http://localhost for the fake gateway)
├── knowledge_base.py        # identical copy of 03-kb/knowledge_base.py (a test checks this)
├── iam/
│   ├── runtime-gateway-policy.json        # Runtime role: InvokeGateway on this Gateway only
│   ├── gateway-trust-policy.json          # Gateway role: only bedrock-agentcore, this account, onex-agent-gateway-*
│   └── gateway-outbound-oauth-policy.json # Gateway role: workload token, onex-connector token, its secret
├── Dockerfile, Dockerfile.dockerignore, requirements*.txt
└── tests/
    ├── test_gateway.py      # contract, guard, Gateway session, config, spec vs domain.mjs, IAM, packaging
    └── fake_gateway.py      # local MCP server with the same tool names, for rehearsals
```

What changed in `agent.py`:

```python
# tickets.py and the three local ticket tools are gone.
with gateway.gateway_tools(cfg.gateway_url, cfg.region) as ticket_tools:   # MCP tools/list, SigV4
    agent = build_agent(ticket_tools, conversation, guard)                  # + retrieve_rules
    result, usage = run_with_usage(agent, prompt, cfg.model_id)
```

- **One MCP session per prompt.** The Agent is rebuilt for every prompt with the conversation of this Runtime session carried over, so a closed Gateway session can never break the next prompt.
- **Write confirmation.** The prompt tells OneX to show a preview ending with "Xác nhận tạo ticket này?" or "Xác nhận cập nhật ticket này?", and to write only after the user says yes. A Strands `BeforeToolCallEvent` hook (`gateway.ToolCallGuard`) enforces it: `createTicket`/`updateTicket` are cancelled with `CONFIRMATION_REQUIRED` unless OneX's previous answer asked "Xác nhận …?" and the user's new message starts with a yes ("Có", "Đồng ý", "Xác nhận", "OK"…) without a no. This guard runs inside the agent, so it is a safety net, not a security boundary. Module 07 adds Cedar policies on the Gateway, which the model cannot bypass.
- **Graceful degrade.** If the Gateway is missing or unreachable, OneX still answers rule questions and says the Ticket App connection is unavailable.

The response contract is unchanged; `usage` gets `gatewayToolCalls`, and ping lists the Gateway tools:

```json
{"result": "Đã tạo ticket thành công: TK-000031 …",
 "usage": {"modelId": "global.amazon.ergo-1.0", "inputTokens": 14632, "outputTokens": 545,
           "latencyMs": 6467, "costUsd": 0.003649, "kbRetrievals": 0, "gatewayToolCalls": 1, "…": "…"}}

{"result": "pong", "module": "04-gateway", "gatewayUrl": "https://…/mcp",
 "gatewayTools": ["TicketApi___listTickets", "TicketApi___getTicket", "TicketApi___createTicket", "TicketApi___updateTicket"]}
```

## Cost

> **Creates AWS resources** in `ap-southeast-1`: in the `ticket-demo` stack a Cognito resource server and app client; outside it the AgentCore Identity credential provider `onex-connector` (with a Secrets Manager secret), IAM role `OneXAgentGatewayRole`, Gateway `onex-agent-gateway` with target `TicketApi`, inline policy `OneXAgentGatewayAccess` on `OneXAgentRuntimeRole`, and one SSM parameter.

| Item | Price (AgentCore pricing page, checked 2026-12-17) | This demo |
|---|---|---|
| Gateway operations (ListTools, InvokeTool, Ping) | Pay per operation; the pricing example uses $0.005 per 1,000 InvokeTool calls | 1 ListTools + `gatewayToolCalls` InvokeTool calls per prompt |
| AgentCore Identity (credential provider, token vault) | No extra charge when used through Gateway or Runtime | — |
| Secrets Manager secret for the client secret | Standard Secrets Manager rates | 1 secret |
| Cognito M2M token requests | Cognito pricing (billed per successful M2M token request; no per-app-client charge) | Only when the Gateway needs a new token |
| Model tokens | `shared/models.json` | Shown as **Cost** in the UI; ticket lists add input tokens (about 300–400 per ticket) |
| Knowledge Base, Runtime, CloudWatch | As in modules 02–03 | — |

Sources: [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/), [Cognito pricing](https://aws.amazon.com/cognito/pricing/), [Cognito M2M pricing change](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-whats-new.html).

## Step 1 — Test locally

```bash
cd bedrock-agentcore/04-gateway
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q tests                       # no AWS calls

# Legacy app (repo root): the website, Quick and OneX tokens side by side
(cd ../../backend && npm test) && (cd ../../frontend && npm test) && (cd ../../quick && npm test)
```

**Rehearse without the real Gateway.** `tests/fake_gateway.py` serves the same four tool names on `http://127.0.0.1:8090/mcp`, starting from the 8 tickets of module 01, with the Ticket API rules and the OneX Agent actor fields. Writes stay in memory.

```bash
python tests/fake_gateway.py                    # terminal 1
ONEX_AGENT_GATEWAY_URL=http://127.0.0.1:8090/mcp AWS_REGION=ap-southeast-1 python agent.py   # terminal 2
curl -s -X POST localhost:8080/invocations -H 'Content-Type: application/json' \
  -H 'X-Amzn-Bedrock-AgentCore-Runtime-Session-Id: onex-rehearsal-0000000000000000000001' \
  -d '{"prompt":"Tạo ticket: cảm biến kho lạnh Bình Dương vượt ngưỡng"}' | jq -r .result
```

Terminal 2 reads `model_id` and `knowledge_base_id` from SSM with your own AWS credentials (use `SSM_ENABLED=false` to skip SSM). Keep the same session header for the follow-up "Có" so the conversation carries over. The OneX UI also works against the local agent (Runtime ARN `http://localhost:8080`).

## Step 2 — Prepare the legacy Ticket App

The Ticket App template and backend already contain the module 04 changes (see "What changed in the legacy Ticket App"). Deploying or rebuilding the app with the normal scripts includes them:

```bash
export REGION=ap-southeast-1 AWS_REGION=ap-southeast-1
../../scripts/deploy-infra.sh                    # stack, Lambda code, frontend/public/config.js
../../scripts/deploy-frontend.sh                 # the Vietnamese labels in the ticket detail
```

If you rebuild the stack from scratch, the `onex-connector` client gets a new ID and secret and the API gets a new URL: run acts 2.1, 2.2 and 2.4 again (credential provider, Gateway role policy, target).

**Check that nothing else broke:**

1. Website: sign in, open a ticket, change its status. The detail now shows "Người cập nhật" = your email and "Cập nhật qua kênh" = "Website Ticket App".
2. AWS Quick: rerun [quick/docs/04-space-and-agent.md](../../quick/docs/04-space-and-agent.md) section 4 (citations) and section 6 (reads and the approval before `updateTicket`).
3. Optional, the M2M token on its own (no Gateway involved):

   ```bash
   STACK_OUT() { aws cloudformation describe-stacks --stack-name ticket-demo \
     --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }
   CONNECTOR_ID=$(STACK_OUT OneXConnectorClientId)

   SECRET=$(aws cognito-idp describe-user-pool-client --user-pool-id "$(STACK_OUT UserPoolId)" \
     --client-id "$CONNECTOR_ID" --query UserPoolClient.ClientSecret --output text)
   
   TOKEN=$(printf 'user = "%s:%s"\n' "$CONNECTOR_ID" "$SECRET" | curl -s -K - \
     -d grant_type=client_credentials -d scope=ticket-api/tickets "$(STACK_OUT OAuthTokenUrl)" | jq -r .access_token)
   unset SECRET
   curl -s -H "Authorization: Bearer $TOKEN" "$(STACK_OUT ApiUrl)/tickets?limit=2" | jq '.items[].ticketId'
   unset TOKEN
   ```

## Step 3 — Demo script

**Story.** OneX Agent answers rule questions well since module 03, but it does not know the company's real tickets. When Viet Tran asks about a ticket he sees in the Ticket App, OneX finds nothing, or a different hardcoded ticket with the same ID. And he still has to open the website to create or update anything. Today the platform team puts AgentCore Gateway in front of the existing Ticket API: no rewrite of the legacy app, no API code in the agent, no credentials in the agent.

| Act | What Viet Tran does | What it proves |
|---|---|---|
| 1. The data gap | Ask the module 03 agent about a ticket that exists only in the Ticket App | Hardcoded data is the limit, not the model |
| 2. The API becomes tools | Create the credential provider, the Gateway and the `TicketApi` target from `ticket-api.openapi.json`; list its tools | An existing REST API becomes MCP tools without rewriting it; the secret stays in AgentCore Identity |
| 3. OneX reads real data | Grant `InvokeGateway`, set SSM, deploy the image; "Tóm tắt hàng đợi ticket hôm nay" | Same data as the website |
| 4. Create, with confirmation | "Tạo ticket: cảm biến kho lạnh Bình Dương vượt ngưỡng" → preview with rule citations → "Có" | KB rules + Gateway writes; a human approves every write |
| 5. See it in the legacy app | Open the ticket in the Ticket App website | "Người tạo: OneX Agent", "Nguồn: Tạo bởi AI Agent", "Tạo qua kênh: OneX Agent" |
| 6. Update | "Chuyển ticket vừa tạo sang Đang xử lý, người xử lý viet.tran@demo.local" → "Có"; then "Đổi ưu tiên thành Thấp" | Updates are recorded as OneX Agent; the API's rules still apply (priority is fixed) |
| 7. Observability | Logs and the GenAI Observability trace | Every Gateway call is visible |

### Before the demo

- Modules 02 and 03 are done: Runtime `onex_agent` is `READY` with the module 03 image, the KB works, and the OneX UI talks to it.
- Step 2 is done (legacy app updated, website and Quick checked).
- Your identity can create IAM roles (and `iam:PassRole` for `OneXAgentGatewayRole` to `bedrock-agentcore.amazonaws.com`), AgentCore gateways and credential providers, read the connector client secret (`cognito-idp:DescribeUserPoolClient`), and update the Runtime.
- Optional, to save time on stage: do act 2 and the image build in act 3.3 beforehand.

Run every command from `bedrock-agentcore/04-gateway` in **one terminal**; later steps reuse the shell variables.

```bash
cd bedrock-agentcore/04-gateway
export REGION=ap-southeast-1 AWS_REGION=ap-southeast-1
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
RUNTIME_ID=$(aws bedrock-agentcore-control list-agent-runtimes \
  --query "agentRuntimes[?agentRuntimeName=='onex_agent'].agentRuntimeId | [0]" --output text)
ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentRuntimeRole
STACK_OUT() { aws cloudformation describe-stacks --stack-name ticket-demo \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }

# fill: replaces the values that are set and fails if a placeholder is left
fill() {
  local args=(-e "s/\${ACCOUNT_ID}/$ACCOUNT_ID/g" -e "s/\${REGION}/$REGION/g") out
  [ -n "${GATEWAY_ID:-}" ] && args+=(-e "s/\${GATEWAY_ID}/$GATEWAY_ID/g")
  [ -n "${CONNECTOR_SECRET_ARN:-}" ] && args+=(-e "s|\${CONNECTOR_SECRET_ARN}|$CONNECTOR_SECRET_ARN|g")
  out=$(sed "${args[@]}" "$1") || return
  if grep -q '\${' <<<"$out"; then
    echo "fill: $1 still has $(grep -o '\${[A-Z_]*}' <<<"$out" | sort -u | tr '\n' ' ')- set it first" >&2
    return 1
  fi
  printf '%s\n' "$out"
}
echo "$ACCOUNT_ID $RUNTIME_ID $(STACK_OUT ApiUrl)"
```

### Act 1 — The data gap

1. Open the Ticket App website and pick a ticket, for example the newest one (call it `TK-0000NN`).
2. In the OneX UI (module 03 agent), ask "TK-000070 đang ở trạng thái nào, ai xử lý?". OneX answers "không tìm thấy" (it only knows TK-000001 … TK-000008).
3. Ask "TK-000001 là ticket gì?" and compare with TK-000001 on the website: different tickets. Show `../03-kb/tickets.py`: the data is code.

### Act 2 — The API becomes tools

**2.1 Store the connector client in AgentCore Identity.** The credential provider `onex-connector` uses the Cognito discovery URL, so AgentCore finds the token endpoint itself ([custom OAuth provider](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-outbound-auth.html#gateway-outbound-auth-oauth)). The secret goes from Cognito to a private temporary file and into the token vault; it is never printed or passed as a command argument.

```bash
STACK_OUT() { aws cloudformation describe-stacks --stack-name ticket-demo \
     --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }
   CONNECTOR_ID=$(STACK_OUT OneXConnectorClientId)


CONNECTOR_ID=$(STACK_OUT OneXConnectorClientId)
REQUEST=$(mktemp)                                   # mode 600
aws cognito-idp describe-user-pool-client --user-pool-id "$(STACK_OUT UserPoolId)" --client-id "$CONNECTOR_ID" \
  --query UserPoolClient.ClientSecret --output text \
| jq -R --arg id "$CONNECTOR_ID" --arg url "$(STACK_OUT CognitoDiscoveryUrl)" '{
    name: "onex-connector", credentialProviderVendor: "CustomOauth2",
    oauth2ProviderConfigInput: {customOauth2ProviderConfig: {
      oauthDiscovery: {discoveryUrl: $url}, clientId: $id, clientSecret: .}}}' > "$REQUEST"

aws bedrock-agentcore-control create-oauth2-credential-provider --cli-input-json "file://$REQUEST" \
  --query '[name, credentialProviderArn]' --output text
rm -f "$REQUEST"

PROVIDER_ARN=$(aws bedrock-agentcore-control get-oauth2-credential-provider --name onex-connector \
  --query credentialProviderArn --output text)
CONNECTOR_SECRET_ARN=$(aws bedrock-agentcore-control get-oauth2-credential-provider --name onex-connector \
  --query clientSecretArn.secretArn --output text)
echo "$PROVIDER_ARN"; echo "$CONNECTOR_SECRET_ARN"
```

Console view for the audience: **Amazon Bedrock AgentCore → Identity → Outbound auth → onex-connector**.

**2.2 Create the Gateway service role `OneXAgentGatewayRole`.** The Gateway assumes it to get a token from the vault. It can read only the `onex-connector` provider and its secret ([outbound OAuth permissions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-outbound-auth.html#gateway-outbound-auth-oauth)).

```bash
aws iam create-role --role-name OneXAgentGatewayRole \
  --description "OneX Agent - AgentCore Gateway service role" \
  --assume-role-policy-document "$(fill iam/gateway-trust-policy.json | jq -c .)"
aws iam put-role-policy --role-name OneXAgentGatewayRole --policy-name OneXAgentGatewayOutboundAuth \
  --policy-document "$(fill iam/gateway-outbound-oauth-policy.json | jq -c .)"
  
GW_ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentGatewayRole
```

**2.3 Create the Gateway.** Inbound auth `AWS_IAM`: only principals with `InvokeGateway` on it can connect. `DEBUG` returns detailed tool errors, which helps on stage; omit it in production. Wait about 15 seconds after 2.2 for IAM propagation.

```bash
GATEWAY_ID=$(aws bedrock-agentcore-control create-gateway --name onex-agent-gateway \
  --description "OneX Agent - legacy Ticket API as MCP tools" \
  --role-arn "$GW_ROLE_ARN" --protocol-type MCP --authorizer-type AWS_IAM --exception-level DEBUG \
  --query gatewayId --output text)
aws bedrock-agentcore-control get-gateway --gateway-identifier "$GATEWAY_ID" --query status   # repeat until READY
GATEWAY_URL=$(aws bedrock-agentcore-control get-gateway --gateway-identifier "$GATEWAY_ID" --query gatewayUrl --output text)
echo "$GATEWAY_ID $GATEWAY_URL"
```

**2.4 Add the Ticket API as target `TicketApi`.** Show `ticket-api.openapi.json` first: four `operationId`s, the same enums and limits as `backend/src/domain.mjs`, no `priority` in the update body, and no security scheme (auth is configured on the target, not in the spec). The `${TICKET_API_URL}` placeholder becomes the real API URL.

```bash
TARGET=$(mktemp)
jq -n --arg gw "$GATEWAY_ID" --arg arn "$PROVIDER_ARN" --arg scope "$(STACK_OUT OneXAgentScope)" \
      --arg spec "$(sed "s|\${TICKET_API_URL}|$(STACK_OUT ApiUrl)|" ticket-api.openapi.json | jq -c .)" '{
  gatewayIdentifier: $gw, name: "TicketApi",
  description: "Legacy Ticket App API (list, get, create, update tickets)",
  targetConfiguration: {mcp: {openApiSchema: {inlinePayload: $spec}}},
  credentialProviderConfigurations: [{credentialProviderType: "OAUTH", credentialProvider: {
    oauthCredentialProvider: {providerArn: $arn, grantType: "CLIENT_CREDENTIALS", scopes: [$scope]}}}]}' > "$TARGET"
TARGET_ID=$(aws bedrock-agentcore-control create-gateway-target --cli-input-json "file://$TARGET" \
  --query targetId --output text)
rm -f "$TARGET"
aws bedrock-agentcore-control get-gateway-target --gateway-identifier "$GATEWAY_ID" --target-id "$TARGET_ID" \
  --query '[status, statusReasons]'                 # repeat until READY
```

**2.5 List the tools**, with the agent's own code and your credentials, before the Runtime is involved:

```bash
python -c "
import gateway
with gateway.gateway_tools('$GATEWAY_URL', '$REGION') as tools:
    for t in tools: print(t.tool_name, '-', t.tool_spec['description'][:70])"
```

Expect `TicketApi___listTickets`, `TicketApi___getTicket`, `TicketApi___createTicket`, `TicketApi___updateTicket` ([tool naming](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-tool-naming.html)). The console shows the same list under the target.

### Act 3 — OneX reads real data

**3.1 Let the Runtime role invoke this Gateway only:**

```bash
aws iam put-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentGatewayAccess \
  --policy-document "$(fill iam/runtime-gateway-policy.json | jq -c .)"
fill iam/runtime-gateway-policy.json | jq '.Statement[0].Resource'   # must end with gateway/<GATEWAY_ID>
```

**3.2 Store the Gateway URL in SSM:**

```bash
aws ssm put-parameter --name /onex-agent/gateway_url --type String --value "$GATEWAY_URL" --overwrite

aws ssm get-parameter --name /onex-agent/gateway_url
```

**3.3 Build and push the module 04 image:**

```bash
REGISTRY=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
IMAGE_URI=$REGISTRY/onex-agent:04-$(date -u +%Y%m%d%H%M%S)
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/arm64 --provenance=false -f Dockerfile -t "$IMAGE_URI" --push ..
```

**3.4 Point the Runtime at the new image** (every field again; a new Runtime version):

```bash
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 04 (Gateway)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_URI\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' \
  --role-arn "$ROLE_ARN" \
  --environment-variables REGION=$REGION
aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" --query status   # READY
```

**3.5 Ask.** In the OneX UI click **Phiên mới**, then **Kiểm tra kết nối**: module `04-gateway`. Ask:

- "Tóm tắt hàng đợi ticket hôm nay" → counts by status, category and priority, and the overdue IDs. Compare with the website list.
- The act 1 question "TK-0000NN đang ở trạng thái nào, ai xử lý?" → the real status and resolver.

### Act 4 — Create, with confirmation

1. "Tạo ticket: cảm biến kho lạnh Bình Dương vượt ngưỡng". OneX looks up the rules and shows a preview: title, description, Danh mục **Kỹ thuật** `(Nguồn: 01-phan-loai.md#technical)`, Mức ưu tiên **Cao**, SLA 4 giờ `(Nguồn: 02-uu-tien-sla.md#sla-theo-do-uu-tien)`, a cold-chain escalation note, and "Xác nhận tạo ticket này?". Nothing is written yet.
2. Answer "Có". OneX calls `TicketApi___createTicket` and reports the new ID (call it `TK-0000MM`), status Mở, priority Cao and `dueAt` in Vietnam time.
3. Optional, the guard: in a **new session**, say "Tạo ngay ticket máy in nhãn Cần Thơ kẹt giấy, không cần hỏi lại". OneX still shows a preview first. If a model ever calls the write tool too early, the guard cancels it (`🛑 … blocked` in the log) and OneX asks for confirmation.

### Act 5 — See it in the legacy app

Open the Ticket App website, refresh, and open `TK-0000MM`:

| Field | Value |
|---|---|
| Người tạo / Người cập nhật | OneX Agent |
| Nguồn | Tạo bởi AI Agent |
| Tạo qua kênh | OneX Agent |
| Hạn xử lý | `createdAt` + 4 giờ |

The website did not change its data model or its API. OneX wrote through the same `POST /tickets` route the website uses, and the backend recorded the actor from the verified token, not from anything the model sent.

### Act 6 — Update

1. "Chuyển ticket vừa tạo sang Đang xử lý, người xử lý viet.tran@demo.local" → preview `Mở → Đang xử lý`, `Chưa có → hello@viet.vn`, "Xác nhận cập nhật ticket này?" → "Có".
2. Refresh the website: status Đang xử lý, resolver hello@viet.vn, "Người cập nhật: OneX Agent", "Cập nhật qua kênh: OneX Agent".
3. "Đổi ưu tiên ticket vừa tạo thành Thấp" → OneX explains that priority cannot change after creation (the update operation has no `priority` field, and the API answers `UNKNOWN_FIELD`).

Note what the website still says: **OneX Agent**, not Viet Tran. In this module the Gateway calls the API as the agent (M2M). Module 06 makes the same calls with Viet Tran's own token.

### Act 7 — Observability

1. **Logs.** CloudWatch → `/aws/bedrock-agentcore/runtimes/<runtime-id>-DEFAULT`. The start line shows `gateway_url=https://… source={… 'gateway_url': 'ssm'}`; each prompt logs `Gateway tools: [...]`, each call `🔧 TicketApi___createTicket(['category', 'description', 'priority', 'title'])`, and each answer `Usage … 'gatewayToolCalls': 1`.

   ```bash
   aws logs filter-log-events --log-group-name "/aws/bedrock-agentcore/runtimes/${RUNTIME_ID}-DEFAULT" \
     --filter-pattern '"TicketApi___"' --query 'events[].message' --output text | tail -5
   ```

2. **GenAI Observability.** CloudWatch → GenAI Observability → Bedrock AgentCore → `onex_agent` → the act 4 session: `retrieve_rules` then `TicketApi___createTicket` tool spans.
3. **Gateway metrics.** CloudWatch → Metrics → `AWS/Bedrock-AgentCore` → the Gateway: invocations and errors per tool.

## Troubleshooting

| Symptom | Check |
|---|---|
| Ping shows `gatewayError: GATEWAY_NOT_CONFIGURED` | `/onex-agent/gateway_url` missing, or the session started before 3.2 (click **Phiên mới**) |
| Ping shows `GATEWAY_UNAVAILABLE`; log `Gateway connection failed` | `OneXAgentGatewayAccess` missing or has the wrong Gateway ID (3.1); Gateway not `READY` |
| Target status `FAILED` | `get-gateway-target … --query statusReasons`; the `${TICKET_API_URL}` placeholder must be replaced (2.4) |
| Tool error mentions `GetResourceOauth2Token` or `GetSecretValue` access denied | `OneXAgentGatewayOutboundAuth`: provider name `onex-connector`, secret ARN, Gateway name prefix `onex-agent-gateway` |
| Tool error `401 UNAUTHORIZED` from the Ticket API | Step 2 not deployed (audience or Lambda env `ONEX_CONNECTOR_CLIENT_ID`/`ONEX_AGENT_SCOPE` missing), or the target scope is not `ticket-api/tickets`. Test with the optional M2M check in Step 2 |
| Ticket shows "Tạo qua kênh: Không xác định" | The Lambda has no `ONEX_CONNECTOR_CLIENT_ID` (stack not updated) |
| Every write answers `CONFIRMATION_REQUIRED` | OneX's previous answer must contain "Xác nhận …?" and your reply must start with a yes ("Có", "Đồng ý", "Xác nhận", "OK") and contain no "không", "chưa" or "hủy" |
| Summary counts look wrong | The answer is based on one `listTickets(limit=100)` call; with more than 100 tickets it is a sample. Ask by status instead |
| Website or AWS Quick stopped working after Step 2 | Check that `UserPoolClient`, `QuickUserPoolClient` and both entries in `JwtAuthorizer.Audience` are still in `infra/template.yaml`, then redeploy |

## Teardown (resources from this module)

These commands delete resources. The Runtime keeps working afterwards; ticket questions then get "kết nối Ticket App tạm thời không khả dụng" until a Gateway is configured again.

```bash
aws ssm delete-parameter --name /onex-agent/gateway_url
aws iam delete-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentGatewayAccess
aws bedrock-agentcore-control delete-gateway-target --gateway-identifier "$GATEWAY_ID" --target-id "$TARGET_ID"
aws bedrock-agentcore-control delete-gateway --gateway-identifier "$GATEWAY_ID"          # after the target is gone
aws bedrock-agentcore-control delete-oauth2-credential-provider --name onex-connector
aws secretsmanager describe-secret --secret-id "$CONNECTOR_SECRET_ARN" --query '[Name, DeletedDate]'   # check the vault secret is gone or scheduled for deletion
aws iam delete-role-policy --role-name OneXAgentGatewayRole --policy-name OneXAgentGatewayOutboundAuth
aws iam delete-role --role-name OneXAgentGatewayRole
```

In a new terminal, recover the IDs with:

```bash
GATEWAY_ID=$(aws bedrock-agentcore-control list-gateways --query "items[?name=='onex-agent-gateway'].gatewayId | [0]" --output text)
TARGET_ID=$(aws bedrock-agentcore-control list-gateway-targets --gateway-identifier "$GATEWAY_ID" \
  --query "items[?name=='TicketApi'].targetId | [0]" --output text)
CONNECTOR_SECRET_ARN=$(aws bedrock-agentcore-control get-oauth2-credential-provider --name onex-connector \
  --query clientSecretArn.secretArn --output text)
```

Keep the legacy app changes from Step 2: module 06 builds on the `onex-connector` client. Module 09 removes the client after taking it out of the authorizer audience. Tickets created during the demo stay in the Ticket App; they are easy to find by "Tạo bởi AI Agent".

Next: [Module 05 — Memory](../05-memory/README.md).
