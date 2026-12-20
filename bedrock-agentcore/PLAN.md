# OneX Agent on Amazon Bedrock AgentCore — Development Plan

This file is the single source of truth for refactoring the `bedrock-agentcore/` demo series. Each later session picks up **one module**, implements it against its section below, ticks the checklist, and updates the status table. If a decision changes, change it here first.

Status legend: ✅ done and verified · 🟡 implemented, waiting for verification · ⬜ not started (still contains the copied ShopSmart course code).

| Module | Folder | AgentCore feature | Status |
|---|---|---|---|
| — | `shared/` | Model catalog, prices, usage report | 🟡 |
| 00 | `00-onex-ui/` | OneX UI (chat and config) | 🟡 local dev server + sign-in/Amplify (06) |
| 01 | `01-first-agent/` | Local Strands agent | 🟡 |
| 02 | `02-runtime/` | Runtime and Observability | 🟡 code done, deployment pending |
| 03 | `03-kb/` | Bedrock Knowledge Base | 🟡 code done, deployment pending |
| 04 | `04-gateway/` | Gateway (OpenAPI target) and outbound M2M OAuth | 🟡 code and legacy changes done, deployment pending |
| 05 | `05-memory/` | Memory | 🟡 code done, deployment pending |
| 06 | `06-identity/` | Identity: inbound JWT and per-user connector | 🟡 code, legacy changes and docs done, deployment pending |
| 07 | `07-policy/` | Policy (Cedar on Gateway) | 🟡 code, policies and docs done, deployment pending |
| 08 | `08-browser/` | Browser tool | 🟡 code, legacy change L7 and docs done, deployment pending |
| 09 | `09-cleanup/` | Teardown | ⬜ |

## 1. Goal and story

**Goal.** Show, one feature per module, how Amazon Bedrock AgentCore turns a simple agent into a production-grade AI agent that works with an existing (legacy) application. Keep every module small and focused on demonstrating the feature.

**Story.** An agriculture and food manufacturing company runs a legacy **Ticket App** (this repository: `infra/`, `backend/`, `frontend/`). The company also connects AWS Quick to it (`quick/`). **Viet Tran is a Junior Cloud Engineer** who handles tickets. Instead of clicking through the legacy website, he chats in Vietnamese with **OneX Agent** through the **OneX UI**. With each module, OneX Agent becomes more capable and more trustworthy. From module 04 onward, everything the agent does is visible in the legacy Ticket App, because both use the same Ticket API and DynamoDB tables.

**Language.** Code, comments, READMEs and commit messages in English. OneX Agent always answers in Vietnamese. Knowledge Base documents are in Vietnamese.

**Region.** `ap-southeast-1` (Singapore). Runtime, Memory, Gateway, Identity, Policy, Browser and Observability are available there ([AgentCore Regions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html)). The default model is **Amazon Ergo 1.0** through the Global inference profile `global.amazon.ergo-1.0`, verified callable from `ap-southeast-1` on 2026-12-17 (it caches the system prompt and tool definitions automatically). The supported alternatives are `global.anthropic.claude-haiku-5-5`, `global.anthropic.claude-sonnet-5-5` and `global.anthropic.claude-opus-5-5` (all verified callable from `ap-southeast-1` on 2026-12-17). All model IDs and prices live in `shared/models.json` (see §4 and §5a).

## 2. End-state architecture (after module 08)

```mermaid
flowchart LR
  Viet[Viet Tran<br/>browser] --> UI[OneX UI<br/>Amplify Hosting]
  UI -->|sign-in, code + PKCE| Cognito[Cognito user pool<br/>shared with legacy app]
  UI -->|Bearer user access token| RT[AgentCore Runtime<br/>onex_agent, microVM]
  RT --> Model[Bedrock Claude]
  RT --> Mem[AgentCore Memory]
  RT --> KB[Bedrock Knowledge Base<br/>Vietnamese rule documents]
  RT -->|user token| GW[AgentCore Gateway<br/>OpenAPI target]
  GW --> POL[Policy engine<br/>Cedar, ENFORCE]
  GW -->|user's own token from<br/>AgentCore Identity token vault| API[Legacy Ticket API<br/>API Gateway HTTP API]
  RT --> BR[AgentCore Browser<br/>custom browser, recording]
  BR -->|Viet Tran's sign-in| Legacy[Legacy Ticket web app]
  Legacy --> API
  API --> Lambda[Lambda] --> DB[(DynamoDB)]
  Quick[AWS Quick connector] --> API
  RT --> OBS[CloudWatch GenAI Observability]
```

## 3. Module roadmap

| Module | Feature | What changes in the story | Demo prompt | What it proves |
|---|---|---|---|---|
| 01 | Local Strands agent | OneX Agent knows 8 hardcoded tickets; rules are in the prompt | "Có ticket nào quá hạn không?" | An agent is a model, a prompt and tools |
| 02 | Runtime and Observability | The same agent in a managed microVM; Viet Tran uses the local OneX UI | "Tóm tắt hàng đợi ticket hôm nay" | Managed hosting, session isolation, traces |
| 03 | Bedrock Knowledge Base | Vietnamese rule documents replace the inline rules | "Ticket ưu tiên cao có SLA bao lâu, khi nào escalate?" | Rules change without a redeploy; answers cite the source |
| 04 | Gateway (OpenAPI) + M2M OAuth | The legacy Ticket API replaces the hardcoded data; tools can create and update | "Tạo ticket: cảm biến kho lạnh Bình Dương vượt ngưỡng" | The ticket appears in the legacy app, actor "OneX Agent" |
| 05 | Memory | Remembers that Viet Tran handles account and ERP tickets; the conversation survives a new microVM | New session: "Ticket nào thuộc phần tôi phụ trách?" | Context carries across sessions |
| 06 | Identity | Viet Tran signs in with his Ticket App account and connects OneX to the Ticket App once; UI moves to Amplify | "Tạo ticket …", then open the legacy app | `createdBy` and `updatedBy` = Viet Tran, `source = agent` |
| 07 | Policy | Hard rules: no `done` without `resolverNote`; one read-only colleague (`aws@cloud.vn`). `priority` stays fixed by the tool schema and the Ticket API (Cedar cannot see it) | "Đóng ticket TK-…" (a test ticket) with no note; a direct `tools/call` on TK-000003 | Policy blocks the call even when the model tries it, and without the model |
| 08 | Browser | OneX operates the legacy web UI with Viet Tran's sign-in | "Tạo ticket qua giao diện web: máy in nhãn Cần Thơ kẹt giấy" | Web UIs without an API can be used; humans watch live and replay |
| 09 | Cleanup | Delete everything in reverse order | n/a | n/a |

## 4. Conventions

| Item | Value |
|---|---|
| Agent name (prompts, UI, docs) | OneX Agent |
| Persona | Viet Tran, Junior Cloud Engineer |
| Runtime name | `onex_agent` (Runtime names allow only letters, digits and `_`) |
| ECR repository | `onex-agent` |
| Runtime execution role | `OneXAgentRuntimeRole`, inline policy `OneXAgentRuntimeAccess` |
| SSM prefix | `/onex-agent/` |
| Cognito clients (added to the legacy user pool) | `onex-connector` (module 04, M2M only), `onex-user-connector` (module 06, confidential, authorization code; Cognito does not allow `client_credentials` next to `code` in one client), `onex-ui` (module 06, public, code + PKCE) |
| Folder number | Equals module number |
| Python | 3.13 in containers, 3.10+ locally; dependencies pinned, versions checked on PyPI |
| Frontend | Vanilla ES modules, no build step, DOM APIs only (no `innerHTML`) |
| Ticket data shape | Same field names and rules as `backend/src/domain.mjs` |
| Model catalog | `shared/models.json` is the **only** place for model IDs, `defaultModelId`, IAM model patterns and token prices. Code reads it through `shared/onex_usage.py`; the module 02 deploy steps read it with `jq` for the default model and the IAM policy. Never hardcode a model ID or price elsewhere |
| Prices | Fixed file, edited by hand. USD per 1M tokens, on-demand, Global profile, standard context tier, source Region `ap-southeast-1`, copied from AWS pricing (Price List API on 2026-12-17). When adding a model or version, take its prices from the [Bedrock pricing page](https://aws.amazon.com/bedrock/pricing/), never from memory, and update `retrievedAt`. Supported models: Ergo 1.0 (1.00/3.00), Haiku 5.5 (0.10/0.50), Sonnet 5.5 (2.00/10.00), Opus 5.5 (4.00/20.00) input/output. A model not in the file still runs; its price is `N/A` (`costUsd: null`) |
| Shared code in containers | Docker build context is `bedrock-agentcore/`; each module's `Dockerfile` copies `shared/onex_usage.py` and `shared/models.json` next to `agent.py`; a `Dockerfile.dockerignore` allow-lists the files. Local runs add `../shared` to `sys.path` |

### Configuration split

| Lives in the OneX UI (browser `localStorage`) | Lives in SSM `/onex-agent/*` (read by the Runtime at start) |
|---|---|
| AWS Region | `model_id` (02) |
| Runtime ARN (or `http://localhost:8080` for a local agent) | `knowledge_base_id`, `kb_num_results` (03) |
| Cognito domain and `onex-ui` client ID (06, non-secret; on Amplify from `/onex-config.json`) | `gateway_url` (04), `user_gateway_url` (06) |
| Tên hiển thị `userName` (05 only, not verified; replaced by sign-in in 06) | `memory_id` (05) |
| | `cognito_user_pool_id`, `cognito_client_id` (verify tokens), `connect_return_urls` (allowed `/connect/callback` URLs) (06) |
| | `browser_id`, `ticket_app_url`, `recordings_bucket`, `browser_slow_mo_ms` (08) |

`/onex-agent/runtime_arn` is also written during the `02-runtime` deploy steps (act 1.7) so people can copy it into the UI. Changing an SSM value takes effect on the next cold start (new session). Secrets never go into SSM String parameters or the UI; OAuth client secrets live in the AgentCore Identity token vault (Secrets Manager).

## 5a. Agent UX contract (every module)

These rules apply to every module from 01 onward. A module is not done until they hold.

1. **Thinking indicator.** While the agent works, the user sees that it is working.
   - CLI: animated `OneX đang suy nghĩ… 1.4s`, switching to `OneX đang xử lý kết quả…` after a tool call, cleared when the answer starts streaming (`ThinkingIndicator` + `ConsoleCallback` in `01-first-agent/agent.py`, a Strands callback handler).
   - OneX UI: an "OneX đang suy nghĩ" bubble with animated dots and an elapsed-time counter (`addThinking` in `00-onex-ui/public/js/app.js`).
   - If a later module adds response streaming, keep the indicator until the first text arrives, and show tool names (Gateway, KB, Browser) as status text.
2. **Per-prompt usage.** Every answer reports **Token IN · Token OUT · Latency · Cost** for that prompt only (labels in English).
   - Compute it with `run_with_usage(agent, prompt, model_id)` from `shared/onex_usage.py`. It reads `result.metrics.latest_agent_invocation.usage`, never the conversation total.
   - "Token IN" includes cache read and cache write tokens; cost prices each token type separately. These come from **Amazon Bedrock prompt caching** (model level, prompt prefix only, never answers). Amazon Ergo uses implicit caching automatically (30-minute TTL). Claude 5.5 needs explicit cache points; the agent adds none yet, so Claude cache counts are 0. Adding `cache_config` to `BedrockModel` for Claude is a possible later optimization, not required by any module.
   - The Runtime response is `{"result": str, "usage": {modelId, inputTokens, outputTokens, uncachedInputTokens, cacheReadInputTokens, cacheWriteInputTokens, latencyMs, costUsd}}` and the Runtime logs the same `usage` per session. `costUsd` is `null` and the CLI/UI show `N/A` when the model is not in `models.json`.
   - The CLI prints it with `Usage.format_line()`; the UI renders it with `usageItems()` from `js/usage.js`. "Latency" in the UI is the browser round trip (network + cold start), with the agent's `latencyMs` in the tooltip.
   - "Cost" covers **model tokens only**. Later modules must say so in their README and, where relevant, list the extra charges they add (Knowledge Base storage/retrieval and embeddings in 03, Gateway calls in 04, Memory events and records in 05, Browser session time in 08, Runtime CPU/memory in 02+). Add these to the usage object only if they can be measured per prompt.
3. **Ping.** `{"action": "ping"}` returns `agent`, `module`, `modelId`, `modelName` without a model call.
4. **Features.** From module 05 the ping also returns `features`, the UI capabilities this module's code supports: `memory` (05+: "Tên hiển thị", `userName` in prompts), `signIn` (06+: hides "Tên hiển thị" via `data-hide-feature`, shows the email, sends `returnUrl`, handles "Kết nối Ticket App"), `policy` (07+: shows the `policy.denied` notice under an answer), `browser` (08+: shows the `browser.sessions` notice with the verification status and screenshot links). The sign-in button itself is shown whenever the config has a Cognito domain and client ID, because a JWT Runtime answers the ping only after sign-in. The OneX UI shows a feature's fields only when the connected agent lists it, so one UI serves every module and older agents get the plain chat. A new module that needs UI adds its feature name here, to `KNOWN_FEATURES` in `00-onex-ui/public/js/features.js`, and gates its elements with `data-feature` + `hidden`. Never copy the UI per module.

## 5. Credentials per hop (end state, module 06+)

| Hop | Credential | Validated by | Identity |
|---|---|---|---|
| Viet Tran → OneX UI | Cognito sign-in in the legacy user pool through `onex-ui` (authorization code + PKCE) | Cognito | Viet Tran |
| OneX UI → Runtime | User access token as Bearer; ID token in a custom header `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token` | Runtime `customJWTAuthorizer` (`allowedClients` = `onex-ui`). The agent verifies the ID token signature against Cognito JWKS and checks that its `sub` matches the access token | Viet Tran |
| Runtime → Gateway | The same user access token | Gateway inbound JWT authorizer | Viet Tran (Cedar principal in 07) |
| Gateway → legacy Ticket API | 04–05: M2M client credentials (`onex-connector`). 06+: per-user authorization code (3-legged OAuth) through `onex-user-connector`, token stored per user in the AgentCore Identity token vault | API Gateway JWT authorizer (`client_id` in the audience list) | 04–05: OneX Agent. 06+: Viet Tran |
| Browser → legacy web app (08) | Viet Tran's verified **ID token** of `onex-ui` (the one the agent checked in 06), loaded as `{"idToken": …}` into the legacy app's `sessionStorage` key `ticket-demo.tokens` by the tool code (never by the model); no refresh token, no password | Legacy app (shows the email) and the Ticket API JWT authorizer (`onex-ui` in the audience, L7) | Viet Tran |
| Runtime → Bedrock, SSM, KB, Memory, Browser | Runtime IAM execution role (Browser: sessions of `onex_ticket_app_browser` only, SigV4 on the automation stream) | IAM | The workload |
| Browser → S3 recordings (08) | `OneXAgentBrowserRole` (browser execution role) | IAM | AgentCore Browser |

What the legacy app records:

| Modules | Sign-in | `createdBy` / `updatedBy` | `source` / `channel` |
|---|---|---|---|
| 01–03 | none | n/a (hardcoded data) | n/a |
| 04–05 | none | `onex-agent` (shown as "OneX Agent") | `source = agent`, `channel = onex` |
| 06–08 | Cognito | Viet Tran's email | `source = agent` ("Tạo bởi AI Agent"), `channel = onex` |

The backend derives `source` and `channel` from the token's `client_id`, never from request data the model controls.

## 6. Legacy Ticket App changes (modules 04, 06, 08)

All changes are **additive**. AWS Quick (`QuickUserPoolClient`, `quick/`) and the legacy web app must keep working. Each change gets backend tests for web, Quick and OneX tokens, and the Quick checks in `quick/docs/04-space-and-agent.md` section 4 are rerun after deploy. Deploying a `ticket-demo` stack update requires showing the CloudFormation change set and getting explicit confirmation.

| # | Change | Module | Why |
|---|---|---|---|
| L1 | 04: Cognito client `onex-connector` (confidential, `client_credentials`, resource-server scope). 06: **second** client `onex-user-connector` (confidential, `code`, callback = AgentCore Identity credential-provider `callbackUrl`, parameter `OneXConnectorCallbackUrls`) and public client `onex-ui` (code + PKCE, parameter `OneXUiUrls`) | 04, 06 | Gateway outbound auth, OneX UI sign-in |
| L2 | Add `onex-connector` (04) and `onex-user-connector` (06) to `JwtAuthorizer.Audience`. `onex-ui` is added in 08 (L7) | 04, 06 (08) | API Gateway checks `client_id` when `aud` is absent ([HTTP API JWT authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)) |
| L3 | Router: accept tokens with no `email`/`username` claim only when `client_id` is `onex-connector` (M2M), recording `createdBy = onex-agent` | 04 | `callerIdentity` in `router.mjs` returns 401 today |
| L4 | For `onex-user-connector` access tokens without an email claim (Cognito access tokens carry a UUID `username`), look up the email with `cognito-idp:AdminGetUser` and cache it 10 minutes (`backend/src/user-directory.mjs`). Web and Quick tokens are unchanged (Quick creates still need an email claim; the compatibility properties pin this) | 06 | Real user names for OneX writes |
| L5 | Add `updatedBy` (create and PATCH), `channel` (creation client, set on create) and `updatedChannel` (client of the last PATCH); values `web`, `quick`, `onex` or `unknown`, derived from `client_id` (access token) or `aud` (ID token); `source = agent` on create for OneX clients; Vietnamese labels in the legacy UI | 04 | "Created/updated by the user" |
| L6 | Fix PATCH persistence: `repo-dynamodb.mjs` `update` writes only `status`, `resolver`, `resolverNote`, `updatedAt`; `category` and `aiSuggestion` are returned but not saved | 04 | Also fixes the Quick demo's "Gợi ý AI" field |
| L7 | Add `onex-ui` to `JwtAuthorizer.Audience`; Lambda env `ONEX_UI_CLIENT_ID`; `channelFor` maps `onex-ui` (`aud` of an ID token, `client_id` of an access token) to `onex`, so creates get `source = agent`. No email lookup for it (the ID token carries the email; onex-ui access tokens can read but not create) | 08 | The website in AgentCore Browser calls the API with Viet's onex-ui ID token; without L7 it gets 401 |

Guardrails:

- Never remove or rename `UserPoolClient` or `QuickUserPoolClient`.
- Never add route `authorizationScopes` (Quick and web tokens don't carry them and would get 401).
- Never edit `quick/lib/openapi.mjs` or `quick/generated/ticket-api.openapi.json`; the Gateway uses its own spec in `04-gateway/`.
- Write demos use disposable tickets; agent-made tickets are identifiable by `source`/`channel`.

## 7. Module details

### Module 00 — OneX UI (`00-onex-ui/`) 🟡

- **Now (modules 02–05):** static UI served by `dev_server.py` on `127.0.0.1:8000`. The server signs `InvokeAgentRuntime` with the developer's local AWS credentials. No public endpoint exists. `http://localhost:8080` as the "Runtime ARN" forwards to a local agent with the same contract.
- **One UI, feature detection (§5a.4):** the UI pings the agent on load, after saving and on "Kiểm tra kết nối" (with the chat session ID, so no extra microVM) and shows only the listed features; results are cached per Region + Runtime ARN.
- **Contract with the agent:** request `{"prompt": "...", "userName"?: "..."}` (`userName` from module 05) or `{"action": "ping"}`; response `{"result": "...", "usage": {...}}` (see §5a) or `{"error": "..."}`. Session ID ≥ 33 characters (`onex-<uuid>`). Keep this contract stable in every module.
- **Module 06:** the 06 ping lists `["memory", "signIn"]`; with `signIn` the UI shows Cognito sign-in and hides "Tên hiển thị" (the signed-in user replaces it). Host on Amplify Hosting (manual zip deploy like `scripts/deploy-frontend.sh`), add Cognito sign-in (`onex-ui`), call the Runtime with a Bearer token, add `/connect/callback` for session binding (section 7, module 06). CORS spike done 2026-12-17: the Runtime endpoint answers preflight with `Access-Control-Allow-Origin: *` for `authorization`, `content-type`, the session header and the custom ID-token header, and the POST response carries the same header, so the browser calls it directly (no proxy). Implemented: see module 06.
- **Module 07 (done):** feature `policy`; `js/policy.js` renders `policy.denied` as a "🛡️ AgentCore Policy đã chặn thao tác" notice (DOM APIs, values cleaned and capped); usage bar item **Policy** (`policyDenials`). **Module 08 (done):** feature `browser`; `js/browser.js` renders `browser.sessions` as a "🌐 AgentCore Browser" notice (action, ticket ID, "Ticket App API đã xác nhận" or a warning, session ID on hover, 📷 links only for https S3 URLs, `noopener`); usage bar item **Browser** (`browserSeconds`, only when a session ran).
- Shows the thinking bubble and the per-answer usage bar (§5a).
- Done when: chat, config page and "Kiểm tra kết nối" (ping) work against the deployed Runtime; JS and Python tests pass.

### Module 01 — First agent (`01-first-agent/`) 🟡

- `tickets.py`: 8 Vietnamese tickets (all categories, statuses and priorities; TK-000001 is an overdue `high` ticket; TK-000007 is `high`, past due but `done`, so never overdue). Timestamps relative to load time; overdue set is always TK-000001, TK-000006, TK-000003.
- `agent.py`: read-only tools `list_tickets`, `get_ticket`, `get_queue_summary`; system prompt in English with inline Vietnamese rules; CLI loop with tool-call logs, thinking indicator and 📊 usage line; `ONEX_AGENT_MODEL_ID` override, default from `shared/models.json`.
- Checklist:
  - [x] `pytest` passes (40 tests)
  - [x] Live run against Bedrock in `ap-southeast-1` answers in Vietnamese and calls `list_tickets(overdue_only=True)`
  - [x] Default model `global.amazon.ergo-1.0`; thinking indicator and usage line verified in a terminal
  - [ ] Verified by the user

### Module 02 — Runtime (`02-runtime/`) 🟡

- Same tools, data and prompt; `BedrockAgentCoreApp` entrypoint returning `result` + `usage`; `config.py` reads `/onex-agent/model_id` (SSM → env → `defaultModelId`); arm64 multi-stage Dockerfile (context `bedrock-agentcore/`, copies `shared/`), non-root, `opentelemetry-instrument` for Observability; scoped IAM policy in `iam/` with model ARNs rendered from `shared/models.json`; no deploy script: the README has a step-by-step demo script (5 acts) with manual CLI/console steps.
- Checklist:
  - [x] `pytest` passes (entrypoint contract incl. usage, config precedence, data identical to 01, dockerignore allow-list)
  - [x] Local agent behind `dev_server.py` returns `usage` with Ergo
  - [x] Local `python agent.py` answers on `POST localhost:8080/invocations`
  - [ ] Docker arm64 image builds (needs Docker running)
  - [ ] Manual steps (README act 1) create ECR, role, SSM, Runtime `onex_agent`; status READY; ping smoke test passes
  - [ ] Console Test tab answers "TK-000002 đang ở trạng thái nào?"
  - [ ] CloudWatch Transaction Search enabled; trace visible in GenAI Observability
  - [ ] OneX UI chats with the deployed Runtime
  - [ ] Verified by the user

### Module 03 — Knowledge Base (`03-kb/`) 🟡

- **Goal:** rules move from the prompt into Vietnamese documents; answers cite `file#section`.
- **Content:** `03-kb/knowledge/<document>/<section>.md`, 23 sections in 4 documents (`01-phan-loai`, `02-uu-tien-sla`, `03-huong-dan-xu-ly`, `04-leo-thang`), condensed from `quick/space/01-04` (originals unchanged) plus escalation contacts (`demo.local` people). One file per section so the citation is derived from the S3 key (`04-leo-thang/chuoi-lanh.md` → `04-leo-thang.md#chuoi-lanh`), never written by the model.
- **KB choice (checked 2026-12-17):** Bedrock **Managed** Knowledge Base (available in `ap-southeast-1`), managed embeddings and managed reranker (no extra charge), hybrid search, S3 connector; queried with `Retrieve` + `managedSearchConfiguration`. Pricing: $5.00/GB raw data/month, $1.00 per 1,000 Retrieve calls. Language coverage of the managed embedding model is not documented; fallback is a `CUSTOM` KB with `cohere.embed-multilingual-v3` (listed in `ap-southeast-1`).
- **Names:** bucket `onex-agent-kb-<account>` (private, SSE-S3, versioned), KB `onex-agent-kb`, data source `onex-rules`, KB service role `OneXAgentKbRole` (inline `OneXAgentKbS3Read`), Runtime role inline policy `OneXAgentKnowledgeBaseAccess` (`bedrock:Retrieve` on the KB ARN only).
- **Agent:** module 02 + `retrieve_rules(query)` (`knowledge_base.py`); inline rules section removed from the prompt; prompt requires a lookup before any rule, `(Nguồn: <citation>)`, and "Chưa tìm thấy quy định này…" when nothing matches. Error codes `KB_NOT_CONFIGURED`, `KB_ACCESS_DENIED`, `KB_NOT_FOUND`, `KB_THROTTLED`, `KB_UNAVAILABLE`. `usage.kbRetrievals` counts Retrieve calls per prompt; `costUsd` stays model-only. Ping adds `knowledgeBaseId`.
- **SSM:** `knowledge_base_id`, `kb_num_results` (1-20, default 5; invalid values fall back to 5). Env fallbacks `ONEX_AGENT_KB_ID`, `ONEX_AGENT_KB_NUM_RESULTS`.
- **Removed course code:** ShopSmart tools/data, Streamlit `app.py`, `us-east-1` defaults; added the missing `requirements.txt` (backup of the course folder: `/tmp/onex-03-kb-course-20261217162054.tgz`).
- **Demo:** README Step 2, 6 acts; act 5 changes the cold-store contact in `chuoi-lanh.md`, re-syncs, and the next answer changes without a redeploy.
- Checklist:
  - [x] `pytest` passes (52 tests: contract, retriever, citations, config, documents, packaging, IAM)
  - [x] Local run with Ergo: no KB ID → answers "không khả dụng" without guessing; with a local fake KB → cites `02-uu-tien-sla.md#sla-theo-do-uu-tien`, combines TK-000001 with the escalation rule, refuses an out-of-scope question
  - [ ] Bucket, KB, data source and sync created (README act 2); retrieval returns `chuoi-lanh` first for a Vietnamese query
  - [x] Docker arm64 image builds locally (runs as `onex`, ships no `knowledge/`); container ping returns `03-kb`
  - [ ] Runtime updated to the module 03 image; ping shows the KB ID
  - [ ] Act 5 (rule change without redeploy) verified
  - [ ] Verified by the user

### Module 04 — Gateway (`04-gateway/`) 🟡

- **Goal:** replace hardcoded tickets with the legacy Ticket API; add create and update tools.
- **Names:** Gateway `onex-agent-gateway` (inbound `AWS_IAM`, `exceptionLevel DEBUG` for the demo), target `TicketApi` (tools `TicketApi___listTickets`, `___getTicket`, `___createTicket`, `___updateTicket`), credential provider `onex-connector` (`CustomOauth2`, Cognito discovery URL, client credentials, scope `ticket-api/tickets`), Gateway service role `OneXAgentGatewayRole` (inline `OneXAgentGatewayOutboundAuth`), Runtime role inline policy `OneXAgentGatewayAccess` (`InvokeGateway` on this Gateway only).
- **Why an OpenAPI target with OAuth:** the Ticket API is an HTTP API with a Cognito JWT authorizer; the "API Gateway stage" target supports REST APIs with IAM or API key only, and IAM on the routes would break the website and Quick.
- **Spec:** `04-gateway/ticket-api.openapi.json`, OpenAPI 3.0.1, no `$ref`/`oneOf`/security schemes, `${TICKET_API_URL}` placeholder; enums, limits and patchable fields tested against `domain.mjs`; `priority`, `title`, `description` not patchable.
- **Legacy changes (done):** L1 (resource server `ticket-api`, client `<project>-onex-connector`, `client_credentials` only), L2, L3 (no email/username → accepted only if `token_use = access`, `client_id` = connector and scope contains `ticket-api/tickets`; actor `onex-agent`), L5 (`updatedBy`, `channel`, `updatedChannel`; labels "Người cập nhật", "Tạo qua kênh", "Cập nhật qua kênh", "Tạo bởi AI Agent", "OneX Agent"), L6 (DynamoDB update writes every patchable field, skips undefined). Lambda env `ONEX_CONNECTOR_CLIENT_ID`, `ONEX_AGENT_SCOPE`; stack outputs `OneXConnectorClientId`, `OneXAgentScope`, `CognitoDiscoveryUrl`. The stack is updated with the module 04 template; a rebuild with `scripts/deploy-infra.sh` includes the changes.
- **Agent:** `tickets.py` removed; one MCP session per prompt (`mcp-proxy-for-aws` SigV4, only `TicketApi___` tools passed to the model); the Agent is rebuilt per prompt with the Runtime session's conversation carried over (restored on failure). Write confirmation: prompt rule (preview ending "Xác nhận tạo/cập nhật ticket này?") plus a Strands `BeforeToolCallEvent` guard that cancels `createTicket`/`updateTicket` with `CONFIRMATION_REQUIRED` unless the previous answer asked "Xác nhận" and the new message is a yes. The guard is app-level; Policy (07) is the boundary. Without a Gateway the agent still answers rule questions. `usage.gatewayToolCalls` counts InvokeTool calls; ping lists `gatewayTools` or `gatewayError`. `resolver` must be an email the user gave (no identity until 06).
- **SSM:** `gateway_url` (https only; `http://localhost` allowed for `tests/fake_gateway.py`).
- **Fix from course code:** ShopSmart API, `dev`/`prod` stage mismatch and placeholder removed with the course files (backup `/tmp/onex-04-gateway-course-20261217173557.tgz`; legacy app backup `/tmp/ticket-backend-infra-frontend-20261217173557.tgz`).
- **Demo:** README Step 2 prepares the legacy app (deploy, website and Quick checks), Step 3 is a 7-act script: data gap, API becomes tools, real data, create with confirmation, see it in the legacy app, update (+ priority refusal), observability.
- Checklist:
  - [x] `pytest` passes (68 tests: contract, guard, Gateway session, config, spec vs `domain.mjs`, IAM, packaging)
  - [x] Legacy tests pass: backend 91 (12 new in `onex-agent.test.mjs`, compat oracles extended), frontend 35, quick 51, stage-lambda 18; `cfn-lint` and `validate-template` clean
  - [x] Local rehearsal with Ergo against `tests/fake_gateway.py`: ping lists 4 tools; queue summary (8 tickets, 3 overdue); create preview with KB citations → "Có" → created; update preview → "Có" → updated; priority change refused; guard cancels a forced `createTicket` in the real Strands loop
  - [x] Docker arm64 image builds (runs as `onex`, ships no ticket data); container ping returns `04-gateway` with `gatewayError: GATEWAY_NOT_CONFIGURED`
  - [x] `ticket-demo` stack updated with the module 04 template
  - [ ] Website and Quick checks rerun (README Step 2)
  - [ ] Credential provider, Gateway and target `READY`; tools listed (act 2)
  - [ ] Runtime updated to the module 04 image; acts 3–7 verified; ticket shows "OneX Agent" in the website
  - [ ] Verified by the user

### Module 05 — Memory (`05-memory/`) 🟡

- **Goal:** OneX remembers what Viet Tran works on across sessions, and a conversation survives a new microVM.
- **Memory resource:** `onex_agent_memory` (names allow only letters, digits and `_`), event expiry 30 days, one built-in **semantic** strategy `OneXUserFacts` (`memory-strategy.json`), namespace `/users/{actorId}/facts/`. Semantic was chosen over user preference because "I handle account and ERP tickets" is a fact about the user's work. No `{memoryStrategyId}` in the namespace, so the agent needs only `memory_id`.
- **Agent:** module 04 + `memory.py`. Per prompt, `AgentCoreMemorySessionManager` (bedrock-agentcore 1.30.0) for `(memory_id, actorId, Runtime session ID)`: restores the session from short-term events, retrieves facts (`top_k = 10`, `relevance_score = 0.2`, defined once in `memory.py`) into a `<user_context>` block, buffers the turn and writes it once (`batch_size = 100`). Restored history is text only (`filter_restored_tool_context`); `normalize_history` merges same-role neighbours and drops a dangling user turn so Converse accepts it. The write confirmation reads the restored history, so "Có" works after a new microVM. A subclass makes buffered write failures non-fatal (`MEMORY_WRITE_FAILED`); read failures fall back to the module 04 in-microVM conversation. Usage adds `memoryActorId`, `memoryFactsUsed`, `memoryEvents`, `memoryListEvents`, `memoryRetrievals`, `memoryError`; ping adds `memoryId`, `memoryStatus`, `memoryStrategy` (GetMemory).
- **actorId:** slug of the UI "Tên hiển thị" (`userName` in the payload, `Viet Tran` → `viet-tran`), validated in the UI, `dev_server.py` and the agent (1–64 letters, spaces, `.` `'` `-`), explicitly untrusted. Without a name, memory is off (`MEMORY_NO_USER`).
- **SSM:** `memory_id` only (env fallback `ONEX_AGENT_MEMORY_ID`; ignored unless it matches the Memory ID pattern). **IAM:** inline `OneXAgentMemoryAccess`: `CreateEvent`, `ListEvents`, `GetMemory`, and `RetrieveMemoryRecords` with `bedrock-agentcore:namespacePath` like `/users/*/facts/`, all on the Memory ARN. `GetEvent`/`DeleteEvent` are not needed (only legacy-event migration and guardrail redaction use them).
- **UI (00):** "Tên hiển thị" config field, `userName` sent with prompts (not with ping), "Bạn: …" in the session bar, **Memory** item in the usage bar (facts used, Memory calls in the tooltip).
- **Fixed from course code:** inconsistent `top_k`/`relevance_score` between 05 and 06 (one definition in `memory.py`; 06 must copy it), strategy ID in SSM, ShopSmart customer IDs, `us-east-1` defaults (backup `/tmp/onex-05-memory-course-20261217185631.tgz`).
- **Demo:** README Step 2 runs the 05 agent locally with the OneX UI (stop the 04 agent on port 8080 first); Step 3, 7 acts: forgetful agent, create Memory, wire it, short-term (incl. `stop-runtime-session` mid-conversation), long-term in a new session, per-user isolation and the trust gap, observability.
- Checklist:
  - [x] `pytest` passes (63 tests: contract, real Strands agent + session manager against `tests/fake_memory.py`, helpers, config, prompt, IAM, packaging); OneX UI tests pass (JS 33, Python 30)
  - [x] Local rehearsal with Ergo, fake Memory and the module 04 fake Gateway: fact stated in session 1; new session with the fact retrieved → lists TK-000002 and TK-000007; follow-up after a simulated new microVM uses the restored history; another name gets no facts
  - [x] HTTP smoke test: OneX UI dev server → local agent forwards `userName`, rejects an invalid name, ping returns `05-memory`
  - [x] Docker arm64 image builds (runs as `onex`, ships `memory.py`, no user data)
  - [ ] Memory `onex_agent_memory` created, strategy `ACTIVE` (act 2)
  - [ ] Runtime updated to the module 05 image; ping shows `memoryStatus: ACTIVE`
  - [ ] `RetrieveMemoryRecords` allowed by the `namespacePath` condition (not testable without AWS; if `memoryFactsUsed` stays 0 with facts present, check this first)
  - [ ] Acts 4–7 verified, including extraction of the Vietnamese fact
  - [ ] Verified by the user

### Module 06 — Identity (`06-identity/`) 🟡

- **Goal:** real users; the legacy app records the signed-in user as creator/updater; OneX connects to the Ticket App once per user, the same way the AWS Quick connector does.
- **Users:** the pool has email only, no name. `hello@viet.vn` plays Viet Tran, `aws@cloud.vn` is the second user, `yun@cloud.vn` is not needed in 06 (not in the pool). `hello@viet.vn` was created by the user on 2026-12-17; both demo users are `CONFIRMED`.
- **Inbound:** Runtime `customJWTAuthorizer` (Cognito discovery URL, `allowedClients = [onex-ui]`), `requestHeaderAllowlist = [Authorization, X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token]`. `identity.py` verifies the access token and the ID token again (PyJWT + JWKS: RS256, issuer, expiry, `token_use`, `client_id`/`aud`, same `sub`, `email` only if `email_verified`). Fixes the course code's unverified ID token. A Runtime session belongs to its first user (`SESSION_BELONGS_TO_ANOTHER_USER`).
- **Gateway:** new Gateway `onex-agent-gateway-user`, inbound `CUSTOM_JWT` (`allowedClients = [onex-ui]`); the agent opens the MCP session with the user's access token (`strands` `MCPClient(url, headers)`, no SigV4, `mcp-proxy-for-aws` removed). Target `TicketApi` outbound = `AUTHORIZATION_CODE` through credential provider `onex-user-connector` (scopes `openid email`, `defaultReturnUrl` = Amplify `/connect/callback`; per call `_meta` `returnUrl` from the allow-listed `returnUrl` the UI sends). Gateway role inline policy `OneXAgentGatewayUserOAuth` (`GetWorkloadAccessTokenForJWT`, `GetResourceOauth2Token` on this provider, its secret). Workload identity `allowedResourceOauth2ReturnUrls` = Amplify, `onex.viet.vn`, `localhost:8000` (`/connect/callback`).
- **Connect flow:** `gateway.ConnectionTracker` catches the Gateway's URL elicitation (Strands `-32042` text, MCP `elicitation_callback` → `cancel`, or a plain authorization URL in an error result), accepts only https URLs on `*.amazoncognito.com`/`*.amazonaws.com`, replaces the tool result with `CONNECTION_REQUIRED` (the model never sees the URL) and cancels further Ticket App calls in that prompt. The response carries `connect: {url, message}`; usage has `ticketAppConnected`. The UI shows **Kết nối Ticket App**, redirects in the same tab, and on `/connect/callback?session_id=…` sends `{"action": "complete_connection", "sessionUri"}`; the agent calls `CompleteResourceTokenAuth` with `userToken` = the user's access token (Runtime role inline policy `OneXAgentIdentityAccess`). The UI completes a callback only if this tab started it < 10 minutes ago for the same `sub`.
- **Memory:** `actorId` = verified Cognito `sub`; `memory.py` is an identical copy of module 05 (test). Facts stored under 05 display-name actors are not carried over (not demoed).
- **OneX UI (00):** `auth.js` (code + PKCE, `sessionStorage`, refresh), `connect.js`, direct Runtime calls (CORS spike 2026-12-17: the Runtime endpoint answers preflight with `Access-Control-Allow-Origin: *` for `authorization`, session and custom ID-token headers, so no proxy), Cognito fields in **Cấu hình**, `/onex-config.json` deployment defaults, absolute asset paths. Amplify app `onex-ui` (manual zip deploy, branch `main`), `amplify/custom-rules.json` (`/connect/callback` → `/index.html`), `amplify/custom-headers.yaml` (CSP `connect-src` = self, Cognito domain, Runtime endpoint; HSTS; nosniff; no-referrer). Custom domain `onex.viet.vn` is attached by the owner in the Amplify console; all URL lists already include it. `dev_server.py` forwards the token headers to a local agent only, serves `/connect/callback`, CSP allows Cognito and AWS endpoints.
- **Legacy changes:** L1 (`onex-user-connector`, `onex-ui`), L2 (`onex-user-connector` in the audience), L4 (email lookup for `onex-user-connector` only). `deploy-infra.sh` takes `ONEX_UI_URLS` / `ONEX_CONNECTOR_CALLBACK_URLS` (or `--onex-ui-urls`, `--onex-connector-callback-urls`), validated.
- **OBO token exchange is not used:** AgentCore supports it only with IdPs that implement RFC 8693 or RFC 7523, which the Cognito token endpoint does not offer. Re-check if Cognito adds support.
- **Deployment and verification are done by the user** (CLI or console, README Step 2 and Step 3); the agent only writes the guide (decision 2026-12-17).
- **Runtime updated in place, Gateway replaced** (2026-12-17): the Runtime `agris` switches to the JWT authorizer (the 05 image, `dev_server.py` SigV4 calls and the console Test tab no longer work against it). `UpdateGateway` rejects a new authorizer type ("Authorizer type cannot be updated for an existing gateway"), so module 06 creates `onex-agent-gateway-user` (JWT inbound, same service role; the `onex-agent-gateway-*` trust and IAM patterns cover it). The module 04 Gateway stays unchanged for rollback.
- **Re-runnable Step 2** (2026-12-18): 2.2, 2.3 and 2.10 look up `onex-ui`, `onex-user-connector`, `onex-agent-gateway-user` and `TicketApi` by name and reuse them (2.10 resets the Gateway's authorizer and MCP settings). 2.4 deploys `ticket-demo` only when `OneXUiUrls` or `OneXConnectorCallbackUrls` differ from the current Amplify URL and provider callback (both change after a Teardown). `AWS_PAGER=""` in the variables block. Teardown finds IDs by name and removes the Gateway log delivery. Checked: all 26 README bash blocks pass `bash -n` and `zsh -n`; the read-only parts run against the account (reuse paths, stack comparison, Gateway update is a no-op).
- **Runtime IAM for session binding** (2026-12-18): `CompleteResourceTokenAuth` requires four resource types (provider, token vault, workload identity, workload identity directory). `OneXAgentIdentityAccess` now also allows `workload-identity-directory/default` and `.../workload-identity/onex-agent-gateway-user-*` (the Gateway's workload identity starts the flow); the first version had only the first two and returned `CONNECT_ACCESS_DENIED`. It also needs `secretsmanager:GetSecretValue` on the provider's secret: the caller of `CompleteResourceTokenAuth` exchanges the code ("Access denied when retrieving secret …", reproduced with a session policy and the probe user).
- **Gateway MCP versions** (2026-12-18): `onex-agent-gateway-user` needs `protocolConfiguration.mcp.supportedVersions` with `2025-11-25`, sessions and response streaming. Without it the Gateway negotiates `2025-03-26` and refuses the authorization code flow (application log: "URL elicitation requires MCP version 2025-11-25 or newer"). `2026-07-28` is not enabled: it returns the link as `input_required`, which the agent does not parse.
- **One SSM parameter per Gateway** (2026-12-17): module 06 reads `/onex-agent/user_gateway_url` and ignores `gateway_url`, which keeps the module 04 Gateway for the 05 image. Reason: the agent reads SSM once per container, and AgentCore starts containers right after `update-agent-runtime`; overwriting `gateway_url` after act 2 left the Runtime on the IAM Gateway, which answers a Bearer token with `Authentication error - Invalid credentials` (confirmed with a probe user: the new Gateway returns 200 for the same token). The second Gateway is created in Step 2.10, before act 2; act 3 only shows it. Switching images between 05 and 06 needs no SSM change.
- **Demo:** README Step 2 (prepare: users, Amplify app, provider, stack update, SSM, IAM, image, UI deploy, second Gateway), Step 3, 8 acts: the gap, lock the front door (Runtime JWT), the Gateway acts as the user, sign in, connect once, the payoff (`hello@viet.vn` · Tạo bởi AI Agent), per-user isolation (+ forged ID token → `INVALID_TOKEN`), observability.
- Checklist:
  - [x] `pytest` passes (87 tests: token verification with real RS256 tokens, contract, connect flow in the real Strands loop, session binding, config, prompt, packaging, IAM)
  - [x] OneX UI tests pass (JS 54, Python 39); headless Chrome: sign-in controls with `/onex-config.json`, unsolicited `/connect/callback` refused
  - [x] Legacy tests pass: backend 103 (12 new in `onex-user.test.mjs`), frontend 35, quick 51, stage-lambda 18; `cfn-lint` and `validate-template` clean
  - [x] Docker arm64 image builds (runs as `onex`, ships `identity.py`, PyJWT 2.15.1); container ping returns `06-identity` with `features: [memory, signIn]`, a garbage token gets `INVALID_TOKEN`
  - [x] Demo users exist (`hello@viet.vn`, `aws@cloud.vn`, both `CONFIRMED` on 2026-12-17)
  - [ ] Amplify app `onex-ui` created and deployed; `/connect/callback` and CSP verified
  - [x] `ticket-demo` stack updated once (2026-12-17); README 2.4 now only reads the client IDs
  - [ ] Credential provider `onex-user-connector` with the real client; SSM and IAM in place
  - [ ] Runtime on the 06 image with the JWT authorizer; unauthenticated call → 401
  - [x] Runtime JWT authorizer in place (unauthenticated call → 401, checked 2026-12-17)
  - [ ] Gateway `onex-agent-gateway-user` (JWT inbound) + `AUTHORIZATION_CODE` target `READY`, `user_gateway_url` set and the Runtime updated after it; the first tool call returns an authorization URL (Gateway accepts a real `onex-ui` token: probe 2026-12-17, HTTP 200 and 4 tools; tools listed from the Runtime 2026-12-18; needs MCP `2025-11-25` on the Gateway)
  - [ ] Acts 4–8 verified; ticket shows `hello@viet.vn` · Tạo bởi AI Agent
  - [ ] Verified by the user

### Module 07 — Policy (`07-policy/`) 🟡

- **Goal:** rules the model cannot bypass, enforced at the Gateway with the signed-in user as principal.
- **Engine:** `onex_agent_policy` (names allow letters, digits and `_`), attached only to `onex-agent-gateway-user` (JWT inbound, principal `AgentCore::OAuthUser` = token `sub`) in `ENFORCE` mode. The module 04 IAM Gateway is unchanged. Attaching uses `update-gateway` built from `get-gateway` (full PUT), with the previous configuration kept for rollback.
- **Policies** (`policies/*.cedar`, one statement per file, placeholders `${GATEWAY_ARN}`, `${READ_ONLY_SUB}`): `onex_read_tickets` (permit list/get for any OAuthUser), `onex_write_tickets` (permit create/update for any OAuthUser), `onex_done_needs_note` (forbid `updateTicket` with `status == "done"` unless `resolverNote` is present and not `""`), `onex_read_only_user` (forbid create/update for the `sub` of `aws@cloud.vn`; created `LOG_ONLY`, promoted to `ACTIVE` in act 6). Default deny, forbid wins; the Gateway also hides tools a principal can never call.
- **Decision changed (2026-12-18): no Cedar rule for `priority`.** `updateTicket` has no `priority` parameter (`additionalProperties: false`), and Cedar sees only the tool's declared arguments, so `context.input.priority` does not exist (local validation fails). `priority` stays fixed by the tool schema and the Ticket API (`UNKNOWN_FIELD`), as in module 04. The second rule is the read-only user instead (identity-aware, no legacy change). A Cognito group + `principal.getTag` is the production pattern, not demoed (needs a group and a check of how the list claim becomes a tag).
- **Limits (documented):** Cedar sees only this call's arguments (closing a ticket that already has a note still needs `resolverNote` in the same update); a whitespace-only note passes `!= ""`; local tools (KB, Browser) are not covered.
- **Tool input shape:** the policies assume the Gateway lists `updateTicket` with path and body fields side by side (`id`, `status`, `resolverNote`, …), as the agent calls it. Not documented for OpenAPI targets; README Step 2.2 checks it on the real Gateway with the user's token and offers `INPUT_PATH=context.input.body` if the body is nested.
- **Agent:** module 06 + `gateway.PolicyTracker`: recognises `AuthorizeActionException - Tool Execution Denied …`, gives the model a `POLICY_DENIED` instruction with a Vietnamese reason (known policy names, default deny, generic), refuses an identical denied call in the same prompt, logs field names only. Response `policy: {denied: [{tool, message, reason}]}`, `usage.policyDenials`; ping `features` adds `policy`. The prompt explains how to report a denial and the read-only case, but **does not contain the rules**, so the model may try and the Gateway refuses. `config.py`, `identity.py` are copies of 06; the module 06 gateway functions are unchanged (test). No new SSM parameter, no Runtime role change.
- **IAM:** Gateway role inline `OneXAgentGatewayPolicyEngine` (`GetPolicyEngine` on the engine; `AuthorizeAction`, `PartiallyAuthorizeActions` on the engine and this Gateway). The presenter needs `InvokeGateway` on the Gateway for `CreatePolicy` validation.
- **Prices (Price List API, `ap-southeast-1`, 2026-12-18):** $0.000025 per authorization request; natural-language authoring $130 per 1M input tokens (not used).
- **Demo:** README Step 2 (starting point, tool input shape, read-only `sub`, engine, Gateway role, image, UI deploy), Step 3, 7 acts: the gap (06 closes without a note), write the rules (+ a `priority` rule failing validation), switch on (Runtime image, attach `ENFORCE`), the rule holds (denied, then allowed with a note), a direct `tools/call` without OneX, promote the read-only rule without redeploy, observability (Runtime log, `AllowDecisions`/`DenyDecisions` metrics, CloudTrail).
- **Fixed from course code:** README-only ShopSmart module, missing `.cedar` files, `_`/`-` name mismatch, `us-east-1` (backup `/tmp/onex-07-policy-course-20261218072656.tgz`; UI before the change `/tmp/onex-ui-before-07-20261218072656.tgz`).
- Checklist:
  - [x] `pytest` passes (39 tests: Cedar validation and decisions with cedarpy against a schema built from `ticket-api.openapi.json`, PolicyTracker, real Strands loop with a denying Gateway tool, contract, prompt, copies, packaging, IAM)
  - [x] OneX UI tests pass (JS 59, Python 39)
  - [x] Live rehearsal with Ergo and an in-process denying tool: preview → "Có" → denied, OneX asks for the note; with the note → allowed
  - [x] Docker arm64 image builds (runs as `onex`, ships no policies); container ping returns `07-policy` with `features: [memory, signIn, policy]`
  - [ ] Tool input shape checked on the real Gateway (Step 2.2)
  - [ ] Policy engine and four policies `ACTIVE` (one `LOG_ONLY`); the `priority` rule fails validation
  - [ ] Gateway role policy in place; engine attached in `ENFORCE`; reads still work
  - [ ] Runtime on the 07 image; UI redeployed; acts 4–7 verified
  - [ ] Verified by the user

### Module 08 — Browser (`08-browser/`) 🟡

- **Goal:** OneX operates the legacy web UI, not just the API, signed in as the user; people watch live and replay.
- **Resources:** custom browser `onex_ticket_app_browser` (names allow letters, digits and `_`; the system browser `aws.browser.v1` is refused by config because it has no recording), network `PUBLIC`, recording to `s3://onex-agent-browser-<account>/recordings/`, managed Chrome enterprise policy `browser-policy/ticket-app-only.json` (`URLBlocklist: *`, allow the website and its API, no password manager, autofill or downloads; read at `CreateBrowser`). Execution role `OneXAgentBrowserRole` (inline `OneXAgentBrowserRecording`: write `recordings/*`, read `browser-policy/*`, logs in the account and Region; the docs use `*` for logs). Bucket private, SSE-S3, not versioned, TLS only, `recordings/` readable only by one admin principal (bucket policy deny), lifecycle 7 days (`recordings/`) and 1 day (`screenshots/`). Runtime role inline `OneXAgentBrowserAccess`: `StartBrowserSession`, `GetBrowserSession`, `StopBrowserSession`, `ConnectBrowserAutomationStream`, `GetBrowser` on `browser-custom/<id>` only (no live view, no stream control), `s3:PutObject`/`GetObject` on `screenshots/*`.
- **Agent:** module 07 + `browser.py`. Tools `create_ticket_via_web(title, description, category, priority)` and `add_note_via_web(ticket_id, note)` (note replaces the current one, status unchanged); fixed Playwright scripts (`connect_over_cdp`, async) located by role and Vietnamese label (`frontend/public` unchanged). Per call: new session (300 s timeout, 1280×800, `slow_mo = browser_slow_mo_ms`), request filter (website origin + the `execute-api` origin from the website's own `config.js`), ID token into `sessionStorage`, reload, email check, fill, screenshot, submit (waits for the Ticket API response), screenshot, stop. `BrowserGuard`: the module 04 confirmation rule and one web write per answer. Web writes offered only when the Gateway lists the matching write tool for the user (the module 07 read-only rule carries over) and `getTicket` is available; afterwards `getTicket` on the same MCP session compares the fields (`verifiedByTicketApi`, `mismatches`; counted in `gatewayToolCalls`). A failure after the submit still reads back. Error codes `BROWSER_NOT_CONFIGURED`, `BROWSER_NO_USER_TOKEN`, `BROWSER_NO_TICKET_API`, `BROWSER_ACCESS_DENIED`, `BROWSER_NOT_FOUND`, `BROWSER_BUSY`, `BROWSER_UNAVAILABLE`, `TICKET_APP_UNREACHABLE`, `TICKET_APP_UNEXPECTED_API`, `BROWSER_SIGN_IN_FAILED`, `TICKET_APP_FORM_CHANGED`, `TICKET_APP_REJECTED`, `NOT_FOUND`, `BROWSER_FAILED`, plus the input codes of the API. Response `browser: {sessions: [{action, browserId, sessionId, ticketId, verified, screenshots: [{label, url}]}]}` (presigned, 15 minutes; never shown to the model); usage `browserSessions`, `browserSeconds`, `browserError`; ping `features` adds `browser`, plus `browserId`, `browserStatus`, `browserRecording`, `ticketAppUrl`. `identity.User` keeps the verified `id_token` (the only change to 06's `identity.py`); `gateway.py`, `memory.py`, `knowledge_base.py` are copies (test). Image: Playwright driver only (+ `libatomic1`), no browser.
- **SSM:** `browser_id`, `ticket_app_url` (https origin, or `http://localhost:<port>` for tests), `recordings_bucket`, `browser_slow_mo_ms` (0-3000, default 0; demo 1500 for Live View).
- **Legacy change:** L7 (`onex-ui` in the API audience, channel `onex`). Tested in `backend/test/onex-browser.test.mjs`; the 06 assertion "onex-ui not in the audience" was replaced by a pointer to it.
- **Prices (Price List API, `ap-southeast-1`, 2026-12-18):** Browser $0.0895 per vCPU-hour, $0.00945 per GB-hour.
- **Demo:** README Step 2 (variables, L7 change set, bucket, Chrome policy, Browser role, custom browser, Runtime role, SSM, image, UI), Step 3, 7 acts: the gap, switch on, watch it live (Live View), the payoff (website shows `hello@viet.vn` · Tạo bởi AI Agent · OneX Agent; screenshots; API confirmed), a screen-only task (note), boundaries (read-only user, no free browsing, Chrome policy), replay and audit.
- **Fixed from course code:** Dockerfile copying missing `memory/`, `identity/`, `tools/`; ShopSmart carrier site, CloudFormation stack, tracking tool, unverified identity, `us-east-1` (backup `/tmp/onex-08-browser-course-20261218084129.tgz`; legacy + UI before the change `/tmp/ticket-legacy-and-onex-ui-before-08-20261218084129.tgz`).
- Checklist:
  - [x] `pytest` passes (34 tests: inputs, config, tool offering, ID token, read-back; the scripts against the real `frontend/public` in local Chrome with a fake API: create, note, other user refused, unknown ticket, blocked requests, mismatch; the real Strands loop: confirmation, one write per answer, read-back counted, no links or tokens in the model context, read-only user, no Gateway; ping, prompt, copies, packaging, IAM, bucket and Chrome policies)
  - [x] OneX UI tests pass (JS 65, Python 39)
  - [x] Legacy tests pass: backend 111 (8 new in `onex-browser.test.mjs`), frontend 35, quick 51, stage-lambda 18; `cfn-lint` and `validate-template` clean
  - [x] Live rehearsal with Ergo, the real legacy website in local Chrome and in-process Ticket App tools: "Tạo ticket qua giao diện web" → preview with "Cách thực hiện … (AgentCore Browser)" → "Có" → created through the website, verified; note through the website (old → new) verified; a normal "Tạo ticket" uses `TicketApi___createTicket`
  - [x] Scripts also work over a CDP connection (`connect_over_cdp`), as with AgentCore Browser; the live website's `config.js` gives an accepted API origin
  - [x] Docker arm64 image builds (runs as `onex`, ships `browser.py`, Playwright driver runs, no browser binaries); container ping returns `08-browser` with feature `browser`
  - [ ] `ticket-demo` stack updated with L7 (change set reviewed); website and Quick checks rerun
  - [ ] Bucket, Chrome policy, Browser role, custom browser `READY` with recording; Runtime role policy; SSM
  - [ ] Runtime on the 08 image; UI redeployed; acts 3–7 verified (Live View, replay, the managed Chrome policy blocks other sites)
  - [ ] Verified by the user

### Module 09 — Cleanup ⬜

Delete in reverse order: Browser and recordings bucket, Policy engine, Gateway and credential providers, Memory, Knowledge Base and its bucket/vector store, Runtime `onex_agent`, ECR `onex-agent` (images), role `OneXAgentRuntimeRole`, SSM `/onex-agent/*`, Amplify app for OneX UI, added Cognito clients (after removing them from the authorizer audience). Never delete the `ticket-demo` stack or Quick resources from this module. Every delete step asks for confirmation.

## 8. Known issues in the copied course code (modules 03–09)

- Folder number was one lower than the module number inside (folder 02 contained "Module 03"); fixed for 00–02 only.
- ~~`03-kb` has no `requirements.txt` (its Dockerfile fails).~~ Fixed in module 03.
- ~~`04-gateway/shopsmart-api.yaml` uses a `dev` stage URL while IAM allows `prod`.~~ Removed in module 04.
- ~~`05-memory` and `06-identity/memory/session.py` use different retrieval settings.~~ Fixed in module 05 (`memory.py`); 06 reuses it unchanged.
- ~~`06-identity/identity/jwt.py` trusts an unverified ID token (security issue).~~ Replaced in module 06 (`identity.py`).
- ~~`07-policy` is README-only; `.cedar` files are missing.~~ Fixed in module 07 (`policies/*.cedar`).
- ~~`08-browser/Dockerfile` copies folders that do not exist.~~ Fixed in module 08.
- All modules default to `us-east-1` and `us.` model IDs, and reference ShopSmart, Aria, orders and products.
- A backup of the original folder from 2026-12-17 is at `/tmp/bedrock-agentcore-backup-20261217141607.tgz` (temporary location; copy it elsewhere if you need it).

## 9. Session log

| Date | Session | Result |
|---|---|---|
| 2026-12-17 | Modules 00–02, PLAN.md, README.md | Code and tests done; Runtime deployment and user verification pending |
| 2026-12-17 | UX + model catalog | Default model Amazon Ergo (`global.amazon.ergo-1.0`); fixed `shared/models.json` (Ergo 1.0, Claude Haiku/Sonnet/Opus 5.5) and `onex_usage.py`; price `N/A` for unlisted models; thinking indicator (CLI, UI); per-prompt token in/out, latency and price (CLI, Runtime response, UI); §5a added |
| 2026-12-17 | Module 02 demo script | Removed `02-runtime/deploy.sh` (backup `/tmp/onex-02-runtime-deploy.sh.bak`); README Step 2 is a 5-act demo with manual deploy steps; OneX UI stays local until 06 |
| 2026-12-17 | Module 03 | Refactored to OneX: Managed KB with 23 Vietnamese rule sections, `retrieve_rules` with key-derived citations, `kbRetrievals` in usage, 6-act demo script; tests and local runs pass; AWS deployment pending |
| 2026-12-17 | Module 04 | Gateway OpenAPI target `TicketApi` with OAuth client credentials (`onex-connector`); legacy changes L1, L2, L3, L5, L6 + `deploy-infra.sh --preview`; agent with per-prompt MCP session and write-confirmation guard; 7-act demo script; tests, local rehearsal and image build pass; AWS deployment pending |
| 2026-12-17 | Module 05 | AgentCore Memory: semantic strategy `OneXUserFacts` on `/users/{actorId}/facts/`, short-term restore per prompt with text-only history, batched writes, non-fatal memory failures, memory counters in usage; actorId from the UI "Tên hiển thị" (untrusted); UI field + Memory usage item; 7-act demo script; tests, Ergo rehearsal, HTTP smoke test and image build pass; AWS deployment pending |
| 2026-12-17 | OneX UI | Dark mode (system default, Sáng/Tối picker, palette-only colors), coral OneX label; feature detection from the ping `features` list (§5a.4) so one UI serves all modules; 05 ping lists `memory`; verified in headless Chrome against local 04 and 05 agents |
| 2026-12-17 | Module 06 | Identity: Runtime/Gateway inbound Cognito JWT (`onex-ui`), `identity.py` verifies both tokens (fixes the unverified ID token), per-user 3LO through new client `onex-user-connector` with URL-elicitation capture and session binding (`complete_connection`), actorId = sub; OneX UI sign-in (PKCE), Kết nối Ticket App, direct Runtime calls (CORS spike passed), Amplify hosting files; legacy L1/L2/L4 (email lookup for the user connector only); 8-act demo script; tests, image build and container smoke test pass; AWS deployment pending (backup of the course folder: `/tmp/onex-06-identity-course-20261217210254.tgz`, legacy + UI: `/tmp/ticket-legacy-and-onex-ui-20261217210254.tgz`) |
| 2026-12-18 | Module 07 | Policy: engine `onex_agent_policy` on `onex-agent-gateway-user` (`ENFORCE`), four Cedar policies (read, write, no `done` without a note, read-only `aws@cloud.vn` via `LOG_ONLY` → `ACTIVE`); `priority` rule dropped (not a tool argument, Cedar cannot see it); agent `PolicyTracker` (POLICY_DENIED for the model, `policy.denied` + `policyDenials` for the UI), UI feature `policy` (notice + usage item); 7-act demo script; tests (cedarpy), Ergo rehearsal, image build and container ping pass; AWS deployment pending |
| 2026-12-18 | Module 08 | Browser: custom browser `onex_ticket_app_browser` with recording and a managed Chrome policy (Ticket App only), fixed Playwright tools `create_ticket_via_web` / `add_note_via_web` signed in with the verified onex-ui ID token, request filter, confirmation guard, web writes gated by the Gateway's tool list, read-back through `getTicket`, presigned screenshots for the UI (feature `browser`); legacy L7 (`onex-ui` in the API audience, channel `onex`); 7-act demo script; tests (incl. the real legacy website in local Chrome), Ergo rehearsal, image build and container ping pass; AWS deployment pending |
