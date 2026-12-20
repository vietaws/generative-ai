# Implementation Plan: Ticket Management Demo

## Overview

Build order: pure domain logic first, then the Lambda router with in-memory repositories, then DynamoDB repositories and the CloudFormation stack, then the seed tool, then the frontend, and finally hosting, teardown and documentation. Each step is tested before the next step depends on it. All code is JavaScript ES modules on Node.js 26; tests use `node --test` and `fast-check`. Keep only `README.md` at the repository root.

Tasks that run against a real AWS account (deploy, smoke test, seed, frontend publish) are checkpoints and need the user's confirmation before they run.

## Tasks

- [x] 1. Set up project structure and test tooling
  - Create `backend/`, `frontend/`, `infra/`, `scripts/`, `scripts/lib/` and `scripts/seed/` with the layout from the design
  - Create `backend/package.json` (`"type": "module"`, `"engines": { "node": ">=26" }`, `"test": "node --test"`, devDependencies `fast-check`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`)
  - Create `frontend/package.json` (test script and `fast-check` dev dependency only) and `frontend/.gitignore` ignoring `public/config.js` and `node_modules/`
  - Create `scripts/seed/package.json` (dependencies `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`; dev dependency `fast-check`) and `scripts/seed/.gitignore` ignoring `node_modules/`
  - Create a placeholder `README.md` at the root; do not add any other root files
  - _Requirements: 16.5_

- [x] 2. Implement the ticket domain module
  - [x] 2.1 Implement enums, SLA and ticket ID helpers in `backend/src/domain.mjs`
    - Export `CATEGORIES`, `PRIORITIES`, `STATUSES`, `SLA_HOURS` (`high: 4`, `medium: 24`, `low: 72`) and `LIMITS`
    - Implement `formatTicketId`, `parseTicketId`, `computeDueAt`, `isOverdue`, `withComputed`, `sortByCreatedDesc`
    - `isOverdue` returns true only when status is not `done` and `now > dueAt`
    - _Requirements: 4.2, 5.2, 6.1, 6.2, 6.3, 6.6_
  - [x]* 2.2 Write property test for SLA due time
    - **Property 1: Due time follows SLA**
    - **Validates: Requirements 6.1**
  - [x]* 2.3 Write property test for overdue definition
    - **Property 2: Overdue definition**
    - **Validates: Requirements 6.2**
  - [x]* 2.4 Write property test for ticket ID round trip
    - **Property 3: Ticket ID round trip**
    - **Validates: Requirements 5.2**
  - [x] 2.5 Implement create validation and new-ticket builder
    - Implement `isValidEmail`, `validateCreate` (trimmed title 1–200, description 1–5000, enum checks, error codes `INVALID_JSON`, `REQUIRED`, `TOO_LONG`, `INVALID_ENUM` with `field`)
    - Implement `buildNewTicket({ seq, input, createdBy, now, source })` that sets `status: 'open'`, empty `resolver` and `resolverNote`, `createdAt = updatedAt = now`, `dueAt` from SLA, and copies only validated user fields
    - _Requirements: 4.1, 4.3, 4.4, 4.5, 7.2, 7.3, 7.4, 7.5, 15.6_
  - [x]* 2.6 Write property test for create validation
    - **Property 4: Create validation accepts exactly valid input**
    - **Validates: Requirements 7.4, 7.5, 15.6**
  - [x] 2.7 Implement patch validation and patch application
    - Implement `validatePatch` (only `status`, `resolver`, `resolverNote`; codes `UNKNOWN_FIELD`, `EMPTY_PATCH`, `INVALID_ENUM`, `INVALID_EMAIL`, `TOO_LONG`)
    - Implement `applyPatch(ticket, patch, now)` that returns a new object, sets `updatedAt = now`, sets `resolvedAt = now` when moving into `done`, removes `resolvedAt` when moving out of `done`, and keeps all other fields
    - _Requirements: 4.6, 9.3, 9.4, 9.5, 9.6, 9.7, 9.10_
  - [x]* 2.8 Write property test for immutable fields on patch
    - **Property 6: Patch preserves immutable fields**
    - **Validates: Requirements 9.5, 9.10**
  - [x]* 2.9 Write property test for resolved time
    - **Property 7: Resolved time tracks done status**
    - **Validates: Requirements 4.6, 9.6, 9.7**
  - [x]* 2.10 Write property test for patch validation
    - **Property 8: Patch validation rejects disallowed input**
    - **Validates: Requirements 9.3, 9.4**
  - [x] 2.11 Write unit tests for domain boundaries in `backend/test/domain.test.mjs`
    - SLA per priority, not overdue at exactly `dueAt`, done ticket never overdue, title 200/201 and description 5000/5001 limits, whitespace-only title rejected, email edge cases, ID format `TK-000001` and `TK-1234567`
    - _Requirements: 5.2, 6.1, 6.2, 7.4, 9.4_

- [x] 3. Implement repositories and the Lambda router with in-memory storage
  - [x] 3.1 Implement repository interfaces and in-memory versions in `backend/src/repo.mjs`
    - `TicketRepo`: `list`, `get`, `create` (throws `ConflictError` on duplicate ID), `update` (throws `NotFoundError` when missing)
    - `CounterRepo`: `reserve(n)` returning `{ first, last }`; reject `n < 1`
    - _Requirements: 5.3, 5.4, 5.5, 5.6_
  - [x]* 3.2 Write property test for counter reservations
    - Run reservations both sequentially and with `Promise.all`
    - **Property 9: Counter reservations never overlap**
    - **Validates: Requirements 5.3, 5.4, 5.5**
  - [x] 3.3 Implement the router in `backend/src/router.mjs`
    - `createRouter({ tickets, counters, clock })` with handlers for `GET /tickets`, `POST /tickets`, `GET /tickets/{id}`, `PATCH /tickets/{id}`
    - Read caller email from `event.requestContext.authorizer.jwt.claims.email`; return 401 `UNAUTHORIZED` if missing
    - POST: parse body, `validateCreate`, `counters.reserve(1)`, `buildNewTicket` with `source: 'manual'`, `tickets.create`, return 201
    - GET list: return `{ items }` sorted newest first with `isOverdue`
    - GET one and PATCH: validate path ID with `parseTicketId`, return 404 when missing; PATCH applies `validatePatch` then `applyPatch`
    - Return JSON with `Content-Type: application/json; charset=utf-8`; map errors per the design Error Handling table; log unexpected errors with `console.error` and return 500 `INTERNAL` with no details
    - _Requirements: 3.4, 3.5, 7.1, 7.2, 7.3, 7.5, 8.2, 9.1, 9.2, 9.3, 9.4, 9.5, 15.5, 15.6_
  - [x]* 3.4 Write property test for client-controlled fields on create
    - **Property 5: New tickets ignore client-controlled fields**
    - **Validates: Requirements 7.2, 7.3, 4.4, 4.5**
  - [x]* 3.5 Write property test for list ordering
    - **Property 10: Ticket list is sorted newest first**
    - **Validates: Requirements 8.2**
  - [x] 3.6 Write router unit tests in `backend/test/router.test.mjs`
    - Build HTTP API payload v2.0 events with a helper; use in-memory repos and a fixed clock
    - Cover create → list → get → patch → done → reopen; sequential IDs `TK-000001`, `TK-000002`; 400 for invalid JSON, invalid enum, unknown PATCH field, empty PATCH; 401 without email claim; 404 for unknown and malformed IDs; 500 body hides error details
    - _Requirements: 3.4, 5.3, 7.1, 7.5, 9.2, 9.6, 9.7, 15.5_

- [x] 4. Checkpoint - Ensure all backend tests pass
  - Run `npm test` in `backend/`. Ensure all tests pass, ask the user if questions arise.

- [x] 5. Implement DynamoDB repositories and the Lambda entry point
  - [x] 5.1 Implement `backend/src/repo-dynamodb.mjs`
    - Use `DynamoDBDocumentClient` from `@aws-sdk/lib-dynamodb`
    - `list`: `ScanCommand` loop on `LastEvaluatedKey`
    - `create`: `PutCommand` with `attribute_not_exists(ticketId)`; map `ConditionalCheckFailedException` to `ConflictError`
    - `update`: `UpdateCommand` setting `status`, `resolver`, `resolverNote`, `updatedAt`, and `SET` or `REMOVE resolvedAt`, with `attribute_exists(ticketId)` and `ReturnValues: 'ALL_NEW'`; map condition failure to `NotFoundError`
    - `reserve(n)`: `UpdateCommand` on `{ name: 'ticket' }` with `ADD seq :n`, `ReturnValues: 'UPDATED_NEW'`
    - _Requirements: 5.1, 5.3, 5.5, 5.6, 8.2_
  - [x] 5.2 Implement `backend/src/index.mjs`
    - Read `TICKETS_TABLE` and `COUNTERS_TABLE` from the environment; create clients once per cold start; export `handler`
    - _Requirements: 13.1_
  - [x] 5.3 Write DynamoDB repository unit tests in `backend/test/repo.test.mjs`
    - Stub the document client `send` method; assert command inputs (condition expressions, `ADD seq`, `REMOVE resolvedAt`), pagination across two pages, and error mapping
    - _Requirements: 5.1, 5.6, 8.2_

- [x] 6. Create the CloudFormation template
  - [x] 6.1 Write `infra/template.yaml`
    - Parameter `ProjectName` (default `ticket-demo`)
    - Resources from the design table: `TicketsTable`, `CountersTable` (both `PAY_PER_REQUEST`), `UserPool`, `UserPoolClient`, `AmplifyApp`, `AmplifyBranch` (`main`), `TicketsFunctionLogGroup` (7 days), `TicketsFunctionRole` (least privilege), `TicketsFunction` (`nodejs26.x`, `arm64`, `Code: ../backend/src`), `HttpApi` with `CorsConfiguration`, `JwtAuthorizer`, `LambdaIntegration` (payload 2.0), four routes with `AuthorizationType: JWT`, `$default` stage with auto-deploy and throttling, `ApiInvokePermission`
    - Outputs: `Region`, `ApiUrl`, `UserPoolId`, `UserPoolClientId`, `TicketsTableName`, `CountersTableName`, `AmplifyAppId`, `AmplifyBranchName`, `AmplifyUrl`
    - Verify every resource property against the current CloudFormation resource reference before writing it
    - _Requirements: 1.1, 1.3, 2.7, 2.8, 3.1, 3.3, 13.1, 13.6, 13.7, 13.8, 13.9, 15.1, 15.2_
  - [x] 6.2 Lint the template
    - Run `cfn-lint infra/template.yaml` and fix all errors and warnings
    - _Requirements: 13.1_

- [x] 7. Write deployment and smoke test scripts
  - [x] 7.1 Write `scripts/lib/common.sh`
    - Argument parsing for `--stack-name` (default `ticket-demo`) and `--region` (default `ap-southeast-1`), `require_cmd`, `stack_output <key>`, logging helpers; respect `AWS_PROFILE`
    - _Requirements: 13.2, 13.5_
  - [x] 7.2 Write `scripts/deploy-infra.sh`
    - `set -euo pipefail`; check `aws`, `jq`, `node`; create artifact bucket `<stack>-artifacts-<account>-<region>` if missing with public access block and default encryption
    - Run `aws cloudformation validate-template`, `aws cloudformation package`, `aws cloudformation deploy --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset`
    - Write `frontend/public/config.js` from stack outputs using the format in the design; print outputs
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 15.4_
  - [x] 7.3 Write `scripts/smoke-test.sh`
    - Create temporary user `smoke-<timestamp>@demo.local` (`admin-create-user --message-action SUPPRESS`, `email_verified=true`, `admin-set-user-password --permanent`); register a `trap` that deletes the user on exit
    - Get the ID token with `initiate-auth USER_PASSWORD_AUTH`; `POST /tickets` expects 201 and a `TK-` ID; `GET /tickets/{id}` expects 200; request without token expects 401
    - Print PASS or FAIL for each check and exit non-zero on any failure
    - _Requirements: 3.3, 13.10_

- [x] 8. Checkpoint - Deploy the backend and run the smoke test
  - Ask the user for confirmation and the AWS profile before running `scripts/deploy-infra.sh`, then run `scripts/smoke-test.sh`. Ensure the smoke test passes, ask the user if questions arise.

- [x] 9. Implement the seed generator
  - [x] 9.1 Write `scripts/seed/templates.vi.json`
    - At least 8 templates per category with Vietnamese titles and descriptions using correct diacritics, covering the themes in Requirement 12.4
    - Slot values for products, locations, equipment, markets, suppliers, departments, systems and devices from the agriculture and food manufacturing domain
    - Vietnamese in-progress and done resolver notes; fake requester and resolver emails on `@demo.local`
    - _Requirements: 12.1, 12.2, 12.3, 12.4_
  - [x] 9.2 Implement `scripts/seed/generator.mjs`
    - `createRng(seed?)` (seeded PRNG; seed from `crypto.getRandomValues` by default), `generateTickets(count, { now, rng, templates })`, `assignIds(tickets, firstSeq)`
    - Import enums, `SLA_HOURS`, `computeDueAt`, `formatTicketId` and `validateCreate` from `../../backend/src/domain.mjs`
    - Apply the weights and status-specific rules from the design; for 30 tickets, seed the category and status plans with every required value before random filling and shuffling; unique titles per run with bounded retries; fail fast on unknown template slots
    - _Requirements: 4.4, 6.6, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 11.11, 12.5_
  - [x]* 9.3 Write property test for generated tickets
    - **Property 11: Generated tickets are valid and consistent**
    - **Validates: Requirements 11.5, 11.7, 11.8, 11.9, 11.10, 11.11, 12.5**
  - [x]* 9.4 Write property test for run variety
    - **Property 12: Different seeds produce different runs**
    - **Validates: Requirements 11.4**
  - [x]* 9.5 Write property test for ID assignment
    - **Property 13: Assigned IDs are consecutive**
    - **Validates: Requirements 5.4**
  - [x] 9.6 Write generator unit tests in `scripts/seed/test/generator.test.mjs`
    - Every category has at least 8 templates; every placeholder references an existing slot; 30-ticket runs across multiple fixed seeds contain all five categories and all three statuses; default count is 30
    - _Requirements: 11.1, 12.2, 12.5_

- [x] 10. Implement the seed writer and CLI
  - [x] 10.1 Implement `scripts/seed/batch.mjs`
    - `chunk(items, size)` and `writeAll(client, table, items, { maxAttempts, baseDelayMs })` with `BatchWriteCommand`, retry of `UnprocessedItems` with exponential backoff and jitter, and an error listing the remaining count after the last attempt
    - _Requirements: 11.12, 11.15_
  - [x]* 10.2 Write property test for chunking
    - **Property 14: Chunking keeps every item once**
    - **Validates: Requirements 11.12**
  - [x] 10.3 Write batch unit tests in `scripts/seed/test/batch.test.mjs`
    - Fake client returns unprocessed items on the first call and none on the second; fake client that always returns unprocessed items causes failure after `maxAttempts`
    - _Requirements: 11.12, 11.15_
  - [x] 10.4 Implement `scripts/seed/seed.mjs`
    - Parse `--tickets-table`, `--counters-table`, `--region`, `--count` (integer 1–500, default 30) and `--dry-run`
    - Dry run: generate, assign `DRYRUN-n` IDs, print, no AWS calls
    - Normal run: generate, reserve `count` IDs with one counter `UpdateItem`, assign IDs, `writeAll`, print count, ID range and counts by status and category; exit 1 with a clear message on error
    - _Requirements: 5.4, 11.1, 11.2, 11.3, 11.13, 11.14, 11.15_
  - [x] 10.5 Write `scripts/seed-tickets.sh`
    - Read `TicketsTableName`, `CountersTableName` and `Region` from stack outputs; install dependencies (`npm ci` if a lockfile exists, otherwise `npm install`); pass through `--count` and `--dry-run`
    - _Requirements: 11.1, 11.2, 11.15_

- [x] 11. Checkpoint - Seed the deployed system
  - Run `npm test` in `scripts/seed/` and `scripts/seed-tickets.sh --dry-run`. With user confirmation, run `scripts/seed-tickets.sh` twice and confirm 60 new tickets with continuous IDs. Ensure all tests pass, ask the user if questions arise.

- [x] 12. Implement frontend pure modules
  - [x] 12.1 Implement `frontend/public/js/i18n.js`
    - All Vietnamese UI strings; label maps for category, priority and status; `authErrorMessage(code)` and `apiErrorMessage(code, field)` with the mappings and generic fallback from the design
    - _Requirements: 1.6, 1.7, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_
  - [x]* 12.2 Write property test for error messages
    - **Property 16: Error messages are never empty**
    - **Validates: Requirements 1.6, 1.7, 10.6**
  - [x] 12.3 Implement `frontend/public/js/format.js`
    - `formatDateTime(iso)` with `vi-VN` and `Asia/Ho_Chi_Minh`; `formatRemaining(dueAtIso, now)` with minute, hour and day units and `Còn` / `Quá hạn` prefixes
    - _Requirements: 6.4, 8.4_
  - [x]* 12.4 Write property test for remaining-time text
    - **Property 15: Remaining-time text matches overdue state**
    - **Validates: Requirements 6.4**
  - [x] 12.5 Implement `frontend/public/js/filter.js`
    - `filterTickets(tickets, { category, status, priority, overdueOnly, query })` with case- and diacritic-insensitive search over `ticketId`, `title` and `description`
    - _Requirements: 8.5, 8.6_
  - [x]* 12.6 Write property test for filtering
    - **Property 17: Filtering returns only matching tickets**
    - **Validates: Requirements 8.5**
  - [x] 12.7 Write unit tests in `frontend/test/`
    - Every enum value has a Vietnamese label; `formatRemaining` examples (45 phút, 3 giờ, 3 ngày, overdue variants); search "cam bien" matches "Cảm biến"
    - _Requirements: 6.4, 8.5, 10.2, 10.3, 10.4_

- [x] 13. Implement frontend authentication
  - [x] 13.1 Implement `frontend/public/js/auth.js`
    - Cognito JSON API calls (`SignUp`, `ConfirmSignUp`, `ResendConfirmationCode`, `InitiateAuth` with `USER_PASSWORD_AUTH` and `REFRESH_TOKEN_AUTH`) using `CONFIG` from `../config.js`
    - Store tokens in `sessionStorage`; `currentUser()` decodes the email from the ID token payload; `signOut()` clears storage; throw `{ code }` from the Cognito `__type`
    - _Requirements: 1.2, 1.4, 1.5, 2.1, 2.5, 2.6_
  - [x] 13.2 Implement `frontend/public/js/api.js`
    - Ticket API calls with `Authorization: Bearer <ID token>`; on 401 refresh once and retry; on refresh failure sign out and emit `session-expired`; network failure raises a typed error
    - _Requirements: 2.4, 2.5, 3.2_
  - [x] 13.3 Implement `frontend/public/js/dom.js`
    - Helpers such as `el(tag, { className, text, attrs }, children)` that set text only through `textContent`
    - _Requirements: 15.3_
  - [x] 13.4 Build auth views in `index.html`, `styles.css` and `app.js`
    - `<html lang="vi">`; login, register and verify views; show mapped errors; on `UserNotConfirmedException` open the verify view for the email; header shows the user email and "Đăng xuất" while signed in
    - _Requirements: 1.2, 1.4, 1.5, 1.6, 2.2, 2.3, 2.6, 10.1_

- [x] 14. Implement ticket views
  - [x] 14.1 Build the ticket list view
    - Load with `GET /tickets`; render ID, title, category label, priority and status badges, created date, remaining or overdue time, resolver; red "Quá hạn SLA" badge when `isOverdue`; filters, search and "Làm mới" (refresh); Vietnamese empty state
    - _Requirements: 6.4, 6.5, 8.1, 8.3, 8.4, 8.5, 8.6, 8.7_
  - [x] 14.2 Build the create ticket dialog
    - "Tạo ticket" `<dialog>` with title, description, category and priority; client-side length checks matching the API; show API errors in Vietnamese; on success close and show the new ticket at the top
    - _Requirements: 7.1, 7.5, 7.6_
  - [x] 14.3 Build the ticket detail dialog
    - Load with `GET /tickets/{id}` and show all fields; status select, resolver note textarea; "Nhận xử lý" sets resolver to the current user and status `in-progress`; "Hoàn thành" sets status `done` and saves the note; "Lưu" saves status and note; refresh the list item after each update
    - _Requirements: 9.1, 9.5, 9.8, 9.9_
  - [x] 14.4 Review all rendering code for safe DOM usage
    - Confirm no user-supplied value reaches `innerHTML`, `outerHTML` or `insertAdjacentHTML`; add a test or grep check in `frontend/test/` that fails on these APIs in `public/js/`
    - _Requirements: 15.3_

- [x] 15. Checkpoint - Verify the frontend locally
  - Run `npm test` in `frontend/`. Serve with `python3 -m http.server 5500 -d frontend/public` and walk through register, verify, login, list, filter, create, take, note, done and logout against the deployed backend. Ensure all tests pass, ask the user if questions arise.

- [x] 16. Implement frontend hosting deployment
  - [x] 16.1 Write `scripts/deploy-frontend.sh`
    - Fail with guidance if `frontend/public/config.js` is missing; zip only `frontend/public` contents into a temp file; `aws amplify create-deployment`; upload with `curl -T` to `zipUploadUrl`; `aws amplify start-deployment`; poll `aws amplify get-job` until done; print `AmplifyUrl` or exit non-zero with job status
    - _Requirements: 14.1, 14.2, 14.3, 14.4_

- [x] 17. Implement teardown and documentation
  - [x] 17.1 Write `scripts/destroy.sh`
    - Prompt the user to type the stack name; abort without changes on mismatch; on match `delete-stack`, `wait stack-delete-complete`, then empty and delete the artifact bucket
    - _Requirements: 16.1, 16.2, 16.3_
  - [x] 17.2 Write `README.md`
    - Overview and architecture diagram; prerequisites (AWS CLI v2, Node.js 26, jq, cfn-lint, zip, curl); run order deploy-infra → smoke-test → seed-tickets → deploy-frontend; local development; running tests; demo walkthrough; teardown
    - _Requirements: 16.4, 16.5_
  - [x] 17.3 Lint the shell scripts
    - Run `shellcheck scripts/*.sh scripts/lib/*.sh` if available and fix findings
    - _Requirements: 13.5_

- [x] 18. Final checkpoint - End-to-end verification
  - With user confirmation, run `scripts/deploy-frontend.sh` and repeat the browser walkthrough on the Amplify URL. Check that a request with any `Origin` receives `Access-Control-Allow-Origin: *` and that a ticket titled `<img src=x onerror=alert(1)>` shows as plain text. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional property-based tests and can be skipped for a faster MVP; the required unit tests still cover the main behavior.
- Each task references the requirements it satisfies for traceability.
- Checkpoints that touch AWS (tasks 8, 11, 15, 18) must ask the user before running.
- Verify CloudFormation properties, CLI options and Lambda runtime details against current AWS documentation during implementation instead of relying on memory.
## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "2.5", "2.7"] },
    { "id": 3, "tasks": ["2.6", "2.8", "2.9", "2.10"] },
    { "id": 4, "tasks": ["2.11"] },
    { "id": 5, "tasks": ["3.1"] },
    { "id": 6, "tasks": ["3.2", "3.3"] },
    { "id": 7, "tasks": ["3.4", "3.5", "3.6"] },
    { "id": 8, "tasks": ["4"] },
    { "id": 9, "tasks": ["5.1"] },
    { "id": 10, "tasks": ["5.2", "5.3"] },
    { "id": 11, "tasks": ["6.1"] },
    { "id": 12, "tasks": ["6.2"] },
    { "id": 13, "tasks": ["7.1"] },
    { "id": 14, "tasks": ["7.2", "7.3"] },
    { "id": 15, "tasks": ["8"] },
    { "id": 16, "tasks": ["9.1", "10.1"] },
    { "id": 17, "tasks": ["9.2"] },
    { "id": 18, "tasks": ["9.3", "9.4", "9.5", "9.6", "10.2", "10.4"] },
    { "id": 19, "tasks": ["10.3", "10.5"] },
    { "id": 20, "tasks": ["11"] },
    { "id": 21, "tasks": ["12.1", "12.3", "12.5", "13.1", "13.3"] },
    { "id": 22, "tasks": ["12.2", "12.4", "12.6", "12.7", "13.2"] },
    { "id": 23, "tasks": ["13.4"] },
    { "id": 24, "tasks": ["14.1"] },
    { "id": 25, "tasks": ["14.2", "14.3"] },
    { "id": 26, "tasks": ["14.4"] },
    { "id": 27, "tasks": ["15"] },
    { "id": 28, "tasks": ["16.1", "17.1", "17.2"] },
    { "id": 29, "tasks": ["17.3"] },
    { "id": 30, "tasks": ["18"] }
  ]
}
```