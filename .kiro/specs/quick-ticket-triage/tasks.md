# Implementation Plan: AWS Quick Ticket Triage

## Overview

Build order:
1. Backend domain and router changes, covered by tests, with the existing tests kept green.
2. The old spec updated to match.
3. Infrastructure and deploy script changes.
4. The Web_App "Gợi ý AI" field.
5. The `quick/` folder libraries and tests, then its scripts.
6. The Rules_Space files, prompts and runbooks.
7. Manual Quick console checkpoints for the connector, Phase 1, Phase 2 and Phase 3.

All code is JavaScript ES modules on Node.js 26 or Bash. Tests use `node --test` and `fast-check`. Only `README.md` stays at the repository root.

Two rules apply throughout:
- No change may break the current Web_App or API contract. After every backend task, run `npm test` in `backend/`, `frontend/` and `scripts/seed/`.
- Tasks that touch a real AWS account or the Quick console are checkpoints. They need the user's confirmation before they run.

## Tasks

- [x] 1. Extend the ticket domain module for triage
  - [x] 1.1 Add patchable `category` and `aiSuggestion` in `backend/src/domain.mjs`
    - Add `LIMITS.aiSuggestion = 4000`. Extend `PATCH_FIELDS` with `category` and `aiSuggestion`.
    - In `validatePatch`, reject an invalid `category` with `INVALID_ENUM`/`category`. Reject an `aiSuggestion` that is not a string or is over 4000 characters with `TOO_LONG`/`aiSuggestion`. Keep all existing checks and their order, with the new checks after them.
    - Make `buildNewTicket` set `aiSuggestion: ''`.
    - Make `withComputed` return `aiSuggestion: typeof ticket.aiSuggestion === 'string' ? ticket.aiSuggestion : ''`.
    - Leave `applyPatch` unchanged.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9_
  - [ ]* 1.2 Write property test for patch validation
    - **Property 3: Patch validation accepts exactly valid input**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
  - [ ]* 1.3 Write property test for immutable and untouched fields
    - **Property 4: Patch preserves immutable and untouched fields**
    - **Validates: Requirements 3.5, 3.6, 3.9**
  - [ ]* 1.4 Write property test for legacy patch equivalence
    - **Property 5: Legacy patch equivalence**
    - **Validates: Requirements 1.1, 1.2**
  - [ ]* 1.5 Write property test for AI suggestion normalization
    - **Property 6: AI suggestion normalization**
    - **Validates: Requirements 3.7, 3.8, 1.3**
  - [x] 1.6 Add list query validation and filtering
    - Export `LIST_LIMIT_MAX = 100`, `validateListQuery(query)` and `filterTickets(sorted, { status, limit })`.
    - `query` may be `undefined` or `null`. `limit` must be a string matching `^[1-9][0-9]{0,2}$` and be at most 100. Check the type before applying the regular expression so a numeric value cannot pass through coercion. Unknown keys are ignored.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_
  - [ ]* 1.7 Write property test for list filtering
    - **Property 7: List filtering**
    - **Validates: Requirements 4.1, 4.2, 4.6, 1.4**
  - [ ]* 1.8 Write property test for list query validation
    - **Property 8: List query validation**
    - **Validates: Requirements 4.3, 4.4, 4.5**
  - [x] 1.9 Write unit tests for the new domain boundaries in `backend/test/domain.test.mjs`
    - `aiSuggestion` at 4000 and 4001 characters; every category value; an invalid category; a non-string `aiSuggestion`.
    - `limit` values `0`, `1`, `100`, `101`, `01`, `1.5`, `abc`, and the number `1` (invalid because the value is not a string); each status value; an invalid status.
    - A create input that carries `aiSuggestion` still produces `''`.
    - An old item with no `aiSuggestion` is normalized to `''`.
    - _Requirements: 3.2, 3.3, 3.7, 3.8, 4.3, 4.4_

- [x] 2. Update the Lambda router for access tokens and list filters
  - [x] 2.1 Replace `callerEmail` with `callerIdentity` in `backend/src/router.mjs`
    - Return `{ email, subject }`, where `email` is the non-empty `email` claim or `null`, and `subject` is `email ?? username`. Return `null` when neither claim is non-empty, and the router then returns 401 `UNAUTHORIZED`.
    - In `POST /tickets`, return 401 `UNAUTHORIZED` when `identity.email` is `null`, before parsing the body and before calling `counters.reserve`.
    - Never log claims or tokens.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [x] 2.2 Wire list filters into `GET /tickets`
    - Validate `event.queryStringParameters` with `validateListQuery` and return 400 `{ error, field }` on failure.
    - Otherwise return `filterTickets(sortByCreatedDesc(list), value).map(withComputed)`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6, 1.4_
  - [ ]* 2.3 Write property test for caller identity
    - **Property 1: Caller identity resolution**
    - **Validates: Requirements 2.1, 2.2**
  - [ ]* 2.4 Write property test for create requiring email
    - **Property 2: Create requires email**
    - **Validates: Requirements 2.4, 2.5, 1.2**
  - [x] 2.5 Write router unit tests in `backend/test/router.test.mjs`
    - Extend the `event()` helper so a test can pass a `username`-only claims object and query parameters.
    - With a `username`-only token, GET list, GET by ID and PATCH (including `category`) return 200.
    - With a `username`-only token, POST returns 401 and the counter is not called.
    - Empty claims return 401 on every route.
    - An ID-token request without query parameters returns the same body as before.
    - `?status=open&limit=2` returns the two newest open tickets.
    - `?limit=0` returns 400 `INVALID_LIMIT`.
    - _Requirements: 1.1, 1.2, 1.4, 2.2, 2.3, 2.4, 4.1, 4.2, 4.4_

- [x] 3. Keep the existing spec and tests consistent
  - [x] 3.1 Update the existing tests whose rule changed
    - In `backend/test/domain.property.test.mjs`, move `category` from the immutable list (old Property 6) to the patchable list. Update the allowed-field generator (old Property 8) to include `category` and `aiSuggestion`.
    - Change no other existing test.
    - _Requirements: 1.6_
  - [x] 3.2 Update `.kiro/specs/ticket-management-demo`
    - `requirements.md`: change 3.4 to "no `email` and no `username` claim" and add the POST email rule; change 9.10 to allow `category`; add `aiSuggestion` to 4.1.
    - `design.md`: add the data model row, the PATCH body fields, the query parameters, and the updated Properties 6 and 8.
    - Add a note in each file that points to `.kiro/specs/quick-ticket-triage`.
    - _Requirements: 13.5_

- [x] 4. Checkpoint - Local test suites
  - Run `npm test` in `backend/`, `frontend/` and `scripts/seed/` and make sure everything passes. Ask the user if questions arise.

- [x] 5. Add Cognito OAuth for Quick to the infrastructure
  - [x] 5.1 Update `infra/template.yaml`
    - Add the `QuickRedirectUrls` parameter (`CommaDelimitedList`, default `https://localhost/quick-placeholder`).
    - Add `UserPoolDomain` (`${ProjectName}-${AWS::AccountId}`, `ManagedLoginVersion: 1`).
    - Add `QuickUserPoolClient` with the properties from the design.
    - Add `QuickUserPoolClient` to the `JwtAuthorizer` audience.
    - Add the outputs `CognitoDomainUrl`, `OAuthAuthorizeUrl`, `OAuthTokenUrl`, `QuickClientId` and `QuickRedirectUrls`. Add no secret output.
    - Leave `UserPoolClient` and the Lambda role unchanged.
    - Before writing, check each property name and allowed value against the current CloudFormation docs.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 1.5, 6.1, 14.1, 14.2_
  - [x] 5.2 Update `scripts/deploy-infra.sh`
    - Accept `--quick-redirect-urls <csv>` and the `QUICK_REDIRECT_URLS` environment variable. Pass `QuickRedirectUrls=<csv>` only when one of them is set.
    - Check in the current AWS CLI docs that `deploy` keeps the previous value of a parameter that isn't overridden.
    - Validate the derived domain prefix: no `aws`, `amazon` or `cognito`, and at most 63 characters.
    - Keep the `config.js` output unchanged.
    - _Requirements: 6.2, 1.8, 14.5_
  - [x] 5.3 Lint the template and the script
    - Run `cfn-lint infra/template.yaml`, `aws cloudformation validate-template` and `shellcheck scripts/deploy-infra.sh`, and fix the findings.
    - _Requirements: 5.1, 5.2_

- [x] 6. Show the AI suggestion in the Web_App
  - [x] 6.1 Update `frontend/public/js/i18n.js` and `frontend/public/js/app.js`
    - Add `fields.aiSuggestion: 'Gợi ý AI'` and `list.noSuggestion: 'Chưa có gợi ý'`.
    - In `renderDetail`, add a read-only `detailItem` for `aiSuggestion` that uses the text-only path.
    - Do not change the PATCH bodies the Web_App sends.
    - _Requirements: 12.1, 12.2, 12.3, 12.4_
  - [x] 6.2 Write the frontend tests
    - Extend `frontend/test/i18n.test.mjs` for the new labels.
    - Extend `frontend/test/security.test.mjs` to show that an `aiSuggestion` of `<img src=x onerror=alert(1)>` renders as text, and that an empty or missing `aiSuggestion` shows `Chưa có gợi ý`.
    - _Requirements: 12.1, 12.2, 12.3_

- [x] 7. Create the `quick/` folder libraries
  - [x] 7.1 Scaffold `quick/`
    - Add `package.json` with `"type": "module"`, engines node `>=26`, the scripts `test: node --test` and `build:openapi: node scripts/build-openapi.mjs`, and `fast-check` pinned to the same version as `backend/`.
    - Add `.gitignore` for `generated/` and `node_modules/`.
    - Create the folder layout from the design.
    - _Requirements: 13.1, 13.2, 13.6, 7.9_
  - [x] 7.2 Implement `quick/lib/redirect-urls.mjs`
    - Export `PLACEHOLDER`, `validateRedirectUrl` and `mergeRedirectUrls`.
    - Add the CLI mode `merge <currentCsv> <url>`. It exits with code 2 and prints the reason when a URL is invalid.
    - _Requirements: 6.4, 6.5_
  - [ ]* 7.3 Write property test for redirect URL merge
    - **Property 9: Redirect URL merge**
    - **Validates: Requirements 6.4**
  - [ ]* 7.4 Write property test for redirect URL validation
    - **Property 10: Redirect URL validation**
    - **Validates: Requirements 6.5, 14.5**
  - [x] 7.5 Implement `quick/lib/openapi.mjs` and `quick/lib/openapi-rules.mjs`
    - `buildOpenApi` follows the operation table in the design: inline schemas, no `$ref`, `x-amzn-form-display-name` on each `updateTicket` body field, and `x-amzn-operation-type: write` on `updateTicket`.
    - `validateQuickOpenApi` implements validator checks 1–10 from the design, including the `updateTicket` operation type and all five form labels.
    - Write all descriptions in English and make each one self-contained.
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 6.6, 14.3_
  - [ ]* 7.6 Write property test for the generated spec
    - **Property 11: Generated spec satisfies Quick rules**
    - **Validates: Requirements 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 6.6**
  - [ ]* 7.7 Write property test for the validator
    - **Property 12: Validator detects forbidden constructs**
    - **Validates: Requirements 7.8**
  - [x] 7.8 Write unit tests in `quick/test/openapi.test.mjs` and `quick/test/redirect-urls.test.mjs`
    - One failing example per validator rule, including a missing or invalid `x-amzn-operation-type` and a missing or empty `x-amzn-form-display-name`.
    - The generated spec has exactly three operations and no `POST`.
    - Merge examples: the placeholder only; the placeholder plus a real URL; a duplicate; `http://`; a URL with a comma.
    - _Requirements: 7.3, 7.8, 6.4, 6.5_

- [x] 8. Create the `quick/` folder scripts
  - [x] 8.1 Implement `quick/scripts/build-openapi.mjs`
    - Read `ApiUrl`, `OAuthAuthorizeUrl` and `OAuthTokenUrl` with `aws cloudformation describe-stacks`, passing the region and stack name from arguments or environment variables. Call the AWS CLI with `execFile`, never through a shell.
    - Build the spec and validate it. Print the violations and exit non-zero on failure. Otherwise write `quick/generated/ticket-api.openapi.json`.
    - _Requirements: 7.1, 7.8, 7.9_
  - [x] 8.2 Implement `quick/scripts/show-oauth-config.sh`
    - Source `scripts/lib/common.sh` and print the connector form values.
    - Print the client secret only with `--show-secret`. Never write it to disk.
    - _Requirements: 8.3, 5.7_
  - [x] 8.3 Implement `quick/scripts/add-redirect-url.sh <url>`
    - Read the `QuickRedirectUrls` output and merge with `node quick/lib/redirect-urls.mjs merge`.
    - Exit without deploying when the URL is invalid or already registered.
    - Otherwise call `scripts/deploy-infra.sh --quick-redirect-urls "<merged>"` and pass through `--stack-name` and `--region`.
    - _Requirements: 6.3, 6.4, 6.5, 14.5_
  - [x] 8.4 Implement `quick/scripts/oauth-check.sh`
    - Print the authorize URL, read a pasted code, exchange it at the token URL with HTTP Basic client authentication, and call `GET /tickets?limit=1`.
    - Print status codes only. Never print or store tokens or the secret.
    - _Requirements: 5.8, 5.7_
  - [x] 8.5 Lint the shell scripts
    - Run `shellcheck quick/scripts/*.sh` and fix the findings.
    - _Requirements: 14.5_

- [~] 9. Checkpoint - Deploy and verify on AWS (needs user confirmation)
  - With user confirmation:
    1. Run `scripts/deploy-infra.sh`.
    2. Run the existing `scripts/smoke-test.sh` unchanged.
    3. Sign in to the Web_App, list tickets and update one ticket.
    4. Run `quick/scripts/oauth-check.sh` and expect 200.
    5. Run `npm --prefix quick run build:openapi` and expect a spec with no violations.
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 1.7, 5.8, 7.1_

- [x] 10. Write the Rules_Space files
  - [x] 10.1 Write `quick/space/01-category-guide.md`, `02-priority-sla-rules.md`, `03-resolution-playbook.md` and `04-escalation-rules.md`
    - Write the rules in English, with Vietnamese note templates and signal keywords, for the demo company (agriculture and food manufacturing).
    - Use one `##` section per category or rule, so the flow can cite a rule as `file#section`.
    - Match the enums, the SLA hours (4, 24 and 72) and the field limits. State that priority can't be changed through the API.
    - _Requirements: 11.1, 11.2_
  - [x] 10.2 Write `quick/test/rules-consistency.test.mjs`
    - Check that every category and status value appears in the rule files, that the SLA hours match `SLA_HOURS` in `backend/src/domain.mjs`, and that no rule file uses an unknown enum value.
    - _Requirements: 11.2_

- [x] 11. Write the Quick prompts
  - [x] 11.1 Write `quick/prompts/flow-create.md` and `quick/prompts/flow-agent-step.md`
    - Use the step list, output fields, `aiSuggestion` format, validations, Max retries 2 and capabilities from the design.
    - Inline the category guide so Phase 1 works without the Space.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.7_
  - [x] 11.2 Write `quick/prompts/flow-batch-mode.md`
    - When `ticketId` is empty: `listTickets` with `status=open&limit=10`, then a loop with concurrency 1.
    - _Requirements: 10.1_
  - [x] 11.3 Write `quick/prompts/flow-use-space.md` and `quick/prompts/agent-instructions.md`
    - Cover adding the Space to the flow, the `Rule: file#section` requirement, and the agent's instructions, welcome message, starter prompts and capabilities.
    - _Requirements: 11.3, 11.4, 11.5, 11.6_

- [x] 12. Write the Quick runbooks
  - [x] 12.1 Write `quick/docs/01-connector.md`
    - Cover import, the Custom OAuth app form, registering the redirect URL, the per-user sign-in pop-up, token refresh and Re-Connect, sharing, and approval on `updateTicket` with Smart Approvals off.
    - Include Test action APIs, troubleshooting, the data-Region note, and the shared secret and its rotation (check the current Cognito docs first).
    - _Requirements: 8.1, 8.2, 8.4, 8.5, 14.4, 14.6_
  - [x] 12.2 Write `quick/docs/02-flow-manual.md`
    - Cover creating, testing and publishing the flow, with test cases for approve-with-edit, deny, not-found and category correction.
    - _Requirements: 9.5, 9.6, 9.7, 9.8_
  - [x] 12.3 Write `quick/docs/03-routine.md`
    - Cover the batch-mode change, republishing, routine setup (owner's time zone, Manual input off, approval under **Uses**), the Mission Control test, sign-in expiry and agent hours.
    - _Requirements: 10.2, 10.3, 10.4, 10.5_
  - [x] 12.4 Write `quick/docs/04-space-and-agent.md`
    - Cover creating the Space and uploading the files, the flow change, creating and publishing the agent, and the test cases, including the rule-change test.
    - _Requirements: 11.3, 11.5, 11.6, 11.7_
  - [x] 12.5 Write `quick/docs/demo-script.md`
    - A 15-minute live walkthrough covering all three phases and the Web_App result.
    - _Requirements: 13.4_

- [x] 13. Write the READMEs
  - [x] 13.1 Write `quick/README.md`
    - Cover the architecture diagram, prerequisites (a Quick Enterprise account in any Region, Author role or higher, AWS CLI, Node.js 26, jq), the run order, the folder map and links to the docs.
    - _Requirements: 13.4_
  - [x] 13.2 Add an "AWS Quick integration" section to the root `README.md`
    - Link to `quick/README.md`. Add `aiSuggestion` and the new query parameters to the API table. Add no files at the root.
    - _Requirements: 13.2, 13.3_

- [~] 14. Checkpoint - Create the Ticket_Connector in Quick (manual, needs user confirmation)
  - Follow `quick/docs/01-connector.md` in the demo Quick_Account. Confirm that Test action APIs works for `listTickets` and `getTicket`, and that `updateTicket` shows the approval form.
  - If the import or the list parsing fails, apply the `listTickets` response fallback from the design. Then rerun the `quick` tests and record the result in `01-connector.md`.
  - Ask the user if questions arise.
  - _Requirements: 7.3, 8.1, 8.4_

- [~] 15. Checkpoint - Phase 1 manual flow (manual, needs user confirmation)
  - Build and publish the Triage_Flow from the prompts, and run the four test cases from `02-flow-manual.md`. Check the approved result in the Web_App, including "Gợi ý AI".
  - Update the prompts if a test fails. Ask the user if questions arise.
  - _Requirements: 9.3, 9.4, 9.5, 9.6, 9.7, 12.1_

- [~] 16. Checkpoint - Phase 2 routine (manual, needs user confirmation)
  - Apply batch mode, republish, create the routine and trigger it once. Check the **Needs input** items in Mission Control and that tickets you didn't approve are unchanged.
  - Ask the user if questions arise.
  - _Requirements: 10.1, 10.2, 10.3, 10.4_

- [~] 17. Checkpoint - Phase 3 Space and agent (manual, needs user confirmation)
  - Create the Space and the agent, and run the test cases from `04-space-and-agent.md`, including the rule-change test.
  - Ask the user if questions arise.
  - _Requirements: 11.3, 11.4, 11.6, 11.7_

- [~] 18. Final checkpoint - End-to-end demo
  - Run `quick/docs/demo-script.md` from start to finish. Run every local test suite and `scripts/smoke-test.sh` once more.
  - Confirm that the repository root contains only `README.md` and folders, and that no secret appears in any file (`grep` for the client secret value).
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 1.6, 1.7, 5.7, 13.2_

## Notes

- Tasks marked with `*` are optional property-based tests and can be skipped for a faster MVP; the required unit tests still cover the main behavior.
- Each task references the requirements it satisfies for traceability.
- Checkpoints 9 and 14–18 touch AWS or the Quick console and must ask the user before running.
- Verify CloudFormation properties, CLI behavior, Cognito domain rules and Quick console steps against current AWS documentation during implementation instead of relying on memory. Quick is a fast-changing service; update the runbooks if the console differs.
- The Quick_Account can be in any Region; only its Redirect_URL needs to be registered with `add-redirect-url.sh`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.6"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "1.5", "1.7", "1.8", "1.9", "2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "3.1"] },
    { "id": 3, "tasks": ["2.5", "3.2"] },
    { "id": 4, "tasks": ["4"] },
    { "id": 5, "tasks": ["5.1", "6.1", "7.1"] },
    { "id": 6, "tasks": ["5.2", "6.2", "7.2", "7.5", "10.1"] },
    { "id": 7, "tasks": ["5.3", "7.3", "7.4", "7.6", "7.7", "7.8", "8.1", "8.2", "10.2", "11.1"] },
    { "id": 8, "tasks": ["8.3", "8.4", "11.2", "11.3", "12.1"] },
    { "id": 9, "tasks": ["8.5", "12.2", "12.3", "12.4"] },
    { "id": 10, "tasks": ["12.5", "13.1"] },
    { "id": 11, "tasks": ["13.2"] },
    { "id": 12, "tasks": ["9"] },
    { "id": 13, "tasks": ["14"] },
    { "id": 14, "tasks": ["15"] },
    { "id": 15, "tasks": ["16"] },
    { "id": 16, "tasks": ["17"] },
    { "id": 17, "tasks": ["18"] }
  ]
}
```
