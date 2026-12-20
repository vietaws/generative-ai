# Design Document

## Overview

The Ticket_System is a serverless demo in ap-southeast-1 with a Vietnamese web interface for an agriculture and food manufacturing company. It has four parts:

1. **Backend**: an API Gateway HTTP API with a Cognito JWT authorizer, one Lambda function (`nodejs26.x`, arm64) that routes requests, and two DynamoDB tables (`Tickets`, `Counters`).
2. **Auth**: a Cognito user pool that uses email as the username, with a public app client. The browser calls the Cognito JSON API directly with `fetch`, so no SDK or library is needed.
3. **Frontend**: vanilla HTML/CSS/JS ES modules in `frontend/public`, published to Amplify Hosting with manual zip deployment.
4. **Scripts**: `deploy-infra.sh`, `smoke-test.sh`, `seed-tickets.sh`, `deploy-frontend.sh` and `destroy.sh`.

Note: `.kiro/specs/quick-ticket-triage` extends this design with the AWS Quick integration. The data model, PATCH body, `GET /tickets` query parameters and Properties 6 and 8 below include that extension.

Key decisions:

| Decision | Choice | Reason |
|---|---|---|
| API type | HTTP API (API Gateway v2) | Built-in JWT authorizer for Cognito, built-in CORS, smaller template than REST API |
| Overdue handling | Computed `isOverdue` on read | Always accurate, no scheduler, status keeps showing real progress |
| Ticket ID | `TK-000123` from atomic counter | Readable in a demo; `UpdateItem ADD` makes reservation atomic for both API and seed |
| Counter location | Separate `Counters` table | Keeps the counter item out of the ticket Scan |
| Seeding | Local Node.js script writing directly to DynamoDB | Simple, no user account needed, repeatable |
| Roles | All signed-in users are equal | Simplest demo; no Cognito groups |
| Lambda dependencies | Use the AWS SDK v3 included in the runtime | Zip contains only source files; acceptable for a demo |
| Tests | `node:test` + `fast-check` for property tests | Built-in runner; property tests cover the domain rules |

Verified references:
- HTTP API JWT authorizer and claims in `event.requestContext.authorizer.jwt.claims`: https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html
- Lambda runtimes (`nodejs26.x` deprecation April 30, 2029): https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html
- Amplify manual deployment (`create-deployment` returns `zipUploadUrl`): https://docs.aws.amazon.com/cli/latest/reference/amplify/create-deployment.html

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    WA[Web_App<br/>vanilla JS, lang=vi]
  end
  AMP[Amplify Hosting<br/>app + main branch]
  COG[Cognito User Pool<br/>email username<br/>public app client]
  API[HTTP API<br/>JWT authorizer<br/>CORS + throttling]
  L[Lambda nodejs26.x arm64<br/>router + domain]
  T[(Tickets table<br/>PK ticketId)]
  C[(Counters table<br/>PK name)]
  CW[CloudWatch Logs<br/>7-day retention]

  WA -->|static files| AMP
  WA -->|SignUp / ConfirmSignUp / InitiateAuth| COG
  WA -->|Bearer ID token| API
  API -->|payload v2.0| L
  L --> T
  L --> C
  L --> CW

  subgraph Local machine
    DEP[deploy-infra.sh]
    SEED[seed-tickets.sh -> seed.mjs]
    FE[deploy-frontend.sh]
    SMK[smoke-test.sh]
    DES[destroy.sh]
  end
  DEP -->|package + deploy| CFN[CloudFormation stack]
  DEP -->|writes| CFG[frontend/public/config.js]
  SEED -->|reserve N IDs| C
  SEED -->|BatchWrite <=25| T
  FE -->|create-deployment, upload, start-deployment| AMP
  SMK --> COG
  SMK --> API
  DES --> CFN
```

### Sequence: sign-in and list tickets

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web_App
  participant C as Cognito
  participant A as HTTP API
  participant L as Lambda
  participant D as DynamoDB
  U->>W: email + password
  W->>C: InitiateAuth (USER_PASSWORD_AUTH)
  C-->>W: IdToken, AccessToken, RefreshToken
  W->>W: store tokens in sessionStorage
  W->>A: GET /tickets (Authorization: Bearer IdToken)
  A->>A: validate JWT (iss, aud, exp)
  A->>L: event with jwt.claims.email
  L->>D: Scan (all pages)
  D-->>L: items
  L-->>A: 200 sorted tickets + isOverdue
  A-->>W: JSON
  W->>U: render list (vi-VN)
```

### Sequence: create ticket

```mermaid
sequenceDiagram
  participant W as Web_App
  participant L as Lambda
  participant C as Counters
  participant T as Tickets
  W->>L: POST /tickets {title, description, category, priority}
  L->>L: validateCreate
  alt invalid
    L-->>W: 400 {error, field}
  else valid
    L->>C: UpdateItem ADD seq 1 (UPDATED_NEW)
    C-->>L: seq = N
    L->>L: buildNewTicket(TK-N, status=open, source=manual)
    L->>T: PutItem (attribute_not_exists(ticketId))
    L-->>W: 201 ticket + isOverdue
  end
```

### Sequence: seed run

```mermaid
sequenceDiagram
  participant S as seed-tickets.sh
  participant N as seed.mjs
  participant CF as CloudFormation
  participant C as Counters
  participant T as Tickets
  S->>CF: describe-stacks (outputs)
  S->>N: node seed.mjs --tickets-table --counters-table --region --count 30
  N->>N: generateTickets(30, {now, rng, templates})
  N->>C: UpdateItem ADD seq 30 -> last = M
  N->>N: assign IDs TK-(M-29)..TK-M
  loop chunks of 25
    N->>T: BatchWriteItem
    T-->>N: UnprocessedItems (retry with backoff)
  end
  N-->>S: summary by status and category
```

## Components and Interfaces

### Project layout

```
README.md
infra/
  template.yaml
backend/
  package.json            # type: module, test script; devDependencies: fast-check, @aws-sdk/client-dynamodb, @aws-sdk/lib-dynamodb (tests only; Lambda uses the runtime SDK)
  src/
    index.mjs             # Lambda handler: wires DynamoDB repos into router
    router.mjs            # routeKey -> handler, HTTP responses
    domain.mjs            # enums, SLA, IDs, validation, patch rules (pure)
    repo.mjs              # repository interfaces + in-memory implementations
    repo-dynamodb.mjs     # DynamoDB implementations
  test/
    domain.test.mjs
    domain.property.test.mjs
    router.test.mjs
    repo.test.mjs
frontend/
  .gitignore              # public/config.js, node_modules
  package.json            # test script only, devDependencies: fast-check
  public/
    index.html
    styles.css
    config.js             # generated by deploy-infra.sh
    js/
      app.js              # views, events, state
      api.js              # Ticket_API client with 401 refresh-and-retry
      auth.js             # Cognito JSON API client + token storage
      i18n.js             # Vietnamese strings and error mapping
      format.js           # date and remaining-time formatting (pure)
      filter.js           # client-side filtering (pure)
      dom.js              # safe element helpers (textContent only)
  test/
    i18n.test.mjs
    format.test.mjs
    filter.test.mjs
scripts/
  deploy-infra.sh
  smoke-test.sh
  seed-tickets.sh
  deploy-frontend.sh
  destroy.sh
  lib/common.sh           # arg parsing, stack output lookup, logging
  seed/
    package.json          # deps: @aws-sdk/client-dynamodb, @aws-sdk/lib-dynamodb; dev: fast-check
    seed.mjs              # CLI: args, ID reservation, batch writer
    generator.mjs         # pure ticket generator
    batch.mjs             # chunking + retry with backoff
    templates.vi.json     # Vietnamese templates and slot values
    test/
      generator.test.mjs
      generator.property.test.mjs
      batch.test.mjs
```

### Domain module (`backend/src/domain.mjs`)

Pure functions with no AWS imports. The Lambda imports it directly; the Seed_Script imports it with the relative path `../../backend/src/domain.mjs`, so SLA rules, enums and ID format are defined once.

```js
export const CATEGORIES = ['technical', 'business', 'account', 'leave', 'device'];
export const PRIORITIES = ['low', 'medium', 'high'];
export const STATUSES   = ['open', 'in-progress', 'done'];
export const SLA_HOURS  = Object.freeze({ high: 4, medium: 24, low: 72 });
export const LIMITS     = Object.freeze({ title: 200, description: 5000, resolverNote: 2000 });

export function formatTicketId(seq)            // 123 -> 'TK-000123'; seq must be a positive integer
export function parseTicketId(id)              // 'TK-000123' -> 123, or null if invalid
export function computeDueAt(createdAtIso, priority) // ISO string
export function isOverdue(ticket, now)         // status !== 'done' && now > Date.parse(ticket.dueAt)
export function withComputed(ticket, now)      // returns { ...ticket, isOverdue }
export function validateCreate(input)         // { ok: true, value } | { ok: false, error, field }
export function validatePatch(input)          // { ok: true, value } | { ok: false, error, field }
export function buildNewTicket({ seq, input, createdBy, now, source }) // full Ticket, status 'open'
export function applyPatch(ticket, patch, now) // new Ticket object; never mutates input
export function isValidEmail(value)
export function sortByCreatedDesc(tickets)
```

Validation error codes (returned as `error`):

| Code | When |
|---|---|
| `INVALID_JSON` | Body is not valid JSON or not an object |
| `REQUIRED` | Required field missing or empty after trim |
| `TOO_LONG` | Field exceeds its limit |
| `INVALID_ENUM` | `category`, `priority` or `status` not in its enum |
| `INVALID_EMAIL` | `resolver` is not empty and not a valid email |
| `UNKNOWN_FIELD` | PATCH contains a field other than `status`, `resolver`, `resolverNote` |
| `EMPTY_PATCH` | PATCH has none of the allowed fields |

`applyPatch` rules:
- Copies only `status`, `resolver`, `resolverNote` from the patch.
- Sets `updatedAt = now`.
- If the old status is not `done` and the new status is `done`, sets `resolvedAt = now`.
- If the old status is `done` and the new status is not `done`, removes `resolvedAt`.
- Leaves all other fields unchanged.

### Repositories (`backend/src/repo.mjs`, `backend/src/repo-dynamodb.mjs`)

```js
// TicketRepo
list(): Promise<Ticket[]>                 // all pages
get(ticketId): Promise<Ticket | null>
create(ticket): Promise<void>             // fails with ConflictError if ticketId exists
update(ticketId, patchedTicket): Promise<Ticket> // fails with NotFoundError if missing

// CounterRepo
reserve(n): Promise<{ first: number, last: number }> // atomic, n >= 1
```

DynamoDB implementation details:
- `list`: `ScanCommand` in a loop on `LastEvaluatedKey`.
- `create`: `PutCommand` with `ConditionExpression: 'attribute_not_exists(ticketId)'`.
- `update`: `UpdateCommand` that sets `status`, `resolver`, `resolverNote`, `updatedAt`, and sets or removes `resolvedAt`, with `ConditionExpression: 'attribute_exists(ticketId)'` and `ReturnValues: 'ALL_NEW'`.
- `reserve(n)`: `UpdateCommand` on key `{ name: 'ticket' }` with `UpdateExpression: 'ADD seq :n'` and `ReturnValues: 'UPDATED_NEW'`; returns `{ first: seq - n + 1, last: seq }`. The item is created on first use, so no initialization step is needed.

The in-memory implementations follow the same contracts and are used in unit tests.

### Router (`backend/src/router.mjs`)

`createRouter({ tickets, counters, clock })` returns `handle(event)`. `index.mjs` builds the DynamoDB repos once per cold start and exports `handler = (event) => router.handle(event)`.

| routeKey | Success | Errors |
|---|---|---|
| `GET /tickets` | 200 `{ items: Ticket[] }` sorted newest first, each with `isOverdue` | 401 |
| `POST /tickets` | 201 `Ticket` | 400, 401 |
| `GET /tickets/{id}` | 200 `Ticket` | 401, 404 |
| `PATCH /tickets/{id}` | 200 `Ticket` | 400, 401, 404 |

- The caller email comes from `event.requestContext.authorizer.jwt.claims.email`. If it is missing, return 401 `{ error: 'UNAUTHORIZED' }`.
- The path ID is validated with `parseTicketId`; an invalid format returns 404.
- Error body format: `{ "error": "<CODE>", "field": "<name>" }` (`field` only for validation errors).
- Unknown route returns 404 `{ error: 'NOT_FOUND' }`.
- Unexpected exceptions are logged with `console.error` and return 500 `{ error: 'INTERNAL' }` with no details.
- Every response has `Content-Type: application/json; charset=utf-8`. CORS headers are added by API Gateway.

### Auth client (`frontend/public/js/auth.js`)

Calls `https://cognito-idp.${region}.amazonaws.com/` with `POST`, `Content-Type: application/x-amz-json-1.1` and `X-Amz-Target: AWSCognitoIdentityProviderService.<Action>`.

```js
signUp(email, password)                 // SignUp { ClientId, Username: email, Password, UserAttributes: [{Name:'email', Value: email}] }
confirmSignUp(email, code)              // ConfirmSignUp
resendCode(email)                       // ResendConfirmationCode
signIn(email, password)                 // InitiateAuth USER_PASSWORD_AUTH -> store tokens
refresh()                               // InitiateAuth REFRESH_TOKEN_AUTH -> update IdToken/AccessToken
signOut()                               // clear sessionStorage
currentUser()                           // { email } decoded from the stored ID token payload, or null
getIdToken()
```

Errors are thrown as `{ code }` where `code` is the Cognito `__type` value without the namespace prefix.

### API client (`frontend/public/js/api.js`)

```js
listTickets()                           // GET /tickets
getTicket(id)                           // GET /tickets/{id}
createTicket({ title, description, category, priority })
updateTicket(id, { status?, resolver?, resolverNote? })
```

On HTTP 401 the client calls `auth.refresh()` once and retries. If refresh fails, it calls `auth.signOut()` and emits a `session-expired` event that `app.js` handles by showing the login view.

### Vietnamese strings (`frontend/public/js/i18n.js`)

| Group | Values |
|---|---|
| Category | technical → Kỹ thuật, business → Kinh doanh, account → Tài khoản, leave → Nghỉ phép, device → Yêu cầu thiết bị |
| Priority | low → Thấp, medium → Trung bình, high → Cao |
| Status | open → Mở, in-progress → Đang xử lý, done → Hoàn thành |
| Badge | Quá hạn SLA |
| Actions | Đăng ký, Đăng nhập, Đăng xuất, Xác minh, Gửi lại mã, Tạo ticket, Nhận xử lý, Hoàn thành, Lưu, Đóng |
| Fields | Mã ticket, Tiêu đề, Mô tả, Danh mục, Mức ưu tiên, Trạng thái, Ngày tạo, Hạn xử lý, Ngày hoàn thành, Người tạo, Người xử lý, Ghi chú xử lý |
| Filters | Tất cả, Chỉ hiện quá hạn, Tìm kiếm theo mã, tiêu đề, mô tả |

Cognito error mapping (`authErrorMessage(code)`):

| Code | Message |
|---|---|
| `UsernameExistsException` | Email này đã được đăng ký. |
| `InvalidPasswordException` | Mật khẩu phải có ít nhất 8 ký tự, gồm chữ hoa, chữ thường và số. |
| `InvalidParameterException` | Thông tin không hợp lệ. Vui lòng kiểm tra lại. |
| `CodeMismatchException` | Mã xác minh không đúng. |
| `ExpiredCodeException` | Mã xác minh đã hết hạn. Vui lòng yêu cầu mã mới. |
| `NotAuthorizedException` | Email hoặc mật khẩu không đúng. |
| `UserNotConfirmedException` | Tài khoản chưa được xác minh. |
| `LimitExceededException`, `TooManyRequestsException` | Bạn thao tác quá nhiều lần. Vui lòng thử lại sau. |
| any other | Đã xảy ra lỗi. Vui lòng thử lại. |

API error mapping (`apiErrorMessage(code, field)`) covers `REQUIRED`, `TOO_LONG`, `INVALID_ENUM`, `INVALID_EMAIL`, `NOT_FOUND`, `INTERNAL` and a generic fallback, and includes the Vietnamese field label when `field` is present.

### Formatting and filtering (`format.js`, `filter.js`)

```js
formatDateTime(iso)                     // Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' })
formatRemaining(dueAtIso, now)          // { overdue: boolean, text: string }
filterTickets(tickets, { category, status, priority, overdueOnly, query })
```

`formatRemaining` unit selection, using the absolute difference `d`:
- `d < 60 minutes` → `X phút` (minimum 1)
- `d < 48 hours` → `X giờ`
- otherwise → `X ngày`
- Prefix `Còn ` when `now <= dueAt`, `Quá hạn ` when `now > dueAt`.

`filterTickets` matches `query` case-insensitively and ignores Vietnamese diacritics (normalize with `NFD` and strip combining marks, map `đ` to `d`) against `ticketId`, `title` and `description`.

### Web_App views (`app.js`)

- **Auth views**: login, register, verify code. Switching between them does not reload the page.
- **Main view**: header with user email and "Đăng xuất"; toolbar with filters, search, "Làm mới" (refresh) and "Tạo ticket"; ticket list.
- **Create dialog**: native `<dialog>` with title, description, category select and priority select.
- **Detail dialog**: all fields; status select; resolver note textarea; buttons "Nhận xử lý" (visible when resolver is empty or another user), "Hoàn thành" (hidden when done) and "Lưu".
- All user text is set with `textContent` through helpers in `dom.js`. No user value is passed to `innerHTML`.

### Seed generator (`scripts/seed/generator.mjs`)

```js
export function generateTickets(count, { now, rng, templates }) // returns tickets without ticketId
export function assignIds(tickets, firstSeq)                    // returns tickets with TK-xxxxxx IDs
export function createRng(seed?)                                // seeded PRNG for tests; crypto seed by default
```

Generation steps for each ticket:
1. For a 30-ticket run, build a category plan containing all five categories at least once and a status plan containing all three statuses at least once. Fill the remaining category positions uniformly and remaining status positions with weights open 35%, in-progress 35%, done 30%, then shuffle both plans with `rng`. This guarantees the coverage required for a standard seed run.
2. Take the category and status for the ticket from their plans. Pick a template from the assigned category and fill slots with random values. Retry until the title is unique in this run (fail after a bounded number of attempts).
3. Pick a priority with weights low 30%, medium 45%, high 25%.
4. `createdAt = now - random(0..7 days)`, `dueAt = computeDueAt(createdAt, priority)`.
5. `open`: `resolver = ''`, `resolverNote = ''`, `updatedAt = createdAt`.
6. `in-progress`: resolver from the fake resolver list, Vietnamese note from the progress notes, `updatedAt` random in `[createdAt, now]`.
7. `done`: resolver and note from the done notes, `resolvedAt` random in `[createdAt, now]`, `updatedAt = resolvedAt`.
8. `createdBy` from the fake requester list, `source = 'seed'`.

Every generated ticket must pass `validateCreate` for its user-facing fields.

`templates.vi.json` structure:

```json
{
  "slots": {
    "product": ["gạo ST25", "cà phê Robusta", "thanh long ruột đỏ", "tôm đông lạnh", "sữa tươi tiệt trùng", "hạt điều", "nước mắm"],
    "location": ["kho lạnh Bình Dương", "nhà máy Long An", "trang trại Đắk Lắk", "xưởng đóng gói Cần Thơ", "kho nguyên liệu Đồng Tháp"],
    "equipment": ["băng chuyền đóng gói", "máy sấy lúa", "máy hút chân không", "cảm biến nhiệt độ kho lạnh", "hệ thống tưới nhỏ giọt", "máy chiết rót"],
    "market": ["Nhật Bản", "Hàn Quốc", "EU", "Hoa Kỳ", "Úc"],
    "supplier": ["Công ty Phân bón Bình Điền", "Hợp tác xã Lúa Gạo Tân Hồng", "Công ty Bao bì Sài Gòn"],
    "department": ["phòng QA/QC", "phòng Kế hoạch", "phòng Xuất nhập khẩu", "phòng Kho vận", "xưởng sản xuất"],
    "system": ["ERP", "hệ thống quản lý kho (WMS)", "phần mềm QC", "phần mềm truy xuất nguồn gốc"],
    "device": ["máy đo độ ẩm hạt", "máy tính bảng ghi nhật ký đồng ruộng", "nhiệt kế cầm tay", "bộ đồ bảo hộ", "máy in nhãn mã vạch"]
  },
  "categories": {
    "technical": [{ "title": "...{equipment} tại {location}...", "description": "..." }],
    "business":  [],
    "account":   [],
    "leave":     [],
    "device":    []
  },
  "notes": { "inProgress": ["..."], "done": ["..."] },
  "people": { "requesters": ["...@demo.local"], "resolvers": ["...@demo.local"] }
}
```

Each category has at least 8 templates. Slot placeholders use `{slotName}`; the generator fails fast on an unknown slot.

### Seed CLI and batch writer (`seed.mjs`, `batch.mjs`)

```
node seed.mjs --tickets-table <name> --counters-table <name> --region <region> [--count 30] [--dry-run]
```

- Validates `--count` is an integer from 1 to 500.
- `--dry-run`: generates tickets, assigns placeholder IDs `DRYRUN-1` to `DRYRUN-N`, prints them, and exits without any AWS call.
- Otherwise: generate, reserve `count` IDs with one counter `UpdateItem`, assign IDs, then write.
- `batch.mjs`:
  - `chunk(items, 25)` splits into arrays of at most 25.
  - `writeAll(client, table, items, { maxAttempts: 6, baseDelayMs: 100 })` sends `BatchWriteCommand` per chunk and resends `UnprocessedItems` with exponential backoff and jitter; throws if items remain after `maxAttempts`.
- Prints a summary: count, ID range, counts per status and per category.

`seed-tickets.sh` reads `TicketsTableName` and `CountersTableName` from the stack outputs, installs dependencies in `scripts/seed` (`npm ci` when `package-lock.json` exists, otherwise `npm install`), and passes through `--count` and `--dry-run`.

### CloudFormation template (`infra/template.yaml`)

Parameters:

| Name | Default | Use |
|---|---|---|
| `ProjectName` | `ticket-demo` | Name prefix for resources |

Resources:

| Logical ID | Type | Key settings |
|---|---|---|
| `TicketsTable` | `AWS::DynamoDB::Table` | PK `ticketId` (S), `PAY_PER_REQUEST` |
| `CountersTable` | `AWS::DynamoDB::Table` | PK `name` (S), `PAY_PER_REQUEST` |
| `UserPool` | `AWS::Cognito::UserPool` | `UsernameAttributes: [email]`, `AutoVerifiedAttributes: [email]`, password policy min 8 with upper, lower, numbers; `AccountRecoverySetting` verified email |
| `UserPoolClient` | `AWS::Cognito::UserPoolClient` | `GenerateSecret: false`, `ExplicitAuthFlows: [ALLOW_USER_PASSWORD_AUTH, ALLOW_REFRESH_TOKEN_AUTH]`, `PreventUserExistenceErrors: ENABLED` |
| `AmplifyApp` | `AWS::Amplify::App` | No repository (manual deploy), `Platform: WEB` |
| `AmplifyBranch` | `AWS::Amplify::Branch` | `BranchName: main` |
| `TicketsFunctionLogGroup` | `AWS::Logs::LogGroup` | `/aws/lambda/${ProjectName}-api`, retention 7 days |
| `TicketsFunctionRole` | `AWS::IAM::Role` | Inline policy: Tickets `Scan`, `GetItem`, `PutItem`, `UpdateItem`; Counters `UpdateItem`; `logs:CreateLogStream`, `logs:PutLogEvents` on the log group |
| `TicketsFunction` | `AWS::Lambda::Function` | `FunctionName: ${ProjectName}-api`, `Runtime: nodejs26.x`, `Architectures: [arm64]`, `Handler: index.handler`, `Code: ../backend/src` (packaged), `MemorySize: 256`, `Timeout: 10`, env `TICKETS_TABLE`, `COUNTERS_TABLE` |
| `HttpApi` | `AWS::ApiGatewayV2::Api` | `ProtocolType: HTTP`, `CorsConfiguration`: origins `*`, methods `GET, POST, PATCH, OPTIONS`, headers `authorization, content-type`, `MaxAge: 600` |
| `JwtAuthorizer` | `AWS::ApiGatewayV2::Authorizer` | `AuthorizerType: JWT`, identity source `$request.header.Authorization`, issuer `https://cognito-idp.${AWS::Region}.amazonaws.com/${UserPool}`, audience `UserPoolClient` |
| `LambdaIntegration` | `AWS::ApiGatewayV2::Integration` | `AWS_PROXY`, `PayloadFormatVersion: '2.0'` |
| `Route*` (4) | `AWS::ApiGatewayV2::Route` | The four routes, `AuthorizationType: JWT` |
| `DefaultStage` | `AWS::ApiGatewayV2::Stage` | `$default`, `AutoDeploy: true`, `DefaultRouteSettings` throttling burst 50, rate 20 |
| `ApiInvokePermission` | `AWS::Lambda::Permission` | Principal `apigateway.amazonaws.com`, source ARN scoped to `HttpApi` |

Outputs: `Region`, `ApiUrl`, `UserPoolId`, `UserPoolClientId`, `TicketsTableName`, `CountersTableName`, `AmplifyAppId`, `AmplifyBranchName`, `AmplifyUrl`.

API Gateway answers CORS preflight `OPTIONS` requests automatically when `CorsConfiguration` is set, so no OPTIONS route or authorizer exemption is needed.

### Scripts

All scripts use `#!/usr/bin/env bash` and `set -euo pipefail`, source `scripts/lib/common.sh`, accept `--stack-name` (default `ticket-demo`) and `--region` (default `ap-southeast-1`), respect `AWS_PROFILE`, and quote every variable.

| Script | Steps |
|---|---|
| `deploy-infra.sh` | Check `aws`, `jq`, `node`; get account ID; create bucket `<stack>-artifacts-<account>-<region>` if missing with public access block and SSE-S3; `aws cloudformation package`; `aws cloudformation deploy --capabilities CAPABILITY_IAM`; write `frontend/public/config.js`; print outputs |
| `smoke-test.sh` | Create user `smoke-<timestamp>@demo.local` with `admin-create-user --message-action SUPPRESS` and `email_verified=true`; `admin-set-user-password --permanent`; `initiate-auth USER_PASSWORD_AUTH`; curl POST and GET; curl without token expects 401; delete the user in a `trap` |
| `seed-tickets.sh` | Read outputs; install deps; run `seed.mjs` |
| `deploy-frontend.sh` | Check `config.js`; zip `frontend/public` into a temp file; `create-deployment`; `curl -T` to `zipUploadUrl`; `start-deployment`; poll `get-job` until `SUCCEED` or failure; print `AmplifyUrl` |
| `destroy.sh` | Prompt to type the stack name; on match `delete-stack` and `wait stack-delete-complete`; empty and delete the artifact bucket |

Generated `frontend/public/config.js`:

```js
export const CONFIG = Object.freeze({
  region: 'ap-southeast-1',
  apiUrl: 'https://<api-id>.execute-api.ap-southeast-1.amazonaws.com',
  userPoolId: 'ap-southeast-1_XXXXXXXXX',
  userPoolClientId: '<client-id>'
});
```

## Data Models

### Tickets table item

| Attribute | Type | Required | Notes |
|---|---|---|---|
| `ticketId` | S | yes | PK, `TK-000123` |
| `title` | S | yes | 1–200 chars, trimmed |
| `description` | S | yes | 1–5000 chars, trimmed |
| `category` | S | yes | `technical` \| `business` \| `account` \| `leave` \| `device` |
| `priority` | S | yes | `low` \| `medium` \| `high` |
| `status` | S | yes | `open` \| `in-progress` \| `done` |
| `createdAt` | S | yes | ISO 8601 UTC |
| `updatedAt` | S | yes | ISO 8601 UTC, `>= createdAt` |
| `dueAt` | S | yes | `createdAt + SLA_HOURS[priority]` |
| `resolvedAt` | S | only when `done` | ISO 8601 UTC, `>= createdAt` |
| `createdBy` | S | yes | Email |
| `resolver` | S | yes | Email or `''` |
| `resolverNote` | S | yes | 0–2000 chars |
| `source` | S | yes | `manual` \| `seed` |
| `aiSuggestion` | S | no (stored), yes (API response) | 0–4000 chars; `''` on create; returned as `''` when missing on old items |

`isOverdue` (boolean) is added to API responses only and is never stored.

`category` is mutable through `PATCH`. No migration is needed: old items without `aiSuggestion` are normalized on read, and the Seed_Script keeps writing items without the attribute.

Example:

```json
{
  "ticketId": "TK-000042",
  "title": "Cảm biến nhiệt độ kho lạnh Bình Dương báo động liên tục",
  "description": "Cảm biến khu B báo nhiệt độ -12°C trong khi mức chuẩn là -18°C. Lô tôm đông lạnh xuất Nhật Bản đang lưu tại khu này.",
  "category": "technical",
  "priority": "high",
  "status": "in-progress",
  "createdAt": "2026-12-15T01:20:00.000Z",
  "updatedAt": "2026-12-15T02:05:00.000Z",
  "dueAt": "2026-12-15T05:20:00.000Z",
  "createdBy": "nguyen.van.an@demo.local",
  "resolver": "tran.thi.binh@demo.local",
  "resolverNote": "Đã cử kỹ thuật viên kiểm tra máy nén, đang chuyển hàng sang khu A.",
  "source": "seed",
  "isOverdue": false
}
```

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

Unknown query parameters are ignored.

### Counters table item

| Attribute | Type | Notes |
|---|---|---|
| `name` | S | PK, always `ticket` |
| `seq` | N | Last issued sequence number |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

All property tests use `fast-check` with at least 100 runs each.

### Property 1: Due time follows SLA

*For any* valid `createdAt` timestamp and any priority, `computeDueAt(createdAt, priority)` minus `createdAt` equals `SLA_HOURS[priority]` hours exactly.

**Validates: Requirements 6.1**

### Property 2: Overdue definition

*For any* ticket and any time `now`, `isOverdue(ticket, now)` is true if and only if `ticket.status !== 'done'` and `now > dueAt`. In particular, a `done` ticket is never overdue.

**Validates: Requirements 6.2**

### Property 3: Ticket ID round trip

*For any* positive integer `n` up to `Number.MAX_SAFE_INTEGER`, `formatTicketId(n)` matches `^TK-\d{6,}$` and `parseTicketId(formatTicketId(n)) === n`.

**Validates: Requirements 5.2**

### Property 4: Create validation accepts exactly valid input

*For any* input object, `validateCreate` returns `ok: true` if and only if `title` and `description` are strings within their trimmed length limits and `category` and `priority` are in their enums. On success the returned values are trimmed.

**Validates: Requirements 7.4, 7.5, 15.6**

### Property 5: New tickets ignore client-controlled fields

*For any* valid create input extended with arbitrary values for `ticketId`, `status`, `createdAt`, `updatedAt`, `dueAt`, `resolvedAt`, `createdBy`, `resolver`, `resolverNote` and `source`, the ticket created through the router has `status = 'open'`, `source = 'manual'`, `resolver = ''`, `resolverNote = ''`, `createdBy` equal to the caller email, and `createdAt = updatedAt = now`.

**Validates: Requirements 7.2, 7.3, 4.4, 4.5**

### Property 6: Patch preserves immutable and untouched fields

*For any* ticket and any valid patch, `applyPatch` returns a ticket whose `ticketId`, `title`, `description`, `priority`, `createdAt`, `dueAt`, `createdBy` and `source` equal the original values, whose `category` and `aiSuggestion` equal the original values whenever the patch omits them, whose `updatedAt` equals `now`, and the original object is unchanged.

**Validates: Requirements 9.5, 9.10**

### Property 7: Resolved time tracks done status

*For any* ticket and any valid patch, after `applyPatch` the result has `resolvedAt` defined if and only if its status is `done`; when the status changes into `done`, `resolvedAt = now`; when the status stays `done`, `resolvedAt` keeps its original value.

**Validates: Requirements 4.6, 9.6, 9.7**

### Property 8: Patch validation rejects disallowed input

*For any* object containing a key outside `status`, `resolver`, `resolverNote`, `category`, `aiSuggestion`, or a value outside its rule (a `status` or `category` outside its enum, a non-empty `resolver` that is not a valid email, a `resolverNote` longer than 2000 characters, or an `aiSuggestion` that is not a string of at most 4000 characters), `validatePatch` returns `ok: false`.

**Validates: Requirements 9.3, 9.4**

### Property 9: Counter reservations never overlap

*For any* sequence of `reserve(n)` calls (including calls started concurrently) on the counter repository, the returned ranges are contiguous, each range has exactly `n` numbers, and no number appears in two ranges.

**Validates: Requirements 5.3, 5.4, 5.5**

### Property 10: Ticket list is sorted newest first

*For any* set of stored tickets, `GET /tickets` returns all of them, and for every adjacent pair the first `createdAt` is greater than or equal to the second.

**Validates: Requirements 8.2**

### Property 11: Generated tickets are valid and consistent

*For any* count from 1 to 100 and any RNG seed, `generateTickets` returns exactly `count` tickets where every ticket passes `validateCreate`, has `source = 'seed'`, `createdAt` within `[now - 7 days, now]`, `dueAt = computeDueAt(createdAt, priority)`, `createdAt <= updatedAt <= now`, unique titles, and status-specific fields: `open` has empty `resolver` and `resolverNote` and no `resolvedAt`; `in-progress` has a non-empty resolver email and note and no `resolvedAt`; `done` has a resolver, a note, and `createdAt <= resolvedAt <= now`. For any RNG seed, a 30-ticket run includes all five categories and all three statuses.

**Validates: Requirements 11.5, 11.7, 11.8, 11.9, 11.10, 11.11, 12.5**

### Property 12: Different seeds produce different runs

*For any* two distinct RNG seeds, `generateTickets(30, ...)` produces two lists that are not identical.

**Validates: Requirements 11.4**

### Property 13: Assigned IDs are consecutive

*For any* list of generated tickets and any positive `firstSeq`, `assignIds` gives ticket `i` the ID `formatTicketId(firstSeq + i)`.

**Validates: Requirements 5.4**

### Property 14: Chunking keeps every item once

*For any* array of items, `chunk(items, 25)` returns chunks of size 1 to 25 whose concatenation equals the original array in order.

**Validates: Requirements 11.12**

### Property 15: Remaining-time text matches overdue state

*For any* `dueAt` and `now`, `formatRemaining(dueAt, now)` returns non-empty text that starts with `Quá hạn ` if and only if `now > dueAt`, and starts with `Còn ` otherwise.

**Validates: Requirements 6.4**

### Property 16: Error messages are never empty

*For any* string error code, `authErrorMessage(code)` and `apiErrorMessage(code)` return a non-empty Vietnamese string; unknown codes return the generic message.

**Validates: Requirements 1.6, 1.7, 10.6**

### Property 17: Filtering returns only matching tickets

*For any* ticket list and filter combination, every ticket returned by `filterTickets` matches all active filters, and every ticket in the input that matches all active filters is returned.

**Validates: Requirements 8.5**

## Error Handling

| Situation | Component | Behavior |
|---|---|---|
| Missing, invalid or expired JWT | API Gateway | 401 before Lambda runs |
| No `email` claim | Router | 401 `UNAUTHORIZED` |
| Invalid JSON body | Router | 400 `INVALID_JSON` |
| Validation failure | Router | 400 with `error` and `field` |
| Unknown or malformed ticket ID | Router | 404 `NOT_FOUND` |
| Ticket ID conflict on create | Repo → Router | Log, 500 `INTERNAL` (should not happen with atomic counter) |
| Update on deleted ticket | Repo (`ConditionalCheckFailedException`) → Router | 404 `NOT_FOUND` |
| Unexpected error | Router | `console.error` with request ID; 500 `INTERNAL`, no details |
| 401 from API in browser | `api.js` | One refresh and retry; on failure sign out and show login |
| Network failure in browser | `api.js` / `app.js` | Vietnamese message "Không thể kết nối máy chủ. Vui lòng thử lại." |
| Cognito error | `auth.js` / `i18n.js` | Mapped Vietnamese message; `UserNotConfirmedException` opens verify view |
| Batch write leaves items after retries | `batch.mjs` | Throw; `seed.mjs` prints how many items failed and exits 1 |
| Stack or outputs not found | `common.sh` | Print the stack name and Region, exit 1 |
| Missing CLI tool | Scripts | Print the missing tool name, exit 1 |
| `config.js` missing | `deploy-frontend.sh` | Tell user to run `deploy-infra.sh`, exit 1 |
| Amplify job fails | `deploy-frontend.sh` | Print job status and ID, exit 1 |
| Destroy confirmation mismatch | `destroy.sh` | Print "Aborted", exit 0 without changes |

## Testing Strategy

### Unit and property tests

- Runner: built-in `node --test` on Node.js 26. Each of `backend`, `frontend` and `scripts/seed` has `npm test`.
- Property tests: `fast-check` as a dev dependency, at least 100 runs per property, one test per Correctness Property, each tagged with a comment `// Property N: <name> — Validates: Requirements X.Y`.
- Backend:
  - `domain.test.mjs`: examples and boundaries (SLA for each priority, overdue at exactly `dueAt` is false, length limits at 200/201 and 5000/5001, email edge cases).
  - `domain.property.test.mjs`: Properties 1–4 and 6–8.
  - `router.test.mjs`: simulated HTTP API v2.0 events with in-memory repos and a fixed clock; full create → list → get → patch flow; 400/401/404/500 paths; Properties 5 and 10.
  - `repo.test.mjs`: in-memory counter Property 9 with concurrent `Promise.all` calls; DynamoDB repo tests use a stubbed `send` function to check command inputs (condition expressions, `ADD seq`, pagination loop).
- Seed:
  - `generator.test.mjs`: 30 tickets include all categories and statuses (with a fixed seed known to cover them); every template slot exists; at least 8 templates per category.
  - `generator.property.test.mjs`: Properties 11–13.
  - `batch.test.mjs`: Property 14; retry of `UnprocessedItems` with a fake client; failure after `maxAttempts`.
- Frontend (pure modules only, run under Node):
  - `format.test.mjs`: Property 15 plus unit examples for minutes, hours, days.
  - `i18n.test.mjs`: Property 16; every enum value has a label.
  - `filter.test.mjs`: Property 17; diacritic-insensitive search example ("cam bien" matches "Cảm biến").

### Infrastructure checks

- `cfn-lint infra/template.yaml` and `aws cloudformation validate-template` pass.
- `shellcheck` passes on all scripts when it is installed.

### Integration and manual checks

- `smoke-test.sh` after each infrastructure deployment.
- Seed twice and confirm 60 new tickets with continuous IDs; create one manual ticket and confirm it gets the next ID.
- Browser checks on `http://localhost:5500` (served with `python3 -m http.server 5500 -d frontend/public`) and on the Amplify URL: register, verify, login, list, filter, create, take, note, mark done, logout.
- CORS check: a request with any `Origin` receives `Access-Control-Allow-Origin: *`.
- XSS check: create a ticket with title `<img src=x onerror=alert(1)>` and confirm it shows as plain text.
