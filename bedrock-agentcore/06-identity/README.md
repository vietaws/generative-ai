# Module 06 — Identity

Up to module 05, OneX Agent trusts whatever name the user types. Anyone who sets **Tên hiển thị** to "Viet Tran" reads Viet Tran's memories, and every ticket OneX writes shows **"OneX Agent"** in the Ticket App, so the audit trail has no human in it. In this module **Amazon Bedrock AgentCore Identity** closes both gaps. Viet Tran signs in to OneX with his Ticket App account and connects OneX to the Ticket App once, the same way the AWS Quick connector works. From then on the Ticket App records his own email as creator and updater, with `source = agent`.

| | Module 05 | Module 06 |
|---|---|---|
| Who the user is | **Tên hiển thị**, typed, not verified | Cognito sign-in to the Ticket App user pool (client `onex-ui`, code + PKCE). Runtime and agent verify the tokens |
| OneX UI → Runtime | `dev_server.py` signs with the developer's AWS credentials (SigV4) | The browser calls the Runtime endpoint with the user's access token; Runtime inbound auth = `customJWTAuthorizer` |
| Memory `actorId` | Slug of the typed name (`viet-tran`) | Verified Cognito `sub` (emails contain `@` and `.`, which actorId does not allow) |
| Runtime → Gateway | SigV4 to `onex-agent-gateway` (inbound `AWS_IAM`) | The user's access token to a **new** Gateway `onex-agent-gateway-user` (inbound Cognito JWT). An existing Gateway's authorizer type cannot be changed; the module 04 Gateway stays for rollback |
| Gateway → Ticket API | One M2M token (`onex-connector`, client credentials) | The user's own Ticket App token (`onex-user-connector`, authorization code), kept per user in the AgentCore Identity token vault |
| Ticket App shows | Người tạo: OneX Agent | Người tạo: `hello@viet.vn` · Tạo bởi AI Agent · kênh OneX |
| OneX UI hosting | `localhost:8000` | Amplify Hosting (`https://main.<appId>.amplifyapp.com`, custom domain `onex.viet.vn`) |

The user pool has **email only, no name**. OneX shows and uses the email; "Viet Tran" exists only in the story. Demo users:

| User | Role in the demo |
|---|---|
| `hello@viet.vn` | Viet Tran (acts 4–6) |
| `aws@cloud.vn` | Second user (act 7): no access to Viet's memories, must connect on their own |
| `yun@cloud.vn` | Not needed in this module (not in the pool yet; module 07 may use it for a Cognito group) |

```mermaid
sequenceDiagram
  autonumber
  actor V as Viet Tran (browser)
  participant UI as OneX UI (Amplify)
  participant C as Cognito (Ticket App pool)
  participant RT as AgentCore Runtime
  participant GW as AgentCore Gateway
  participant ID as AgentCore Identity (token vault)
  participant API as Ticket API
  V->>UI: Đăng nhập
  UI->>C: authorize (onex-ui, code + PKCE)
  C-->>UI: access token + ID token
  UI->>RT: prompt, Bearer access token, ID token header
  Note over RT: JWT authorizer checks the access token,<br/>identity.py verifies both tokens (JWKS, same sub)
  RT->>GW: tools/call TicketApi___…, Bearer access token
  GW->>ID: token for (Gateway, user sub)?
  ID-->>GW: none yet → authorization URL
  GW-->>RT: URL elicitation
  RT-->>UI: answer + connect.url
  V->>C: "Kết nối Ticket App": sign in, allow (onex-user-connector)
  C-->>ID: authorization code → Ticket App token
  ID-->>UI: /connect/callback?session_id=…
  UI->>RT: complete_connection (same user's tokens)
  RT->>ID: CompleteResourceTokenAuth (session binding)
  V->>UI: Gửi lại
  UI->>RT: prompt
  RT->>GW: tools/call
  GW->>ID: token for (Gateway, user sub)
  ID-->>GW: Viet's Ticket App token
  GW->>API: request as hello@viet.vn
```

### Design decisions

| Decision | Choice | Why |
|---|---|---|
| Who validates the user | Runtime `customJWTAuthorizer` (access token, `allowedClients = [onex-ui]`) **and** `identity.py` (both tokens) | The Runtime does not validate custom headers. The course code base64-decoded the ID token without a signature check, so any signed-in user could claim another email. `identity.py` checks signature (JWKS), issuer, expiry, `token_use`, client and that both tokens have the same `sub` |
| New Gateway instead of updating module 04's | `onex-agent-gateway-user`, same service role, same OpenAPI spec | `UpdateGateway` rejects a new authorizer type ("Authorizer type cannot be updated for an existing gateway"). The name starts with `onex-agent-gateway-`, so the module 04 trust policy and the IAM policies (`onex-agent-gateway-*`) cover it unchanged. Each module reads its own SSM parameter (`gateway_url` for 05, `user_gateway_url` for 06), so switching the Runtime image needs no SSM change |
| Outbound to the Ticket API | 3-legged OAuth (`AUTHORIZATION_CODE`) through a **new** client `onex-user-connector` | Cognito does not allow `client_credentials` next to `code` in one app client ([CreateUserPoolClient](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_CreateUserPoolClient.html)), so module 04's `onex-connector` stays M2M |
| Not On-Behalf-Of token exchange | — | AgentCore token exchange needs an IdP with RFC 8693 or RFC 7523; the Cognito token endpoint offers neither |
| Getting the authorization URL to the user | `gateway.ConnectionTracker` catches the Gateway's URL elicitation, keeps it out of the model's context, returns it as `connect.url` | The model never sees or writes the link; the UI validates it (https, AWS host) before showing a button |
| Session binding | UI `/connect/callback` → Runtime `complete_connection` → `CompleteResourceTokenAuth` with the user's token | Required by AgentCore Identity ([session binding](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/oauth2-authorization-url-session-binding.html)). The UI completes only a connection this tab started in the last 10 minutes, for the same user |
| Return URL | Allow-listed per environment (`/onex-agent/connect_return_urls`), sent per tool call in `_meta` | The same Gateway serves Amplify, `onex.viet.vn` and `localhost:8000` ([3LO `_meta`](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-using-auth-ex-3lo.html)) |
| Browser → Runtime | Direct call, no proxy | The Runtime endpoint answers CORS preflight for `Authorization`, the session header and the custom ID-token header (`Access-Control-Allow-Origin: *`, checked 2026-12-17). The bearer token is the access control; Amplify's CSP `connect-src` limits the page to its own origin, the Cognito domain and the Runtime endpoint |
| Token storage in the browser | `sessionStorage` | One tab only, cleared when the tab closes, survives the same-tab "Kết nối" redirect |
| Ticket App email | Lambda looks up the email with `AdminGetUser` for `onex-user-connector` tokens only (L4) | Cognito access tokens have no email claim (username = sub). Web and Quick tokens keep their behaviour |
| A Runtime session belongs to one user | The first verified `sub` owns the microVM; another user gets `SESSION_BELONGS_TO_ANOTHER_USER` | The in-microVM conversation (fallback when Memory is down) must never reach another user |

## Files

```text
06-identity/
├── agent.py        # module 05 agent; user from verified tokens; connect + complete_connection; ping with user
├── identity.py     # token extraction and verification (JWKS, issuer, expiry, client, same sub)
├── gateway.py      # Gateway as the user (bearer), ConnectionTracker (URL elicitation), module 04 write guard
├── config.py       # module 05 config; user_gateway_url instead of gateway_url; + cognito_user_pool_id, cognito_client_id, connect_return_urls
├── memory.py       # identical copy of 05-memory/memory.py (a test checks this)
├── knowledge_base.py                     # identical copy of 03-kb/knowledge_base.py
├── iam/runtime-identity-policy.json      # Runtime role: CompleteResourceTokenAuth (onex-user-connector, user Gateway) + its secret
├── iam/gateway-user-oauth-policy.json    # Gateway role: user token from the vault, this provider's secret only
├── Dockerfile, Dockerfile.dockerignore, requirements*.txt
└── tests/test_identity.py, tests/fake_memory.py

00-onex-ui/            # same UI for every module; module 06 adds:
├── public/js/auth.js, connect.js        # sign-in (PKCE), "Kết nối Ticket App"
├── amplify/custom-headers.yaml          # CSP and security headers on Amplify
├── amplify/custom-rules.json            # /connect/callback → index.html
└── amplify/onex-config.template.json    # deployment defaults (Region, Runtime ARN, Cognito)

infra/template.yaml, backend/src/        # legacy changes L1, L2, L4 (PLAN.md §6)
```

## Cost

> **Creates AWS resources** in `ap-southeast-1`: an Amplify Hosting app `onex-ui`, a second AgentCore Gateway `onex-agent-gateway-user` with target `TicketApi`, an AgentCore Identity OAuth2 credential provider `onex-user-connector` (its secret in Secrets Manager), two Cognito app clients in the Ticket App pool, four SSM parameters and two inline IAM policies. It changes the inbound auth of the existing Runtime; the module 04 Gateway and `/onex-agent/gateway_url` are not changed.

| Item | Price | This demo |
|---|---|---|
| AgentCore Identity | No extra charge when used through Runtime or Gateway ([AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/)) | Token vault, credential provider, session binding |
| Secrets Manager | $0.40 per secret per month + $0.05 per 10,000 API calls | One secret for `onex-user-connector` |
| Amplify Hosting | Build minutes are not used (manual deploy); data transfer out and requests are billed ([Amplify pricing](https://aws.amazon.com/amplify/pricing/)) | A few hundred KB per visit |
| Cognito | Two more app clients, no extra charge; MAU pricing of the existing pool | Same users as the Ticket App |
| Model tokens | `shared/models.json` | Shown as **Cost** in the UI (model tokens only) |

Check the pricing pages for current `ap-southeast-1` rates before quoting them.

## Step 1 — Run the tests

No AWS calls.

```bash
cd bedrock-agentcore/06-identity
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q tests

(cd ../00-onex-ui && npm test && python -m pytest -q tests)   # UI: sign-in, connect, Runtime calls, dev server
(cd ../../backend && npm test)                                 # Ticket API: onex-user-connector, email lookup
```

The agent tests sign real RS256 tokens with a test key and check that forged, expired, other-client and other-user tokens are refused before any model call. They run the real Strands loop with a Gateway tool that first answers with a URL elicitation: the response carries `connect.url`, the model never sees the URL, and the second call in the same prompt is cancelled.

## Step 2 — Prepare (before the demo)

The presenter runs every step, with the AWS CLI blocks below or in the console (see the table). Nothing in this repository creates AWS resources on its own. Steps marked **CLI only** have no console equivalent, or the console would show a secret on screen.

| Step | Console path |
|---|---|
| 2.1 Users | **Amazon Cognito → User pools → ticket-demo-users → Users** |
| 2.2 Amplify app | **AWS Amplify → Create new app → Deploy without Git** (name `onex-ui`, branch `main`); then **Hosting → Rewrites and redirects** (paste `00-onex-ui/amplify/custom-rules.json`) and **Hosting → Custom headers** (paste `custom-headers.yaml` with the two values filled in) |
| 2.3 Credential provider | **Amazon Bedrock AgentCore → Identity → Outbound auth → Add OAuth client → Custom provider**: name `onex-user-connector`, discovery URL = stack output `CognitoDiscoveryUrl`, client ID/secret `placeholder`. Copy the **Callback URL** it shows |
| 2.4 Ticket App stack | **CLI only** when the URLs changed (`deploy-infra.sh` packages the Lambda code). Check: **CloudFormation → ticket-demo → Parameters** (`OneXUiUrls`, `OneXConnectorCallbackUrls`) and **Outputs** (`OneXUiClientId`, `OneXUserConnectorClientId`) |
| 2.5 Real client in the provider | **Cognito → App clients → ticket-demo-onex-user-connector → Show client secret**, then **AgentCore → Identity → onex-user-connector → Edit**: paste client ID and secret. The CLI block keeps the secret off the screen; prefer it on stage |
| 2.6 SSM | **Systems Manager → Parameter Store → Create parameter** (String), three times |
| 2.7 IAM | **IAM → Roles → OneXAgentRuntimeRole / OneXAgentGatewayRole → Add permissions → Create inline policy → JSON** (paste the filled policy) |
| 2.8 Image | **CLI only** (Docker) |
| 2.9 UI deploy | **Amplify → onex-ui → main → Deploy updates → drag and drop** the zip built in the CLI block |
| 2.10 Second Gateway | **AgentCore → Gateways → Create gateway**: name `onex-agent-gateway-user`, inbound auth **JSON Web Token** (discovery URL, allowed client = `OneXUiClientId`), service role `OneXAgentGatewayRole`, MCP versions `2025-03-26` and `2025-11-25`, sessions and response streaming on (if the console does not offer these, use the CLI block); **Add target** `TicketApi`: OpenAPI (inline, spec with the API URL filled in), outbound OAuth `onex-user-connector`, grant type authorization code, scopes `openid email`, return URL. Workload identity return URLs: **CLI only**. SSM `user_gateway_url`: Parameter Store |
| Act 2 Runtime | **AgentCore → Runtime → the OneX Runtime → Update hosting**: image, **Inbound auth → JSON Web Token** (discovery URL, allowed client = `OneXUiClientId`), **Request header allowlist** = `Authorization`, `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token` |

Console menu labels change over time; if a label differs, the CLI block next to the step shows exactly which fields to set.

Run every command from `bedrock-agentcore/06-identity` in **one terminal**; later steps reuse the shell variables. Every step can be run again: steps that create a resource first look it up by name and reuse it (after a Teardown they create it again). Steps 2.3 and 2.5 change the Ticket App's credential provider setup; they are additive, and the website and AWS Quick keep working.

```bash
cd bedrock-agentcore/06-identity
export REGION=ap-southeast-1 AWS_REGION=ap-southeast-1 AWS_PAGER=""   # no pager: commands never wait for 'q'
[ -n "${ZSH_VERSION:-}" ] && setopt interactive_comments   # zsh: allow the "# ..." notes after commands
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)

STACK_OUT() { aws cloudformation describe-stacks --stack-name ticket-demo \
     --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }

RUNTIME_ARN=$(aws ssm get-parameter --name /onex-agent/runtime_arn --query Parameter.Value --output text)
RUNTIME_ID=${RUNTIME_ARN##*/}
POOL_ID=$(STACK_OUT UserPoolId)
DISCOVERY_URL=$(STACK_OUT CognitoDiscoveryUrl)
COGNITO_DOMAIN=$(STACK_OUT CognitoDomainUrl)
ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentRuntimeRole

# fill: replaces the values that are set and fails if a placeholder is left (bash and zsh)
fill() {
  local out name value
  out=$(<"$1") || return
  for name in ACCOUNT_ID REGION USER_CONNECTOR_SECRET_ARN COGNITO_DOMAIN RUNTIME_ARN ONEX_UI_CLIENT_ID; do
    value=$(eval "printf '%s' \"\${$name:-}\"")
    [ -n "$value" ] && out=${out//"\${$name}"/$value}
  done
  if grep -q '\${' <<<"$out"; then
    echo "fill: $1 still has $(grep -o '\${[A-Z_]*}' <<<"$out" | sort -u | tr '\n' ' ')- set it first" >&2
    return 1
  fi
  printf '%s\n' "$out"
}
echo "$ACCOUNT_ID $RUNTIME_ID $POOL_ID"
```

**2.1 Demo users.** `hello@viet.vn` and `aws@cloud.vn` must exist in the Ticket App pool (both did on 2026-12-17) and be able to sign in to the Ticket App website.

```bash
for u in hello@viet.vn aws@cloud.vn; do
  aws cognito-idp admin-get-user --user-pool-id "$POOL_ID" --username "$u" --query UserStatus --output text \
    || echo "$u is missing"
done
```

Only if a user is missing, create it (Cognito emails a temporary password; the user sets a new one at the first sign-in):

```bash
aws cognito-idp admin-create-user --user-pool-id "$POOL_ID" --username hello@viet.vn \
  --user-attributes Name=email,Value=hello@viet.vn Name=email_verified,Value=true --desired-delivery-mediums EMAIL
```

**2.2 Amplify app for the OneX UI** (manual deploys, no Git connection; an existing app named `onex-ui` is reused, so its URL stays the same). The rewrite rule serves the app at `/connect/callback`; the headers set the CSP.

```bash
HEADERS=$(fill ../00-onex-ui/amplify/custom-headers.yaml) || echo "STOP: fix the fill error above"
APP_ID=$(aws amplify list-apps --query "apps[?name=='onex-ui'].appId | [0]" --output text)
if [ "$APP_ID" = "None" ]; then
  APP_ID=$(aws amplify create-app --name onex-ui --platform WEB \
    --description "OneX UI - chat with OneX Agent (bedrock-agentcore/00-onex-ui)" \
    --custom-rules file://../00-onex-ui/amplify/custom-rules.json --custom-headers "$HEADERS" \
    --query app.appId --output text)
else                                                  # reuse the app, refresh its rules and headers
  aws amplify update-app --app-id "$APP_ID" \
    --custom-rules file://../00-onex-ui/amplify/custom-rules.json --custom-headers "$HEADERS" >/dev/null
fi
aws amplify get-branch --app-id "$APP_ID" --branch-name main >/dev/null 2>&1 \
  || aws amplify create-branch --app-id "$APP_ID" --branch-name main --stage PRODUCTION --no-enable-auto-build >/dev/null
ONEX_UI_URL=https://main.$(aws amplify get-app --app-id "$APP_ID" --query app.defaultDomain --output text)
ONEX_UI_URLS="$ONEX_UI_URL/,https://onex.viet.vn/,http://localhost:8000/"
echo "$APP_ID $ONEX_UI_URL"
```

The custom domain `onex.viet.vn` is attached later in the Amplify console (**Hosting → Custom domains**); every list below already includes it.

**2.3 Credential provider `onex-user-connector`.** A new provider starts with placeholder client values (2.5 puts in the real client); its callback URL is what the Cognito client `onex-user-connector` must allow. A re-created provider gets a **new** callback URL, which 2.4 then writes to the stack.

```bash
if [ "$(aws bedrock-agentcore-control list-oauth2-credential-providers \
        --query "credentialProviders[?name=='onex-user-connector'].name | [0]" --output text)" = "None" ]; then
  aws bedrock-agentcore-control create-oauth2-credential-provider \
    --name onex-user-connector --credential-provider-vendor CustomOauth2 \
    --oauth2-provider-config-input "$(jq -nc --arg url "$DISCOVERY_URL" '{customOauth2ProviderConfig: {
        oauthDiscovery: {discoveryUrl: $url}, clientId: "placeholder", clientSecret: "placeholder"}}')" >/dev/null
fi
CONNECTOR_CALLBACK=$(aws bedrock-agentcore-control get-oauth2-credential-provider --name onex-user-connector \
  --query callbackUrl --output text)
echo "$CONNECTOR_CALLBACK"
```

**2.4 Ticket App stack.** The `ticket-demo` template has the module 06 changes (clients `onex-user-connector` and `onex-ui`, the API audience, the email lookup). The stack keeps two URL lists as parameters: `OneXUiUrls` (sign-in callbacks of `onex-ui`) and `OneXConnectorCallbackUrls` (the provider's callback URL from 2.3). They change when the Amplify app or the provider is created again, for example after a Teardown. This block deploys the stack only if a value differs; otherwise it changes nothing.

```bash
STACK_PARAM() { aws cloudformation describe-stacks --stack-name ticket-demo \
     --query "Stacks[0].Parameters[?ParameterKey=='$1'].ParameterValue | [0]" --output text; }
if [ "$(STACK_PARAM OneXUiUrls)" != "$ONEX_UI_URLS" ] \
   || [ "$(STACK_PARAM OneXConnectorCallbackUrls)" != "$CONNECTOR_CALLBACK" ]; then
  echo "Updating ticket-demo with the new URLs"
  (cd ../.. && ONEX_UI_URLS="$ONEX_UI_URLS" ONEX_CONNECTOR_CALLBACK_URLS="$CONNECTOR_CALLBACK" \
     ./scripts/deploy-infra.sh)
else
  echo "ticket-demo already has these URLs"
fi
UI_CLIENT_ID=$(STACK_OUT OneXUiClientId); USER_CONNECTOR_ID=$(STACK_OUT OneXUserConnectorClientId)
echo "$UI_CLIENT_ID $USER_CONNECTOR_ID"    # both set
```

If the stack was updated, rerun the website check (sign in, open a ticket) and the AWS Quick checks in `quick/docs/04-space-and-agent.md` section 4. The update only changes the callback URLs of the two OneX clients; the website and Quick clients are not touched. To review a change set first, add `--preview` to `deploy-infra.sh`.

**2.5 Put the real client into the provider.** The secret goes from Cognito to a private temporary file and into the token vault; it is never printed.

```bash
REQUEST=$(mktemp)                                   # mode 600

aws cognito-idp describe-user-pool-client --user-pool-id "$POOL_ID" --client-id "$USER_CONNECTOR_ID" \
  --query UserPoolClient.ClientSecret --output text \
| jq -R --arg id "$USER_CONNECTOR_ID" --arg url "$DISCOVERY_URL" '{
    name: "onex-user-connector", credentialProviderVendor: "CustomOauth2",
    oauth2ProviderConfigInput: {customOauth2ProviderConfig: {
      oauthDiscovery: {discoveryUrl: $url}, clientId: $id, clientSecret: .}}}' > "$REQUEST"
      
aws bedrock-agentcore-control update-oauth2-credential-provider --cli-input-json "file://$REQUEST" --query name
rm -f "$REQUEST"
USER_PROVIDER_ARN=$(aws bedrock-agentcore-control get-oauth2-credential-provider --name onex-user-connector \
  --query credentialProviderArn --output text)
USER_CONNECTOR_SECRET_ARN=$(aws bedrock-agentcore-control get-oauth2-credential-provider --name onex-user-connector \
  --query clientSecretArn.secretArn --output text)
```

**2.6 SSM parameters** (read by the agent at start; none are secrets):

```bash
RETURN_URLS="$ONEX_UI_URL/connect/callback,https://onex.viet.vn/connect/callback,http://localhost:8000/connect/callback"
aws ssm put-parameter --name /onex-agent/cognito_user_pool_id --type String --value "$POOL_ID" --overwrite
aws ssm put-parameter --name /onex-agent/cognito_client_id --type String --value "$UI_CLIENT_ID" --overwrite
aws ssm put-parameter --name /onex-agent/connect_return_urls --type String --value "$RETURN_URLS" --overwrite
```

**2.7 IAM.** The Runtime may complete the session binding for this provider and the `onex-agent-gateway-user` workload identity only, and read this provider's secret (`CompleteResourceTokenAuth` exchanges the code with the client secret as the caller) ([required resources](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonbedrockagentcore.html)); the Gateway may read the user's token and this provider's secret only.

```bash
aws iam put-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentIdentityAccess \
  --policy-document "$(fill iam/runtime-identity-policy.json | jq -c .)"
aws iam put-role-policy --role-name OneXAgentGatewayRole --policy-name OneXAgentGatewayUserOAuth \
  --policy-document "$(fill iam/gateway-user-oauth-policy.json | jq -c .)"
```

**2.8 Build and push the module 06 image:**

```bash
REGISTRY=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
IMAGE_URI=$REGISTRY/onex-agent:06-$(date -u +%Y%m%d%H%M%S)
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/arm64 --provenance=false -f Dockerfile -t "$IMAGE_URI" --push ..
```

**2.9 Deploy the OneX UI to Amplify.** `onex-config.json` gives every browser the Region, Runtime ARN and sign-in settings, so nobody types them.

```bash
ONEX_UI_CLIENT_ID=$UI_CLIENT_ID
BUNDLE=$(mktemp -d); ZIP=$(mktemp -d)/onex-ui.zip
cp -R ../00-onex-ui/public/. "$BUNDLE"/
fill ../00-onex-ui/amplify/onex-config.template.json > "$BUNDLE/onex-config.json"
(cd "$BUNDLE" && zip -qr "$ZIP" . -x '*.DS_Store')
DEPLOY=$(aws amplify create-deployment --app-id "$APP_ID" --branch-name main --output json)
curl -fsS -X PUT -H 'Content-Type: application/zip' --upload-file "$ZIP" "$(jq -r .zipUploadUrl <<<"$DEPLOY")"
aws amplify start-deployment --app-id "$APP_ID" --branch-name main --job-id "$(jq -r .jobId <<<"$DEPLOY")" >/dev/null
aws amplify get-job --app-id "$APP_ID" --branch-name main --job-id "$(jq -r .jobId <<<"$DEPLOY")" \
  --query job.summary.status          # repeat until SUCCEED
curl -sI "$ONEX_UI_URL/connect/callback" | grep -i -E '^HTTP|content-security-policy'
```

Redeploy the same way after any UI change. Until act 2 the Runtime still runs module 05 with IAM inbound auth, so the hosted UI cannot reach it yet; that is the point of act 2.

**2.10 Second Gateway `onex-agent-gateway-user`.** Create it before act 2. Run again, the block reuses the Gateway and its target, and resets the Gateway's authorizer and MCP settings to the values below. The agent reads SSM once, when its container starts, and AgentCore starts containers right after `update-agent-runtime`; a `user_gateway_url` written after act 2 would only reach the agent after another Runtime update.

**Create the Gateway.** An existing Gateway cannot change its inbound authorizer type (IAM → JWT), so the signed-in user gets a second Gateway with the same tools; the module 04 Gateway keeps its IAM inbound auth and M2M target for rollback. The new one accepts only `onex-ui` access tokens and uses the module 04 service role (its trust policy already allows `gateway/onex-agent-gateway-*`). The Gateway sends the user the Ticket App sign-in link as an MCP URL elicitation, which needs MCP version `2025-11-25` with sessions and response streaming ([elicitation prerequisites](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-mcp-elicitation.html)). Without `--protocol-configuration` the Gateway supports only `2025-03-26` and the tool call fails instead of returning the link. `2026-07-28` is left out: it delivers the link as an `input_required` result, which the agent does not handle.

```bash
GW_AUTH=$(jq -nc --arg url "$DISCOVERY_URL" --arg client "$UI_CLIENT_ID" \
  '{customJWTAuthorizer: {discoveryUrl: $url, allowedClients: [$client]}}')
GW_PROTOCOL='{"mcp": {"supportedVersions": ["2025-03-26", "2025-11-25"],
  "sessionConfiguration": {"sessionTimeoutInSeconds": 3600},
  "streamingConfiguration": {"enableResponseStreaming": true}}}'
USER_GATEWAY_ID=$(aws bedrock-agentcore-control list-gateways \
  --query "items[?name=='onex-agent-gateway-user'].gatewayId | [0]" --output text)
if [ "$USER_GATEWAY_ID" = "None" ]; then
  USER_GATEWAY_ID=$(aws bedrock-agentcore-control create-gateway --name onex-agent-gateway-user \
    --description "OneX Agent - legacy Ticket API as MCP tools, as the signed-in user" \
    --role-arn "arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentGatewayRole" --protocol-type MCP \
    --authorizer-type CUSTOM_JWT --exception-level DEBUG \
    --authorizer-configuration "$GW_AUTH" --protocol-configuration "$GW_PROTOCOL" \
    --query gatewayId --output text)
else      # reuse: set the same authorizer and protocol settings (update-gateway replaces the whole configuration)
  GW_INPUT=$(mktemp)
  aws bedrock-agentcore-control get-gateway --gateway-identifier "$USER_GATEWAY_ID" --output json \
  | jq --argjson auth "$GW_AUTH" --argjson proto "$GW_PROTOCOL" '{gatewayIdentifier: .gatewayId, name,
      description, roleArn, protocolType, authorizerType, exceptionLevel,
      authorizerConfiguration: $auth, protocolConfiguration: $proto}' > "$GW_INPUT"
  aws bedrock-agentcore-control update-gateway --cli-input-json "file://$GW_INPUT" --query status
  rm -f "$GW_INPUT"
fi

aws bedrock-agentcore-control get-gateway --gateway-identifier "$USER_GATEWAY_ID" \
  --query '[status, authorizerType, protocolConfiguration.mcp.supportedVersions]'   # repeat until READY

USER_GATEWAY_URL=$(aws bedrock-agentcore-control get-gateway --gateway-identifier "$USER_GATEWAY_ID" \
  --query gatewayUrl --output text)
echo "$USER_GATEWAY_ID $USER_GATEWAY_URL"
```

**Add the target `TicketApi`: each user's own Ticket App token.** Same OpenAPI spec as module 04; only the credential differs: `AUTHORIZATION_CODE` through `onex-user-connector` instead of `CLIENT_CREDENTIALS` through `onex-connector`.

```bash
TARGET=$(mktemp)

jq -n --arg gw "$USER_GATEWAY_ID" --arg arn "$USER_PROVIDER_ARN" --arg ret "$ONEX_UI_URL/connect/callback" \
      --arg spec "$(sed "s|\${TICKET_API_URL}|$(STACK_OUT ApiUrl)|" ../04-gateway/ticket-api.openapi.json | jq -c .)" '{
  gatewayIdentifier: $gw, name: "TicketApi",
  description: "Legacy Ticket App API (list, get, create, update tickets) as the signed-in user",
  targetConfiguration: {mcp: {openApiSchema: {inlinePayload: $spec}}},
  credentialProviderConfigurations: [{credentialProviderType: "OAUTH", credentialProvider: {
    oauthCredentialProvider: {providerArn: $arn, grantType: "AUTHORIZATION_CODE",
                              scopes: ["openid", "email"], defaultReturnUrl: $ret}}}]}' > "$TARGET"

USER_TARGET_ID=$(aws bedrock-agentcore-control list-gateway-targets --gateway-identifier "$USER_GATEWAY_ID" \
  --query "items[?name=='TicketApi'].targetId | [0]" --output text)
if [ "$USER_TARGET_ID" = "None" ]; then
  USER_TARGET_ID=$(aws bedrock-agentcore-control create-gateway-target --cli-input-json "file://$TARGET" \
    --query targetId --output text)
fi
rm -f "$TARGET"

aws bedrock-agentcore-control get-gateway-target --gateway-identifier "$USER_GATEWAY_ID" --target-id "$USER_TARGET_ID" \
  --query '[status, statusReasons]'                 # repeat until READY
```

**Where AgentCore Identity may send the user back.** The Gateway's workload identity has the Gateway ID as its name.

```bash
aws bedrock-agentcore-control update-workload-identity --name "$USER_GATEWAY_ID" \
  --allowed-resource-oauth2-return-urls $(tr ',' ' ' <<<"$RETURN_URLS")      # unquoted on purpose: 3 URLs
```

**Tell OneX where it is.** Module 06 reads its own parameter `user_gateway_url`; `/onex-agent/gateway_url` keeps the module 04 Gateway, which the module 05 image uses, so act 1 and the rollback need no SSM change.

```bash
aws ssm put-parameter --name /onex-agent/user_gateway_url --type String --value "$USER_GATEWAY_URL" --overwrite
```

## Step 3 — Demo script

**Story.** OneX reads and writes real tickets (module 04) and remembers each user (module 05), but it does not know who is asking. Today the platform team makes identity real: the same Cognito account that opens the Ticket App opens OneX, and OneX acts in the Ticket App as that person.

| Act | What happens | What it proves |
|---|---|---|
| 1. The gap | Ticket made by OneX shows "OneX Agent"; anyone can type "Viet Tran" | A typed name is not an identity; the audit trail has no human |
| 2. Lock the front door | Runtime inbound auth → Cognito JWT; call without a token | 401 before agent code runs |
| 3. The Gateway acts as the user | Second Gateway `onex-agent-gateway-user` (JWT inbound, authorization-code target), created in 2.10 | Each user's Ticket App token, in the vault, keyed by the user |
| 4. Sign in | `hello@viet.vn` signs in on Amplify; **Tên hiển thị** is gone | Identity comes from Cognito, verified twice |
| 5. Connect once | First ticket question → **Kết nối Ticket App** → consent → back | 3-legged OAuth with session binding; the same as the Quick connector |
| 6. The payoff | Create a ticket, open the Ticket App | `hello@viet.vn` · Tạo bởi AI Agent · kênh OneX |
| 7. Per-user isolation | `aws@cloud.vn` signs in; a forged ID token | Memories and Ticket App connection are per user; forged tokens are refused |
| 8. Observability | Logs, CloudTrail, Ticket App history | Every hop's identity is auditable |

### Act 1 — The gap

1. Open the Ticket App website, open the ticket OneX created in module 04 or 05: **Người tạo: OneX Agent**, **Tạo qua kênh: OneX**.
2. In the local OneX UI (module 05), **Cấu hình** → Tên hiển thị = `Viet Tran`, ask "Ticket nào thuộc phần tôi phụ trách?". Anyone could have typed that name.

### Act 2 — Lock the front door

Show `identity.py` (what is verified) and `agent.py` `invoke` (no user, no model call). Then switch the Runtime to the module 06 image with a Cognito JWT authorizer. Only access tokens of `onex-ui` are accepted, and the two token headers are forwarded to the agent ([header allowlist](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-header-allowlist.html)).

```bash
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 06 (Identity)" \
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

Without a token the Runtime refuses the call before the agent runs:

```bash
INVOKE_URL="https://bedrock-agentcore.$REGION.amazonaws.com/runtimes/$(jq -rn --arg a "$RUNTIME_ARN" '$a|@uri')/invocations?qualifier=DEFAULT"
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$INVOKE_URL" -H 'Content-Type: application/json' -d '{"action":"ping"}'   # 401
```

From now on the local `dev_server.py` (SigV4) and the console **Test** tab cannot call this Runtime: a Runtime accepts either IAM or JWT inbound auth, not both. To go back to module 05, see Rollback.

### Act 3 — The Gateway acts as the user

Nothing to create: the Gateway was set up in 2.10. Show it.

```bash
aws bedrock-agentcore-control list-gateways --query 'items[].[name, authorizerType, status]' --output table
aws bedrock-agentcore-control get-gateway-target --gateway-identifier "$USER_GATEWAY_ID" --target-id "$USER_TARGET_ID" \
  --query 'credentialProviderConfigurations[0].credentialProvider.oauthCredentialProvider.[grantType, scopes]'
```

Explain the two lines: the module 04 Gateway is for the machine (`AWS_IAM` inbound, `CLIENT_CREDENTIALS` target), the new one is for people (`CUSTOM_JWT` inbound, `AUTHORIZATION_CODE` target). The tools are the same; only whose token reaches the Ticket API differs. The Runtime log's first line shows the Gateway the agent uses: `user_gateway_url=https://onex-agent-gateway-user-…`.

Console view for the audience: **Amazon Bedrock AgentCore → Gateways**: two Gateways with the same `TicketApi` tools, one for the machine (IAM, M2M) and one for people (JWT, per-user OAuth). **Identity → Outbound auth → onex-user-connector** (Custom OAuth, Cognito discovery URL).

### Act 4 — Sign in

1. Open `$ONEX_UI_URL` (or `https://onex.viet.vn` once attached). **Đăng nhập** → Cognito managed login → `hello@viet.vn`.
2. The top bar shows `hello@viet.vn`. **Cấu hình**: Region, Runtime ARN and the Cognito values come from `onex-config.json`; **Tên hiển thị** is not shown. **Kiểm tra kết nối**: "Kết nối thành công: OneX Agent (06-identity) …, đăng nhập là hello@viet.vn".
3. Show the request in the browser dev tools. Open them **before** the next action (Chrome: Cmd+Option+I → **Network**, tick **Preserve log**, filter `invocations`, type **Fetch/XHR**), then click **Kiểm tra kết nối** or send a prompt. Each call shows two rows named `invocations?qualifier=DEFAULT`: the CORS preflight (`OPTIONS`, type `preflight`) and the `POST` (type `fetch`). Click the `POST` → **Headers**: request URL `https://bedrock-agentcore.ap-southeast-1.amazonaws.com/runtimes/arn%3Aaws%3A…/invocations?qualifier=DEFAULT`, request headers `Authorization: Bearer eyJ…` and `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token: eyJ…`; no AWS credentials in the browser. Requests sent before the dev tools were open are not listed.

### Act 5 — Connect once

1. Ask "Có ticket nào quá hạn không?". OneX answers that it is not connected to his Ticket App account yet, and a **Kết nối Ticket App** button appears under the answer. The usage tooltip shows `ticketAppConnected: false`. OneX did not write the link; the agent took it out of the tool result.
2. Click it. Cognito asks `hello@viet.vn` to sign in (or continues his session) for the client `onex-user-connector`. AgentCore Identity exchanges the code and redirects to `…/connect/callback`.
3. The UI restores the conversation, shows "✅ Đã kết nối OneX với tài khoản Ticket App của bạn" and a **Gửi lại** button. Click it: OneX lists the overdue tickets.
4. Explain what happened: the token sits in the AgentCore Identity token vault under (Gateway workload identity, `sub` of hello@viet.vn). The UI's callback sent the session URI back with his own token; `CompleteResourceTokenAuth` checked that the same user started and finished the flow. A link forwarded to another person does nothing.

### Act 6 — The payoff

1. Ask "Tạo ticket: cảm biến kho lạnh Bình Dương vượt ngưỡng". OneX shows the preview with rule citations and asks "Xác nhận tạo ticket này?". Answer "Có".
2. Open the Ticket App website, open the new ticket: **Người tạo: hello@viet.vn**, **Tạo bởi AI Agent**, **Tạo qua kênh: OneX**. Compare with the act 1 ticket ("OneX Agent").
3. Ask "Nhận xử lý ticket vừa tạo". The preview uses `hello@viet.vn` as resolver without asking (the email comes from the verified token). Confirm; the website shows **Người cập nhật: hello@viet.vn**.
4. The Ticket API derived all of this from the token's `client_id` and the email lookup (`backend/src/router.mjs`, `user-directory.mjs`); nothing the model sends can change it.

### Act 7 — Per-user isolation

1. Open a private window, `$ONEX_UI_URL`, sign in as `aws@cloud.vn`. Ask "Ticket nào thuộc phần tôi phụ trách?": OneX has no memories of this user (Memory actor = this user's `sub`), and asks to **Kết nối Ticket App** for this account too.
2. Optional, show the agent refusing a forged identity: copy Viet's access token and `aws@cloud.vn`'s ID token from the two windows' dev tools (`sessionStorage` → `onex.auth.v1`), then:

   ```bash
   curl -s -X POST "$INVOKE_URL" -H 'Content-Type: application/json' \
     -H "X-Amzn-Bedrock-AgentCore-Runtime-Session-Id: onex-$(uuidgen | tr A-Z a-z)" \
     -H "Authorization: Bearer $VIET_ACCESS" -H "X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token: $AWS_ID" \
     -d '{"prompt":"Ticket của tôi?"}'      # {"error": "INVALID_TOKEN"}  (the ID token belongs to another user)
   ```

   The course code would have answered as `aws@cloud.vn`.

### Act 8 — Observability

1. **Runtime logs.** CloudWatch → `/aws/bedrock-agentcore/runtimes/${RUNTIME_ID}-DEFAULT`: `Invocation … user=<sub>`, `🔗 Ticket App connection required`, `🔗 Ticket App connected for user=<sub>`, the `Usage …` line with `memoryActorId` = the sub. Emails and tokens are not logged.
2. **CloudTrail.** Event history → `GetResourceOauth2Token` and `GetWorkloadAccessTokenForJWT` (the Gateway asking the token vault for the user's Ticket App token). `CompleteResourceTokenAuth` is not in Event history (checked 2026-12-18); show the Runtime log line `🔗 Ticket App connected for user=<sub>` instead.
3. **Ticket App.** The ticket history shows who did what and through which channel; Quick and website changes still show `quick` and `web`.

## Run locally (optional rehearsal)

The local UI on `http://localhost:8000` can sign in too (its URL is in the `onex-ui` callback list) and calls the **deployed** Runtime directly. For a **local** agent, start it with the Cognito settings and the real Gateway; `dev_server.py` forwards the two token headers to `localhost` only:

```bash
AWS_REGION=ap-southeast-1 python agent.py            # reads /onex-agent/* from SSM, including cognito_*
cd ../00-onex-ui && python dev_server.py              # Cấu hình: Runtime ARN http://localhost:8080 + Cognito values
```

The local agent verifies the tokens itself (there is no Runtime authorizer in front of it).

## Troubleshooting

| Symptom | Check |
|---|---|
| **Đăng nhập** button missing | **Cấu hình** has no Cognito domain or client ID; on Amplify, `onex-config.json` was not in the bundle (2.9) |
| Cognito shows `redirect_mismatch` | The page's origin + `/` is not in `OneXUiUrls` (2.4). Each URL needs the trailing slash |
| `UnauthorizedException` / HTTP 401 from the Runtime | Token of another client (`allowedClients` must be the `onex-ui` client ID), expired, or the Runtime still has no JWT authorizer (act 2) |
| HTTP 403 `AccessDeniedException` with a token | The Runtime still uses IAM inbound auth: act 2 not done or not `READY` |
| `SIGN_IN_NOT_CONFIGURED` | `/onex-agent/cognito_user_pool_id` or `cognito_client_id` missing (2.6), or written after act 2: re-run the act 2 `update-agent-runtime` (containers read SSM once, at start) |
| `INVALID_TOKEN` right after sign-in | The ID-token header did not reach the agent: `requestHeaderConfiguration` missing (act 2) |
| No **Kết nối Ticket App** button, answer says the Ticket App is unavailable | Usage `gatewayError`: `GATEWAY_UNAUTHORIZED` → the new Gateway's `allowedClients` is not the `onex-ui` client (2.10); `GATEWAY_NOT_CONFIGURED` → `/onex-agent/user_gateway_url` was missing when the containers started (2.10 after act 2: re-run the act 2 `update-agent-runtime`). Runtime log `Gateway connection failed` |
| Button appears, consent page shows an error | `onex-user-connector` callback URL in Cognito ≠ the provider's `callbackUrl` (2.3/2.4), or the provider still has the placeholder client (2.5) |
| After consent, the browser lands on another site or shows an AgentCore error | The page's `/connect/callback` is not in the workload identity's return URLs (2.10) or in `/onex-agent/connect_return_urls` (2.6) |
| "Không có yêu cầu kết nối nào đang chờ" | The callback opened in another tab, after 10 minutes, or for another signed-in user. Ask again for a new button |
| `CONNECT_EXPIRED_OR_OTHER_USER` | The authorization URL is older than 10 minutes or was started by another user |
| `CONNECT_ACCESS_DENIED` ("Runtime chưa có quyền CompleteResourceTokenAuth") | `OneXAgentIdentityAccess` on the Runtime role is missing or older than 2026-12-18: `CompleteResourceTokenAuth` needs the token vault, the provider **and** the Gateway's workload identity (`workload-identity-directory/default/workload-identity/onex-agent-gateway-user-*`). Since 2026-12-18 it also needs `secretsmanager:GetSecretValue` on the `onex-user-connector` secret. Re-run the first command of 2.7 (needs `USER_CONNECTOR_SECRET_ARN` from 2.5); no Runtime update needed. The Runtime log line `CompleteResourceTokenAuth failed` shows the denied action |
| Ticket created but **Người tạo** is a UUID | The Lambda has no `AdminGetUser` permission or `ONEX_USER_CONNECTOR_CLIENT_ID` (stack without the module 06 changes, 2.4) |
| Runtime log `Gateway connection failed (GATEWAY_UNAUTHORIZED): … Authentication error - Invalid credentials` | The module 04 IAM Gateway gives this answer to a Bearer token. Search the Runtime log for `user_gateway_url=`: if it shows the module 04 Gateway, fix `/onex-agent/user_gateway_url` (2.10) and re-run the act 2 `update-agent-runtime`. If it shows `onex-agent-gateway-user-…`, run the Gateway probe below with your own token |
| Answer "OneX chưa thể kết nối với Ticket App", no **Kết nối Ticket App** button, usage `ticketAppConnected: true`, Gateway application log `URL elicitation requires MCP version 2025-11-25 or newer` | The Gateway has no `2025-11-25` in `protocolConfiguration` (created before 2026-12-18). Re-run the 2.10 Gateway block: it updates the existing Gateway. No Runtime update needed |
| `SESSION_BELONGS_TO_ANOTHER_USER` | Another user signed in in the same tab; click **Phiên mới** |
| `update-gateway` fails with "Authorizer type cannot be updated for an existing gateway" | Expected: create the second Gateway (2.10) instead |
| zsh: a command fails at a `# …` note (`curl: (6) Could not resolve host: #`) | Interactive zsh treats `#` as an argument unless `interactive_comments` is set; run the `setopt` line at the top of Step 2 |

### Gateway probe (your own token, no Runtime)

1. In the OneX UI tab, open the dev tools **Console** and run `copy(JSON.parse(sessionStorage['onex.auth.v1']).accessToken)`. The access token is now in your clipboard. Treat it like a password: it is valid for up to 60 minutes. Do not paste it into chats or tickets.
2. In the terminal (`USER_GATEWAY_URL` from 2.10, or `aws ssm get-parameter --name /onex-agent/user_gateway_url --query Parameter.Value --output text`):

   ```bash
   read -rs "TOKEN?Access token: " 2>/dev/null || read -rsp "Access token: " TOKEN; echo   # zsh, then bash; input is hidden
   export TOKEN GW="$USER_GATEWAY_URL"
   # Claims (not secret): client_id must be OneXUiClientId, token_use access, exp in the future
   .venv/bin/python -c "import jwt,os,time,json; c=jwt.decode(os.environ['TOKEN'],options={'verify_signature':False}); print(json.dumps({k:c.get(k) for k in ('client_id','token_use','scope','exp')}), 'now', int(time.time()))"
   curl -s -i -X POST "$GW" -H 'Content-Type: application/json' \
     -H 'Accept: application/json, text/event-stream' -H "Authorization: Bearer $TOKEN" \
     -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{"elicitation":{"url":{}}},"clientInfo":{"name":"probe","version":"1"}}}' \
     | grep -v -i '^x-amzn-requestid'; echo
   # The agent's own Gateway code, with your token
   .venv/bin/python -c "import gateway,os; cm=gateway.gateway_tools(os.environ['GW'], os.environ['TOKEN']); print([t.tool_name for t in cm.__enter__()]); cm.__exit__(None, None, None)" 2>&1 \
     | grep -E "Gateway connection failed|TicketApi"
   unset TOKEN
   ```

   | Result | Meaning |
   |---|---|
   | `HTTP/2 200` and a list of `TicketApi___…` tools | The Gateway accepts the token; the problem is between the Runtime and the Gateway (check `user_gateway_url=` in the Runtime log; after an SSM change, re-run the act 2 `update-agent-runtime`) |
   | `HTTP/2 401`, `Authentication error - Invalid credentials` | `GW` is an `AWS_IAM` Gateway (the module 04 one), which answers any Bearer token this way: use `onex-agent-gateway-user`'s URL. If the Runtime log shows that URL as `user_gateway_url=`, fix the SSM value (2.10) and re-run the act 2 `update-agent-runtime` |
   | `HTTP/2 401`, `Invalid Bearer token` | Expired or truncated token: sign in again and copy it again |
   | `HTTP/2 403`, `insufficient_scope` | The token's `client_id` is not the Gateway's `allowedClients` (2.10) |

   For any other Gateway error, turn on its application logs (console: **AgentCore → Gateways → onex-agent-gateway-user → Log delivery → Add → CloudWatch Logs, Application logs**) and read the reason in `/aws/vendedlogs/bedrock-agentcore/gateway/APPLICATION_LOGS/<gateway id>`.

## Rollback to module 05

This command puts the module 05 image on the Runtime (`$IMAGE_05` is the module 05 image URI); module 05 reads `/onex-agent/gateway_url`, which still points to the module 04 Gateway. The new Gateway, Cognito clients, provider and Amplify app stay until Teardown. Removing the Runtime's JWT authorizer is not covered here: check `get-agent-runtime --query authorizerConfiguration` after the update, and use the console (**Inbound auth → IAM**) if it is still set.

```bash
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 05 (Memory)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_05\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' --role-arn "$ROLE_ARN" --environment-variables REGION=$REGION
```

## Teardown (resources from this module)

These commands delete resources. Do the rollback first if the Runtime and Gateway should keep working. Deleting the provider deletes every user's stored Ticket App token.

In a new terminal, set the variables block of Step 2 first; this finds the resource IDs by name:

```bash
APP_ID=$(aws amplify list-apps --query "apps[?name=='onex-ui'].appId | [0]" --output text)
USER_GATEWAY_ID=$(aws bedrock-agentcore-control list-gateways \
  --query "items[?name=='onex-agent-gateway-user'].gatewayId | [0]" --output text)
USER_TARGET_ID=$(aws bedrock-agentcore-control list-gateway-targets --gateway-identifier "$USER_GATEWAY_ID" \
  --query "items[?name=='TicketApi'].targetId | [0]" --output text)
echo "$APP_ID $USER_GATEWAY_ID $USER_TARGET_ID"
```

If you turned on the Gateway's application logs, remove that delivery and its log group first:

```bash
GW_ARN=arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:gateway/${USER_GATEWAY_ID}
LOG_SOURCE=$(aws logs describe-delivery-sources \
  --query "deliverySources[?resourceArns[0]=='${GW_ARN}'].name | [0]" --output text)
for id in $(aws logs describe-deliveries --query "deliveries[?deliverySourceName=='${LOG_SOURCE}'].id" --output text); do
  aws logs delete-delivery --id "$id"
done
aws logs delete-delivery-source --name "$LOG_SOURCE"
aws logs delete-log-group --log-group-name "/aws/vendedlogs/bedrock-agentcore/gateway/APPLICATION_LOGS/${USER_GATEWAY_ID}"
```

Then delete the module's resources:

```bash
aws bedrock-agentcore-control delete-gateway-target --gateway-identifier "$USER_GATEWAY_ID" --target-id "$USER_TARGET_ID"
aws bedrock-agentcore-control delete-gateway --gateway-identifier "$USER_GATEWAY_ID"   # after the target is gone
aws amplify delete-app --app-id "$APP_ID"
aws bedrock-agentcore-control delete-oauth2-credential-provider --name onex-user-connector
aws iam delete-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentIdentityAccess
aws iam delete-role-policy --role-name OneXAgentGatewayRole --policy-name OneXAgentGatewayUserOAuth
for p in cognito_user_pool_id cognito_client_id connect_return_urls user_gateway_url; do aws ssm delete-parameter --name /onex-agent/$p; done
```

The two Cognito clients belong to the `ticket-demo` stack; module 09 removes them (after removing `onex-user-connector` from the API authorizer audience).
