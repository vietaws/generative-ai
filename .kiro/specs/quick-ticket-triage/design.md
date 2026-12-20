# Design Document

## Overview

This feature lets AWS Quick triage tickets in the existing Ticket_System. Quick calls the Ticket_API through an OpenAPI connector that signs users in with Cognito (OAuth 2.0 authorization code grant). An AI step in a Quick Flow proposes a category, a resolution note and a status. A person reviews the proposal on Quick's confirmation form and approves it (optionally edited) or denies it. Only an approved action writes to the ticket.

The design has two parts:

1. **Additive backend and infrastructure changes** (`backend/`, `infra/`, `scripts/`, `frontend/`):
   - The Lambda accepts Cognito access tokens. It uses `email ?? username` as the caller identity and still requires `email` for create.
   - `PATCH` also accepts `category` and `aiSuggestion`.
   - `GET /tickets` accepts optional `status` and `limit` query parameters.
   - The stack adds a Cognito prefix domain (classic hosted UI), a confidential Quick_Client and a redirect URL parameter, and adds the Quick_Client to the authorizer audience.
   - The Web_App shows `aiSuggestion` read-only.
2. **Quick demo artifacts** in the new top-level `quick/` folder: an OpenAPI spec generator with a validator, helper scripts, runbooks, prompts and the Rules_Space files for three demo phases (manual flow, scheduled routine, agent with a Space).

Key decisions:

| Decision | Choice | Reason |
|---|---|---|
| Quick building block | Quick Flow for triage; custom agent only in Phase 3 | A flow fixes the steps and always pauses before the write; an agent decides its own steps |
| Connector type | OpenAPI connector | The API is REST; no MCP server needed |
| Auth | Custom OAuth app, authorization code, Cognito classic hosted UI | Quick supports OAuth 2.0 but not Cognito `USER_PASSWORD_AUTH`; each user signs in as themselves; Lite plan supports the classic hosted UI |
| Missing `email` in access tokens | Lambda falls back to `username` for read and update; create still needs `email` | No Cognito plan upgrade, no new IAM permission, no extra latency; the connector never creates tickets |
| Reviewer email | Flow input `reviewerEmail`, written to `resolver` | Access tokens do not carry email; the reviewer sees and can edit it on the form |
| Category change | `PATCH` accepts `category` | Triage must correct the category; the Web_App does not send it, so its behavior is unchanged |
| AI output storage | New `aiSuggestion` field, 0–4000 chars | Keeps the AI reasoning separate from the human `resolverNote` |
| "Review" state | No new status; review is the flow's **Needs input** pause | Keeps the status enum and the Web_App unchanged |
| List size | Optional `status` and `limit` on `GET /tickets` | Quick keeps at most 20,000 characters per step output; an agent step only gets a preview of larger output |
| Quick account Region | Any; one shared Quick_Client with a list of redirect URLs | The API and Cognito endpoints are public HTTPS; only the redirect URL differs per Quick account |
| Spec generation | Node.js script plus a validator test in `quick/` | Quick rejects arrays, composition keywords and missing descriptions; the test catches this before import |
| Runtime Quick secret self-service (`quick-connector-setup`) | One exception to Requirement 14.2: only `cognito-idp:DescribeUserPoolClient` on the Ticket_System user pool | The authenticated setup endpoint retrieves the shared secret at runtime without placing it in Lambda environment, stack outputs or deployment artifacts |

## Architecture

```mermaid
flowchart LR
  subgraph QA[Quick account, any Region]
    F[Triage_Flow / Triage_Routine]
    AG[Triage_Agent]
    SP[Rules_Space]
    CN[Ticket_Connector<br/>OpenAPI + Custom OAuth app]
    TV[(Quick token vault)]
  end
  subgraph AWS[Ticket_System stack, ap-southeast-1]
    HD[Cognito_Domain<br/>classic hosted UI]
    QC[Quick_Client<br/>secret, code flow]
    WC[Web_Client<br/>unchanged]
    API[HTTP API<br/>JWT authorizer<br/>audience: Web_Client, Quick_Client]
    L[Lambda router<br/>identity = email ?? username]
    T[(Tickets)]
  end
  WA[Web_App] -->|ID token| API
  WA --> WC
  F --> CN
  AG --> CN
  F --> SP
  AG --> SP
  CN -->|one-time pop-up sign-in| HD
  HD --- QC
  HD -->|code -> access + refresh token| TV
  CN -->|Bearer access token| API
  API --> L --> T
```

### Sequence: one-time connector sign-in

```mermaid
sequenceDiagram
  participant U as Quick user
  participant Q as AWS Quick
  participant H as Cognito_Domain
  participant A as Ticket_API
  U->>Q: Sign in (connector page or flow "Needs input")
  Q->>H: pop-up /oauth2/authorize?response_type=code&client_id=Quick_Client&redirect_uri=...
  U->>H: email + password
  H-->>Q: redirect_uri?code=...
  Q->>H: POST /oauth2/token (code, client secret)
  H-->>Q: access token (60 min), refresh token (30 days)
  Q->>Q: store in token vault
  Q->>A: GET /tickets/{id} (Bearer access token)
  A->>A: authorizer: iss ok, no aud, client_id = Quick_Client
  A-->>Q: 200 ticket
```

### Sequence: Phase 1 triage run

```mermaid
sequenceDiagram
  participant R as Reviewer
  participant F as Triage_Flow
  participant A as Ticket_API
  R->>F: Run (ticketId, reviewerEmail)
  F->>A: getTicket
  alt 404
    A-->>F: NOT_FOUND
    F-->>R: "Ticket not found", stop
  else 200
    A-->>F: ticket
    F->>F: agent step: category, resolverNote (vi), aiSuggestion, status<br/>validations
    F-->>R: Needs input: updateTicket form (editable)
    alt approve (maybe edited)
      F->>A: PATCH {status, category, resolver, resolverNote, aiSuggestion}
      A-->>F: 200 updated ticket
    else deny
      F-->>R: no change
    end
  end
```

### Sequence: register a new Quick account

```mermaid
sequenceDiagram
  participant O as Demo owner
  participant Q as New Quick account
  participant S as add-redirect-url.sh
  participant D as deploy-infra.sh
  participant C as CloudFormation
  O->>Q: start Custom OAuth app connector, copy Redirect URL
  O->>S: add-redirect-url.sh <url>
  S->>C: describe-stacks (current QuickRedirectUrls)
  S->>S: validate + merge (node redirect-urls.mjs)
  S->>D: --quick-redirect-urls <merged>
  D->>C: deploy (QuickRedirectUrls=<merged>)
  O->>Q: fill form from show-oauth-config.sh, sign in
```

## Components and Interfaces

### Backend: `backend/src/domain.mjs` (changed)

```js
export const LIMITS = Object.freeze({ title: 200, description: 5000, resolverNote: 2000, aiSuggestion: 4000 });
export const LIST_LIMIT_MAX = 100;
// PATCH_FIELDS becomes ['status', 'resolver', 'resolverNote', 'category', 'aiSuggestion']

export function validatePatch(input)          // adds category (INVALID_ENUM) and aiSuggestion (TOO_LONG)
export function buildNewTicket({ ... })       // also sets aiSuggestion: ''
export function withComputed(ticket, now)     // also sets aiSuggestion: ticket.aiSuggestion ?? ''
export function validateListQuery(query)      // { ok: true, value: { status?, limit? } } | { ok: false, error, field }
export function filterTickets(sorted, { status, limit }) // pure; filter by status, then slice(0, limit)
```

- `validatePatch` keeps every existing check and error code. A non-string `aiSuggestion` returns `TOO_LONG` with `field: 'aiSuggestion'`, the same rule the existing code uses for `resolverNote`.
- `applyPatch` needs no change. It already spreads only validated fields and keeps the `resolvedAt` logic.
- `validateListQuery(query)`:
  - `query` is `event.queryStringParameters`, which can be `undefined`.
  - `status` must be in `STATUSES`, otherwise `INVALID_ENUM`/`status`.
  - `limit` must be a string matching `^[1-9][0-9]{0,2}$` and be at most 100, otherwise `INVALID_LIMIT`/`limit`. Check the type before applying the regular expression so a numeric value cannot pass through coercion.
  - Unknown keys are ignored.

### Backend: `backend/src/router.mjs` (changed)

```js
function callerIdentity(event) // { email: string|null, subject: string } | null
```

- `email` is the `email` claim when it is a non-empty string. `subject` is `email ?? username`, again only when non-empty.
- If the result is `null`, the router returns 401 `UNAUTHORIZED`. This is the same as today for a request with no usable claims.
- `GET /tickets`: validate the query, then `filterTickets(sortByCreatedDesc(list), query)`, then map with `withComputed`. Without query parameters the output is identical to today's.
- `POST /tickets`: if `identity.email` is `null`, return 401 before parsing the body or reserving a counter value. `createdBy` stays `identity.email`.
- `GET /tickets/{id}` and `PATCH /tickets/{id}` work with any identity.
- `console.error` keeps logging only the error, never tokens or claims.

### Infrastructure: `infra/template.yaml` (changed)

New parameter:

```yaml
QuickRedirectUrls:
  Type: CommaDelimitedList
  Default: https://localhost/quick-placeholder
  Description: OAuth redirect URLs copied from each Quick account's Custom OAuth app form
```

New and changed resources:

| Resource | Type | Key properties |
|---|---|---|
| `UserPoolDomain` | `AWS::Cognito::UserPoolDomain` | `Domain: !Sub '${ProjectName}-${AWS::AccountId}'` (pattern `^[a-z0-9](?:[a-z0-9\-]{0,61}[a-z0-9])?$`, max 63; ProjectName ≤ 32 so the result ≤ 45), `ManagedLoginVersion: 1`, `UserPoolId` |
| `QuickUserPoolClient` | `AWS::Cognito::UserPoolClient` | `ClientName: ${ProjectName}-quick`, `GenerateSecret: true`, `AllowedOAuthFlowsUserPoolClient: true`, `AllowedOAuthFlows: [code]`, `AllowedOAuthScopes: [openid, email, profile]`, `SupportedIdentityProviders: [COGNITO]`, `CallbackURLs: !Ref QuickRedirectUrls`, `LogoutURLs: !Ref QuickRedirectUrls`, `ExplicitAuthFlows: [ALLOW_REFRESH_TOKEN_AUTH]`, `PreventUserExistenceErrors: ENABLED`, `AccessTokenValidity: 60`, `IdTokenValidity: 60`, `RefreshTokenValidity: 30`, `TokenValidityUnits: {AccessToken: minutes, IdToken: minutes, RefreshToken: days}`, `EnableTokenRevocation: true` |
| `JwtAuthorizer` (changed) | `AWS::ApiGatewayV2::Authorizer` | `Audience: [!Ref UserPoolClient, !Ref QuickUserPoolClient]` |
| `UserPoolClient` | unchanged | — |

New outputs (none contains a secret):

| Output | Value |
|---|---|
| `CognitoDomainUrl` | `https://${UserPoolDomain}.auth.${AWS::Region}.amazoncognito.com` |
| `OAuthAuthorizeUrl` | `${CognitoDomainUrl}/oauth2/authorize` |
| `OAuthTokenUrl` | `${CognitoDomainUrl}/oauth2/token` |
| `QuickClientId` | `!Ref QuickUserPoolClient` |
| `QuickRedirectUrls` | `!Join [',', !Ref QuickRedirectUrls]` |

Notes:
- Cognito rejects prefix domains that contain reserved words such as `aws`, `amazon` or `cognito`. The default stack name `ticket-demo` is safe. The Deploy_Script fails early with a clear message if the derived prefix contains one of these words.
- Adding `QuickUserPoolClient` to the audience also lets access tokens from the Web_Client through the authorizer (their `client_id` is the Web_Client ID). These belong to the same signed-in users, and Requirement 14.1 keeps all users equal, so this is acceptable.
- Secret rotation: during implementation, check the current Cognito docs for app client secret rotation. If Cognito doesn't support it for this client, rotate by changing the `QuickUserPoolClient` logical ID (this creates a new client and ID) and updating every connector. Write the chosen procedure in `quick/docs/01-connector.md`.
- The `quick-connector-setup` feature is the sole exception to Requirement 14.2: `TicketsFunctionRole` gains only `cognito-idp:DescribeUserPoolClient` on `!GetAtt UserPool.Arn`. Its authenticated `GET /quick/config/secret` endpoint uses this permission at runtime and is the sole self-service path for retrieving the Quick_Client secret. Requirement 5.7 remains in force: the secret must not appear in stack outputs, generated files, logs or committed files.

### Scripts: `scripts/deploy-infra.sh` (changed)

- Parse `--quick-redirect-urls <csv>` from `COMMON_REMAINING_ARGS`; otherwise read `QUICK_REDIRECT_URLS`. Fail on any other unknown argument, as today.
- When a value is given, add `QuickRedirectUrls=<csv>` to `--parameter-overrides`. When no value is given, leave the parameter out. On an existing stack, `aws cloudformation deploy` keeps the previous value of any parameter that isn't overridden, and the implementation must confirm this in the current CLI docs. On a new stack the template default applies.
- Validate the prefix domain (reserved words, length) before deploying.
- `frontend/public/config.js` generation stays unchanged. The Web_App doesn't need the new outputs.

### Web_App: `frontend/public/js/app.js`, `i18n.js` (changed)

- `renderDetail` adds `detailItem(TEXT.fields.aiSuggestion, ticket.aiSuggestion || TEXT.list.noSuggestion, true)`, using the existing text-only `detailItem` helper.
- `i18n.js` adds `fields.aiSuggestion: 'Gợi ý AI'` and `list.noSuggestion: 'Chưa có gợi ý'`.
- The PATCH bodies the Web_App sends are unchanged.

### Quick folder layout (new)

```
quick/
  README.md                       # architecture, prerequisites, run order, demo script
  package.json                    # "type": "module", "test": "node --test", engines node >=26
  .gitignore                      # generated/, node_modules/
  lib/
    openapi.mjs                   # buildOpenApi(outputs) -> object (pure)
    openapi-rules.mjs             # validateQuickOpenApi(spec) -> string[] violations (pure)
    redirect-urls.mjs             # validateRedirectUrl(url), mergeRedirectUrls(current, added) (pure) + CLI
  scripts/
    build-openapi.mjs             # reads stack outputs via aws CLI, writes generated/ticket-api.openapi.json, runs validator
    show-oauth-config.sh          # prints connector form values; reads the secret on demand only
    add-redirect-url.sh           # validate + merge + call scripts/deploy-infra.sh
    oauth-check.sh                # manual check: print authorize URL, exchange a pasted code, call GET /tickets?limit=1
  test/
    openapi.test.mjs
    openapi.property.test.mjs
    redirect-urls.test.mjs
    redirect-urls.property.test.mjs
    rules-consistency.test.mjs    # rule files mention every enum value and the SLA hours
  docs/
    01-connector.md               # create, authorize, approvals, sharing, rotation, troubleshooting
    02-flow-manual.md             # Phase 1
    03-routine.md                 # Phase 2
    04-space-and-agent.md         # Phase 3
    demo-script.md                # 15-minute live demo walkthrough
  prompts/
    flow-create.md                # chat prompt that creates the Triage_Flow
    flow-agent-step.md            # agent-step instructions + validation rules
    flow-batch-mode.md            # chat prompt for Phase 2 change
    flow-use-space.md             # chat prompt for Phase 3 change
    agent-instructions.md         # Triage_Agent instructions, welcome message, starter prompts
  space/
    01-category-guide.md
    02-priority-sla-rules.md
    03-resolution-playbook.md
    04-escalation-rules.md
  generated/                      # git-ignored output
```

The shell scripts in `quick/scripts/` source `scripts/lib/common.sh` for `--stack-name`, `--region`, `log`, `fail` and `stack_output`, so they share the defaults the existing scripts use. Their tests use `fast-check`, added as a dev dependency in `quick/package.json`.

### `quick/lib/openapi.mjs`

`buildOpenApi({ apiUrl, authorizeUrl, tokenUrl })` returns:

- `openapi: '3.0.3'`, `info` (title "Ticket API", version, description), `servers: [{ url: apiUrl }]`.
- `components.securitySchemes.cognito`: `type: oauth2`, `flows.authorizationCode` with `authorizationUrl`, `tokenUrl`, and `scopes` for `openid`, `email` and `profile`, each with a description. A top-level `security: [{ cognito: ['openid', 'email', 'profile'] }]`.
- Operations:

| operationId | Method and path | Parameters | Notes |
|---|---|---|---|
| `listTickets` | `GET /tickets` | query `status` (enum), `limit` (integer 1–100) | Description tells callers to use `status=open&limit=10` for triage. Response: `type: object` with one property `items` that has a description ("newest-first list of ticket objects with the fields returned by getTicket") and no `type`, so no array type appears. |
| `getTicket` | `GET /tickets/{id}` | path `id` (pattern `^TK-\d{6,}$`) | Response: flat ticket object |
| `updateTicket` | `PATCH /tickets/{id}` | path `id`; JSON body | `x-amzn-operation-type: write`; flat body properties with `x-amzn-form-display-name` labels "Status", "Category", "Resolver email", "Resolution note (Vietnamese)", "AI suggestion" |

- Every description is self-contained and refers to other operations by `operationId`.
- Schemas are written inline. No `$ref` is used, so the spec can't contain circular references.

Risk and fallback: Quick doesn't support array types, and the real list response has `items: Ticket[]`. If the Quick import rejects the untyped `items` property or the connector fails to parse the response at run time, the fallback is to describe the whole `listTickets` 200 response as `type: object` with only a description, and keep `limit` small. Task 14 records which option worked in `quick/docs/01-connector.md`.

### `quick/lib/openapi-rules.mjs`

`validateQuickOpenApi(spec)` returns a list of violation strings. An empty list means the spec is valid. The checks are:

1. `openapi` matches `^3\.\d+\.\d+$`; `info`, `servers` and `paths` are present.
2. There are 1–100 operations.
3. Every path matches `^/[^/]*(/[^/]*)*$`.
4. Every `operationId` matches `^[a-zA-Z0-9_ ]{1,256}$` and is unique.
5. Every operation and parameter has a description of 1–5000 characters.
6. Every request and response content type is `application/json`.
7. No node anywhere has `type: 'array'`, and no key is `allOf`, `oneOf`, `anyOf`, `not` or `$ref`.
8. The serialized size is at most 1,048,576 bytes.
9. If security schemes exist, each is `oauth2` with an `authorizationCode` or `clientCredentials` flow and the required URLs and scopes, or `apiKey`.
10. `updateTicket` has `x-amzn-operation-type: 'write'`, and each of the five request-body properties `status`, `category`, `resolver`, `resolverNote` and `aiSuggestion` has a non-empty string `x-amzn-form-display-name` label.

### `quick/lib/redirect-urls.mjs`

```js
export const PLACEHOLDER = 'https://localhost/quick-placeholder';
export function validateRedirectUrl(url)          // { ok: true } | { ok: false, reason }
export function mergeRedirectUrls(current, added) // string[]
```

- `validateRedirectUrl`: the value is a string; it starts with `https://`; it parses with `new URL`; it has no comma or whitespace; it is at most 1024 characters.
- `mergeRedirectUrls`: concatenate `current` and `added` in order, keep the first occurrence of each URL, remove `PLACEHOLDER` when any other URL remains, and return `[PLACEHOLDER]` if the result would be empty.
- CLI mode (`node lib/redirect-urls.mjs merge <currentCsv> <url>`) prints the merged CSV, or exits with code 2 and prints the reason.

### `quick/scripts/show-oauth-config.sh`

- Prints Client ID, Domain URL, Authorization URL, Token URL and the registered Redirect URLs from the stack outputs.
- Prints the client secret from `aws cognito-idp describe-user-pool-client --query UserPoolClient.ClientSecret` only when `--show-secret` is given. It never writes the secret to a file and never passes it to `set -x`.

### `quick/scripts/oauth-check.sh` (manual verification)

1. Print the authorize URL, using the first registered redirect URL and `scope=openid+email+profile`.
2. The user signs in in a browser and pastes the `code` from the address bar. If the redirect is the placeholder, the page fails to load, but the code is still visible in the address bar.
3. Exchange the code at the token URL with HTTP Basic client authentication. The secret is read the same way `show-oauth-config.sh` reads it.
4. Call `GET /tickets?limit=1` and print the status code only. Never print tokens.

### Quick runbooks and prompts (content design)

**Ticket_Connector (`docs/01-connector.md`)**
1. Run `npm --prefix quick run build:openapi` to build the spec.
2. In Quick, go to **Customize** → **Connectors** → **Create** → **Cloud connector** → **OpenAPI Specification** and import `generated/ticket-api.openapi.json`.
3. Choose **Custom OAuth app** and copy the Redirect URL shown on the form.
4. Run `quick/scripts/add-redirect-url.sh <url>`.
5. Fill in the form from `show-oauth-config.sh --show-secret`.
6. Sign in through the pop-up.
7. Review the actions, then **Create and continue**, then share the connector with the demo users.
8. Set `updateTicket` to always require approval, and make sure Smart Approvals doesn't auto-approve it.
9. Use **Test action APIs** on `listTickets` and `getTicket`.

The runbook also covers:
- Explanation: the author fills in the form once; each user signs in through the pop-up once; tokens refresh until the 30-day refresh token expires, then the user chooses **Re-Connect**.
- Troubleshooting: `redirect_mismatch` (URL not registered or mistyped), 401 (stale token, or the authorizer audience is missing the Quick_Client), spec validation errors (run the `quick` tests), and an expired sign-in on a routine.
- Data note: ticket data leaves ap-southeast-1 when the Quick account is in another Region. This is fine for seed data only.
- Shared-secret note and the rotation procedure.

**Phase 1 (`docs/02-flow-manual.md`, `prompts/flow-create.md`, `prompts/flow-agent-step.md`)**

The flow-creation prompt describes:
- inputs `ticketId` and `reviewerEmail`;
- step 1: `getTicket`; stop with a clear message on 404;
- step 2, an agent step: classify and suggest;
- step 3: `updateTicket` with approval.

The agent-step instructions cover:
- the category definitions, the same as `space/01-category-guide.md`, inlined so Phase 1 works without the Space;
- output fields: `category`, `status` (`done` when the fix is a known standard procedure, otherwise `in-progress`), `resolver = @reviewerEmail`, `resolverNote` (Vietnamese, at most 2000 characters, actionable steps), and `aiSuggestion` (English, at most 4000 characters, with the format below);
- "never invent facts not in the ticket".

The `aiSuggestion` format:

```
Category: <value> (was <old>) | Confidence: high|medium|low
Reasoning: <1-3 sentences>
Rule: <file#section or "built-in guide">
```

Validations (agent step):
- "category is one of technical, business, account, leave, device"
- "resolverNote is Vietnamese and at most 2000 characters"
- "aiSuggestion follows the format and is at most 4000 characters"
- Max retries: 2.

Capabilities: only the Ticket_Connector. No web search.

Test cases:
1. Approve with an edited note, then check the Web_App.
2. Deny, then check that the ticket is unchanged.
3. Run on `TK-999999` and expect the not-found message with no write.
4. Run on a ticket whose seeded category is wrong and check that the category is corrected.

**Phase 2 (`docs/03-routine.md`, `prompts/flow-batch-mode.md`)**
- Batch mode: if `ticketId` is empty, call `listTickets` with `status=open&limit=10`, then run a loop with concurrency 1 over the tickets, applying steps 2–3 to each.
- Republish the flow.
- Routine: open the flow's **Routines** tab and choose a daily time in the owner's time zone. Turn **Manual input** off and describe the input as "leave ticketId empty; reviewerEmail = <owner email>". Under **Uses**, set `updateTicket` to require approval.
- Test: trigger the routine once, check that Mission Control shows up to 10 **Needs input** items, approve 2, and check that the rest stay `open`.
- Notes: the routine uses the owner's connector sign-in; runs count toward agent hours.

**Phase 3 (`docs/04-space-and-agent.md`, `prompts/flow-use-space.md`, `prompts/agent-instructions.md`)**
- Create the Space "Ticket Resolution Rules" and upload `space/*.md`.
- Flow change: add the Space to the agent step's Capabilities, require the `Rule:` line to cite `file#section`, and republish.
- Agent: **Customize** → **Agents** → **Create** → **From chat**, using the prompt from `agent-instructions.md`.
  - Instructions: role, use the Space first, read operations freely, always use `updateTicket` with approval, answer in the user's language, ticket notes in Vietnamese.
  - Capabilities: the Rules_Space and the Ticket_Connector. No web search.
  - Welcome message and starter prompts: "Which high-priority tickets are overdue?", "Triage TK-000042", "Summarize open device tickets".
  - Test, then publish.
- Test: change one playbook step in `03-resolution-playbook.md`, re-upload it, and check that the next triage note reflects the change.

**Rules_Space content (`space/`)**
- `01-category-guide.md`: one section per category, each with a definition, typical signals in Vietnamese, and counter-examples.
- `02-priority-sla-rules.md`: SLA high 4 h, medium 24 h, low 72 h; overdue definition; when to recommend a priority change. The note says the API cannot change priority.
- `03-resolution-playbook.md`: one section per category with 3–5 standard steps and a Vietnamese note template, written for the demo company (agriculture and food manufacturing).
- `04-escalation-rules.md`: when to set `in-progress` instead of `done` (for example food safety, cold-chain alarms, or a high-priority ticket that is already overdue).

**Demo script (`docs/demo-script.md`)**: a 15-minute walkthrough covering setup, Phase 1 live, Phase 2 results in Mission Control, Phase 3 agent chat, and the result in the Web_App.

## Data Models

### Tickets table item (changed)

The `ticket-management-demo` data model gains one attribute:

| Attribute | Type | Required | Notes |
|---|---|---|---|
| `aiSuggestion` | S | no (stored), yes (API response) | 0–4000 chars; `''` on create; returned as `''` when missing on old items |

`category` is now mutable through `PATCH`. No migration is needed: old items without `aiSuggestion` are normalized on read, and the Seed_Script keeps writing items without the attribute.

### PATCH body (changed)

| Field | Type | Rule |
|---|---|---|
| `status` | string | `open` \| `in-progress` \| `done` (unchanged) |
| `resolver` | string | email or `''` (unchanged) |
| `resolverNote` | string | ≤ 2000 chars (unchanged) |
| `category` | string | `technical` \| `business` \| `account` \| `leave` \| `device` (new) |
| `aiSuggestion` | string | ≤ 4000 chars (new) |

### GET /tickets query (new, optional)

| Parameter | Rule | Error |
|---|---|---|
| `status` | one of `STATUSES` | 400 `INVALID_ENUM`, `field: status` |
| `limit` | `^[1-9][0-9]{0,2}$` and ≤ 100 | 400 `INVALID_LIMIT`, `field: limit` |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

All property tests use `fast-check` with at least 100 runs each.

### Property 1: Caller identity resolution

*For any* claims object, `callerIdentity` returns `email` equal to the `email` claim when it is a non-empty string (otherwise `null`), returns `subject` equal to `email ?? username` when one of them is a non-empty string, and returns `null` exactly when neither is a non-empty string.

**Validates: Requirements 2.1, 2.2**

### Property 2: Create requires email

*For any* valid create body and any claims object without a non-empty `email` claim, `POST /tickets` returns 401 `UNAUTHORIZED` and the counter is not reserved; with a non-empty `email` claim, the created ticket has `createdBy` equal to that email.

**Validates: Requirements 2.4, 2.5, 1.2**

### Property 3: Patch validation accepts exactly valid input

*For any* input object, `validatePatch` returns `ok: true` if and only if it is a non-empty plain object whose keys are all in `status`, `resolver`, `resolverNote`, `category`, `aiSuggestion` and each present value satisfies its rule; on failure the error code and field match the first violated rule.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 4: Patch preserves immutable and untouched fields

*For any* ticket and any valid patch, `applyPatch` returns a ticket whose `ticketId`, `title`, `description`, `priority`, `createdAt`, `dueAt`, `createdBy` and `source` equal the original, whose `category` and `aiSuggestion` equal the original whenever the patch omits them, whose `updatedAt` equals `now`, and the original object is unchanged.

**Validates: Requirements 3.5, 3.6, 3.9**

### Property 5: Legacy patch equivalence

*For any* ticket and any valid patch that uses only `status`, `resolver` and `resolverNote`, the result of `applyPatch` equals `{ ...ticket, ...patch, updatedAt: now }` with the original `resolvedAt` rules applied, which is the behavior of the previous implementation; in particular `category` and `aiSuggestion` are unchanged.

**Validates: Requirements 1.1, 1.2**

### Property 6: AI suggestion normalization

*For any* stored ticket, `withComputed(ticket, now).aiSuggestion` equals `ticket.aiSuggestion` when it is a string and `''` otherwise; every other field is unchanged.

**Validates: Requirements 3.7, 3.8, 1.3**

### Property 7: List filtering

*For any* list of tickets and any valid query, `filterTickets(sortByCreatedDesc(list), query)` equals the newest-first list restricted to `query.status` (when given) and truncated to `query.limit` (when given); with an empty query it equals the full sorted list.

**Validates: Requirements 4.1, 4.2, 4.6, 1.4**

### Property 8: List query validation

*For any* query object, `validateListQuery` returns `ok: true` if and only if `status` is absent or in `STATUSES` and `limit` is absent or a decimal string from 1 to 100; unknown keys never cause an error.

**Validates: Requirements 4.3, 4.4, 4.5**

### Property 9: Redirect URL merge

*For any* list of valid current URLs and any valid added URLs, `mergeRedirectUrls` returns a non-empty list without duplicates that keeps the first-seen order, contains every input URL other than the placeholder, contains the placeholder only when no other URL exists, and is idempotent (`merge(merge(a, b), b) = merge(a, b)`).

**Validates: Requirements 6.4**

### Property 10: Redirect URL validation

*For any* string, `validateRedirectUrl` returns `ok: true` if and only if it starts with `https://`, parses as a URL, has no comma or whitespace, and is at most 1024 characters.

**Validates: Requirements 6.5, 14.5**

### Property 11: Generated spec satisfies Quick rules

*For any* valid HTTPS `apiUrl`, `authorizeUrl` and `tokenUrl`, `validateQuickOpenApi(buildOpenApi(...))` returns no violations, and the spec contains exactly the operations `listTickets`, `getTicket` and `updateTicket`.

**Validates: Requirements 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 6.6**

### Property 12: Validator detects forbidden constructs

*For any* valid spec mutated by inserting one forbidden construct (an `array` type, a composition keyword, `$ref`, a missing description, an invalid operation ID, a non-JSON content type, a missing or invalid `x-amzn-operation-type`, or a missing or empty `x-amzn-form-display-name`) at a random location, `validateQuickOpenApi` returns at least one violation.

**Validates: Requirements 7.8**

## Error Handling

| Situation | Behavior |
|---|---|
| Token valid, no `email` and no `username` claim | 401 `UNAUTHORIZED` (unchanged) |
| Access token on `POST /tickets` | 401 `UNAUTHORIZED`, no counter reservation |
| Invalid `category` or `aiSuggestion` in PATCH | 400 `INVALID_ENUM` / `TOO_LONG` with `field` |
| Invalid `status` / `limit` query | 400 `INVALID_ENUM` / `INVALID_LIMIT` with `field` |
| Token from an unknown client | 401 from the authorizer (Lambda not called) |
| Redirect URL not registered | Cognito `redirect_mismatch` error in the pop-up; runbook troubleshooting |
| `add-redirect-url.sh` invalid URL | Exit non-zero with the reason; no deployment |
| `build-openapi.mjs` validator violation | Print every violation; exit non-zero; do not write the file |
| Stack output missing | `stack_output` fails with the existing message |
| Agent step output fails validation | Quick retries up to Max retries, then fails the step; run shows the reason |
| Reviewer denies `updateTicket` | No write; flow ends that ticket |
| Routine owner's sign-in expired | Run fails; owner re-connects; documented |

## Testing Strategy

- **Backend unit and property tests** (`backend/test`, `node --test`, `fast-check`):
  - Update Property 6 and Property 8 of the old spec to the new patch rules.
  - Add tests for Properties 1–8 of this spec.
  - Add router unit tests for each case:
    - a `username`-only token on GET list, GET by ID and PATCH gives 200;
    - a `username`-only token on POST gives 401 with the counter not called;
    - empty claims give 401;
    - an ID-token request gives a response identical to before;
    - query validation errors;
    - an old item without `aiSuggestion` is returned with `''`.
- **Quick folder tests** (`quick/test`): Properties 9–12; unit tests for each validator rule with one example each; `rules-consistency.test.mjs` checks that the rule files name all five categories and the SLA hours 4, 24 and 72.
- **Frontend tests** (`frontend/test`): extend `i18n.test.mjs` for the two new labels and `security.test.mjs` to check that `aiSuggestion` is rendered through the text-only `detailItem` path, never through `innerHTML`. Check that an empty or missing `aiSuggestion` shows `Chưa có gợi ý`.
- **Seed tests** (`scripts/seed/test`): run unchanged; seeded items without `aiSuggestion` are covered by Property 6.
- **Template checks**: `cfn-lint infra/template.yaml` and `aws cloudformation validate-template`.
- **Shell**: `shellcheck` on the new and changed scripts.
- **AWS checkpoints** (need user confirmation):
  - deploy, then run the existing Smoke_Test unchanged;
  - run `oauth-check.sh` and expect 200;
  - check the Web_App sign-in, list and update by hand.
- **Quick checkpoints** (manual, in the Quick console): connector **Test action APIs**, then the Phase 1, Phase 2 and Phase 3 test cases from the runbooks.
