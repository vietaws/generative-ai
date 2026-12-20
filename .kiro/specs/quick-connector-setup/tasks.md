# Implementation Plan: AWS Quick Connector Setup Page

## Overview

Add an authenticated AWS Quick setup view to the existing Web_App. The implementation uses three authenticated setup API routes, a Web_Client ID-token check, runtime Cognito secret retrieval, and an authenticated OpenAPI download backed by the canonical `quick/lib` generator.

Build order:

1. Backend configuration/secret module and its tests.
2. Router and Lambda wiring.
3. Infrastructure, IAM and Lambda packaging that includes `quick/lib`.
4. Authenticated frontend API client.
5. Accessible Quick setup view and browser tests.
6. Documentation and old-spec synchronization.
7. Local regression checkpoint.
8. AWS/Quick deployment checkpoint (requires user confirmation).

All code is JavaScript ES modules on Node.js 26 or Bash. Tests use `node --test` and `fast-check`. Only `README.md` remains at the repository root. No real client secret may appear in source, tests, fixtures, generated files or logs.

## Tasks

- [x] 1. Implement the backend Quick setup module
  - [x] 1.1 Create `backend/src/quick-setup.mjs`
    - Export `isWebSession(claims, webClientId)`: true only for `token_use === 'id'` and an exact `aud === webClientId`; do not use `client_id` as a substitute and do not add a role/group check.
    - Export `readQuickConfig(env)`: return `{ baseUrl, clientId, domainUrl, authorizationUrl, tokenUrl, redirectUrls }` from `QUICK_API_URL`, `QUICK_CLIENT_ID`, `COGNITO_DOMAIN_URL`, `OAUTH_AUTHORIZE_URL`, `OAUTH_TOKEN_URL` and `QUICK_REDIRECT_URLS`. Validate required values and HTTPS URLs, split redirect URLs on commas, preserve order, and never return a secret property.
    - Export `createQuickSetup({ env, describeUserPoolClient })` with `getPublicConfig()`, `getOpenApiDocument()` and `getClientSecret()`.
    - Import `buildOpenApi` and `validateQuickOpenApi` from the canonical `../../quick/lib/openapi.mjs` and `openapi-rules.mjs`; validate before returning a document.
    - `getClientSecret()` calls the injected Cognito function with `QUICK_USER_POOL_ID` and `QUICK_CLIENT_ID`, returns a non-empty string or `null`, and never logs or throws the secret.
    - Keep non-secret configuration independent of Cognito and secret availability.
    - _Requirements: 2.1, 2.4, 4.3, 4.9, 5.5, 6.1, 6.2, 6.6_
  - [x] 1.2 Write property test for public configuration
    - **Property 1: Public configuration is complete and secret-free**
    - Generate valid deployment configurations and secret availability states; assert exact field mapping, redirect order and absence of any secret property/value.
    - **Validates: Requirements 2.1, 2.4, 5.5, 6.6**
  - [x] 1.3 Write property test for Web session authorization
    - **Property 2: Only Web_Client ID tokens open setup operations**
    - Generate `token_use`, `aud`, `client_id`, email/username and group/role claims; assert that only a Web_Client ID token with a usable caller identity passes.
    - **Validates: Requirements 4.3, 4.9, 5.1**
  - [x] 1.4 Write property test for secret pass-through and unavailable behavior
    - **Property 3: Secret pass-through and unavailable behavior are exact**
    - Generate non-empty and missing/empty/`None`/`null` Cognito results; assert exact pass-through or `SECRET_UNAVAILABLE`, never a placeholder or stale value.
    - **Validates: Requirements 4.4, 6.1, 6.2**
  - [x] 1.5 Write unit tests for the Quick setup module
    - Add `backend/test/quick-setup.test.mjs` with fake Cognito and environment objects.
    - Cover missing/invalid environment values, placeholder and real redirect lists, Web ID tokens, Quick ID/access tokens, absent groups, exact secret pass-through, missing secrets and no secret field in public configuration.
    - Verify OpenAPI generation calls the canonical generator and rejects an invalid document without returning it.
    - _Requirements: 2.1, 2.4, 4.3, 4.4, 4.9, 5.1, 6.1, 6.2, 6.6_

- [x] 2. Wire setup routes into the Lambda router and entry point
  - [x] 2.1 Add setup routes to `backend/src/router.mjs`
    - Accept an injected `quickSetup` service in `createRouter` and add `GET /quick/config`, `GET /quick/openapi.json` and `GET /quick/config/secret`.
    - Keep the existing initial Caller_Identity check; on setup routes require `isWebSession`, otherwise return `403 { "error": "FORBIDDEN" }` for a valid non-Web token and preserve `401 UNAUTHORIZED` when identity is absent.
    - Return `403 FORBIDDEN` for every authenticated non-Web token and do not check groups or roles.
    - Return `503 { "error": "SECRET_UNAVAILABLE" }` when `getClientSecret()` returns `null`.
    - Extend the response helper with optional extra headers while keeping existing response headers unchanged.
    - Return the OpenAPI response as an attachment named `ticket-api.openapi.json` with `application/json; charset=utf-8` and `Cache-Control: no-store`.
    - Sanitize logged errors: never log authorization headers, tokens, secrets or complete secret-bearing responses.
    - Do not add these routes to the Quick connector OpenAPI document.
    - _Requirements: 3.3, 3.4, 4.3, 4.4, 4.9, 5.1, 5.6, 6.2_
  - [x] 2.2 Wire `backend/src/index.mjs` and dependencies
    - Read `WEB_CLIENT_ID`, `QUICK_CLIENT_ID`, `QUICK_USER_POOL_ID` and all non-secret Quick configuration environment values.
    - Create a `CognitoIdentityProviderClient` and pass an injected `DescribeUserPoolClientCommand` sender to `createQuickSetup`.
    - Add `@aws-sdk/client-cognito-identity-provider` as an exact development dependency at the same version as the existing AWS SDK packages and update the lockfile.
    - Do not put the secret in environment variables or exports, and keep existing ticket repository construction unchanged.
    - _Requirements: 5.4, 5.5, 5.6_
  - [x] 2.3 Write property test for secret-free diagnostics
    - **Property 5: Secrets never escape through errors or diagnostics**
    - Generate sentinel secrets/tokens and Cognito/configuration/OpenAPI failures; assert serialized responses and captured logs contain neither the secret nor authorization values.
    - **Validates: Requirements 4.5, 5.6**
  - [x] 2.4 Write property test for existing ticket API compatibility
    - **Property 6: Existing ticket API behavior is preserved**
    - Exercise existing ticket routes with Web ID tokens, Web access tokens, Quick access tokens and username-only claims; assert prior status/body behavior and unchanged ticket payloads.
    - **Validates: Requirements 5.3, 5.7, 9.8**
  - [x] 2.5 Write router and Lambda wiring tests
    - Extend `backend/test/router.test.mjs` with a fake `quickSetup` service and claims containing `token_use`, `aud`, `client_id`, email and username.
    - Verify config success and shape, OpenAPI attachment headers/body, secret success, missing-secret 503, Quick token 403, anonymous 401 and absence of group checks.
    - Verify the existing ticket route tests continue to pass and that setup failures do not alter ticket responses.
    - _Requirements: 2.1, 3.3, 4.3, 4.4, 4.9, 5.1, 5.3, 5.7, 6.2_

- [x] 3. Add infrastructure and package the canonical OpenAPI generator
  - [x] 3.1 Update `infra/template.yaml`
    - Add `cognito-idp:DescribeUserPoolClient` on `!GetAtt UserPool.Arn` to `TicketsFunctionRole`; add no other IAM action.
    - Add environment variables `WEB_CLIENT_ID`, `QUICK_CLIENT_ID`, `QUICK_USER_POOL_ID`, `QUICK_API_URL`, `COGNITO_DOMAIN_URL`, `OAUTH_AUTHORIZE_URL`, `OAUTH_TOKEN_URL` and `QUICK_REDIRECT_URLS` using the same expressions as the corresponding outputs/resources.
    - Add JWT-authorized API Gateway routes for `GET /quick/config`, `GET /quick/openapi.json` and `GET /quick/config/secret` using the existing integration.
    - Add no secret environment variable or stack output and leave ticket routes and existing permissions unchanged.
    - Verify the IAM action/resource and all CloudFormation properties against current AWS documentation before writing.
    - _Requirements: 5.1, 5.4, 5.5_
  - [x] 3.2 Add a testable Lambda staging helper and update `scripts/deploy-infra.sh`
    - Add `scripts/stage-lambda.mjs` (or equivalent Node.js helper) that copies `backend/src/` to `lambda/backend/src/` and only the two canonical `quick/lib` OpenAPI files to `lambda/quick/lib/`, then writes a temporary template with `Code: ./lambda` and `Handler: backend/src/index.handler`.
    - Call the helper from `scripts/deploy-infra.sh` before `aws cloudformation package`; keep the existing validate, bucket, parameter override, `config.js` and deploy steps.
    - Preserve the relative `../../quick/lib` import layout, clean staging through the existing temp-directory trap, and fail clearly if an expected source/template line is missing.
    - Do not copy tests, generated files, `.env` files, credentials or secrets into the bundle.
    - _Requirements: 3.6, 5.4, 5.5_
  - [x] 3.3 Write property test for website/CLI OpenAPI parity
    - **Property 4: Website and CLI OpenAPI generation are identical and valid**
    - Generate valid HTTPS API/authorization/token URLs; assert deep equality with `buildOpenApi`, zero validator violations, exactly the three ticket operations, no setup operations/secrets, and the required attachment filename.
    - **Validates: Requirements 3.3, 3.4, 3.5, 3.6, 5.2**
  - [x] 3.4 Write Lambda staging tests
    - Add `scripts/test/stage-lambda.test.mjs` and run it with `node --test scripts/test/*.test.mjs`.
    - Assert the staged bundle contains `backend/src/index.mjs`, `backend/src/quick-setup.mjs`, `quick/lib/openapi.mjs` and `quick/lib/openapi-rules.mjs`; uses `backend/src/index.handler`; preserves the relative import layout; and excludes tests, `.env`, credentials and secret fixtures.
    - Test missing-source failure and clean up temporary directories.
    - _Requirements: 3.6, 9.7_
  - [x] 3.5 Lint the infrastructure and deployment scripts
    - Run `cfn-lint infra/template.yaml`, read-only `aws cloudformation validate-template`, `shellcheck scripts/deploy-infra.sh` and `node --check scripts/stage-lambda.mjs`; fix findings.
    - Confirm the IAM diff is only `cognito-idp:DescribeUserPoolClient` on the user pool and that no output/environment/static asset contains a secret.
    - Do not deploy or modify live AWS resources.
    - _Requirements: 5.4, 5.5, 9.7_

- [x] 4. Add authenticated frontend API operations
  - [x] 4.1 Extend `frontend/public/js/api.js`
    - Refactor the existing private request logic into an authenticated fetch helper that preserves the current 401 refresh/retry behavior and exports `getQuickConfig()`, `getQuickSecret()` and `downloadOpenApi()`.
    - `downloadOpenApi()` calls `GET /quick/openapi.json`, parses non-OK responses as API errors, returns a Blob only for success, and never puts the token in a URL.
    - Keep existing ticket API function signatures and behavior unchanged.
    - _Requirements: 3.2, 4.2, 4.4_
  - [x] 4.2 Write frontend API tests
    - Add `frontend/test/api.test.mjs` with mocked fetch/session storage.
    - Verify all setup requests send the ID token in the Authorization header, 401 refresh/retry still works, download success returns a Blob, non-OK downloads throw the API error, and no token/secret appears in URLs.
    - _Requirements: 3.2, 3.7, 4.4_

- [x] 5. Build the authenticated Quick setup view
  - [x] 5.1 Implement `frontend/public/js/quick-setup.js`, HTML, app integration, i18n and styles
    - Add the authenticated header action, `ticket-workspace` wrapper and sibling `quick-setup-view`; preserve ticket list/filter/selection state when switching views and provide a back action.
    - Render Base URL, Client ID, Domain URL, Authorization URL and Token URL as labelled read-only values with copy actions; show the **Public OAuth client** unchecked explanation.
    - Display registered redirect URLs in order, show the no-real-callback explanation for placeholder-only state, and explain that Quick's exact pre-filled Redirect URL must be registered by the owner with `add-redirect-url.sh`.
    - Implement authenticated OpenAPI download with a temporary object URL and fixed `ticket-api.openapi.json` filename; do not save non-OK responses.
    - Implement explicit reveal/copy secret actions using `getQuickSecret()`, keep the secret only in a closure/in-memory field, never write it to browser storage/URLs/HTML attributes, and clear it on hide, close, sign-out, session expiry and late-response completion after close.
    - Show the shared-secret warning and rotation guidance for `SECRET_UNAVAILABLE`; do not include a browser action that deploys infrastructure or accepts a manually typed secret.
    - Add accessible labels, keyboard-operable controls, status announcements, clipboard fallback/manual-copy guidance, responsive styling and text/value-only rendering.
    - Ensure `showAuthView`, sign-out and `handleExpiredSession` clear the secret and hide setup.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 3.1, 3.2, 4.1, 4.2, 4.5, 4.6, 4.7, 4.8, 6.3, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6_
  - [x] 5.2 Write property tests for browser secret lifecycle, inert rendering and redirects
    - **Property 7: Browser secret lifecycle has no persistence**
    - **Property 8: Configuration and secrets render as inert text**
    - **Property 9: Redirect display reflects registration state**
    - Generate action sequences, markup-like values and redirect lists; assert no browser storage/URL/attribute/log persistence, no secret after close/sign-out/expiry, text/value-only rendering and correct placeholder handling.
    - **Validates: Requirements 2.4, 2.5, 2.6, 4.5, 4.6, 7.3, 7.6**
  - [x] 5.3 Write frontend setup tests
    - Add `frontend/test/quick-setup.test.mjs` using the existing TestNode/mocked-fetch pattern.
    - Cover authenticated entry, config rendering/copy, placeholder warning, secret hidden until requested, reveal/copy/hide/close/sign-out clearing, no secret in session/local storage or URLs, download success/failure, `SECRET_UNAVAILABLE`, clipboard fallback, keyboard labels/status and HTML-like secret values.
    - Extend `frontend/test/security.test.mjs` and `i18n.test.mjs`; keep the existing no-`innerHTML` checks.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.2, 2.3, 2.5, 2.8, 3.2, 3.7, 4.1, 4.2, 4.5, 4.6, 6.3, 7.1, 7.2, 7.5, 7.6_

- [x] 6. Update documentation and the existing Quick spec
  - [x] 6.1 Update `quick/README.md` and `quick/docs/01-connector.md`
    - Document the authenticated website alternative to `build-openapi.mjs` and `show-oauth-config.sh`, the exact field mapping, Public OAuth client unchecked, exact Quick Redirect URL registration, shared-secret warning and post-rotation limitation.
    - State that the website flow is for trusted demo users and seed data only and that the connector still exposes only the three ticket actions.
    - Keep all existing commands accurate and do not include any real secret.
    - _Requirements: 8.1, 8.2, 8.3, 8.4_
  - [x] 6.2 Update root README and `.kiro/specs/quick-ticket-triage`
    - Add a short link from root `README.md` to the Quick setup instructions; add no root file.
    - Update the old spec's Requirement 14.2 and design to record the narrow `DescribeUserPoolClient` exception and reference `quick-connector-setup`.
    - Keep old Requirement 5.7's prohibition on secrets in stack outputs, generated files, logs and committed files; clarify that the new authenticated runtime endpoint is the sole self-service secret path.
    - _Requirements: 8.5, 8.6_

- [x] 7. Checkpoint - Local regression suites
  - Run `npm --prefix backend test`, `npm --prefix frontend test`, `npm --prefix scripts/seed test`, `npm --prefix quick test` and `node --test scripts/test/*.test.mjs`.
  - Confirm all tests pass, no real AWS/Quick call is needed for this checkpoint, and no secret appears in source, fixtures or generated artifacts.
  - Ask the user if questions arise.
  - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8_

- [x] 8. Checkpoint - Deploy and verify Quick setup (requires user confirmation)
  - After explicit confirmation, run `scripts/deploy-infra.sh --stack-name ticket-demo --region ap-southeast-1`, then `scripts/deploy-frontend.sh --stack-name ticket-demo --region ap-southeast-1`.
  - Run the existing `scripts/smoke-test.sh` unchanged.
  - Sign in to the Web_App with a test user; open AWS Quick setup; verify non-secret copy, secret reveal/copy, and authenticated `ticket-api.openapi.json` download.
  - Import the downloaded file into a test Quick connector and verify `listTickets` and `getTicket`; verify `updateTicket` still requires approval.
  - Use test users and demo data only. Do not rotate or delete live client secrets without separate explicit confirmation; if that optional check is not approved, record it as not run.
  - _Requirements: 9.9_

## Notes

- Tasks marked with `*` are optional property-based tests and can be skipped for a faster MVP; the required unit/integration tests still cover the main behavior.
- Each task references the requirements it satisfies for traceability.
- Checkpoint 8 creates or updates live AWS resources and changes the Quick/Amplify configuration; it must ask the user before running.
- Do not rotate or delete a live Cognito client secret as an implicit test step. Doing so can break every existing Quick connector and requires separate confirmation.
- The all-authenticated-users secret access model is a demo trust decision. Do not describe it as per-user or production-grade isolation.
- The downloaded OpenAPI document must remain secret-free and contain exactly the three existing ticket operations.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "1.5", "2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "3.1", "4.1"] },
    { "id": 3, "tasks": ["2.5", "3.2", "3.3", "4.2", "5.1", "5.2"] },
    { "id": 4, "tasks": ["3.4", "3.5", "5.3", "6.1", "6.2"] },
    { "id": 5, "tasks": ["7"] },
    { "id": 6, "tasks": ["8"] }
  ]
}
```
