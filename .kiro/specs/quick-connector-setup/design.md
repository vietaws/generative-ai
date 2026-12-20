# Design Document

## Overview

This feature adds an authenticated **AWS Quick setup** view to the existing Web_App. The view gives a signed-in user the current Custom OAuth app values, a secret-free OpenAPI download, and an explicit reveal/copy action for the shared Quick_Client secret.

The implementation has four parts:

1. **Backend configuration module and routes** (`backend/src/`): return non-secret configuration, generate the OpenAPI document, and retrieve the Quick_Client secret from Cognito only for a Web_Client ID token.
2. **Infrastructure** (`infra/template.yaml`): supply non-secret configuration to Lambda, add three authenticated API routes, and grant one narrowly scoped `cognito-idp:DescribeUserPoolClient` permission.
3. **Deployment packaging** (`scripts/deploy-infra.sh`): include the canonical `quick/lib` OpenAPI generator in the Lambda artifact without committing a copy or putting secrets in the artifact.
4. **Web_App setup view** (`frontend/public/`): show/copy non-secret values, reveal/copy the secret only in memory, and download the OpenAPI file through authenticated `fetch`.

Key decisions:

| Decision | Choice | Reason |
|---|---|---|
| Secret access | Every authenticated Web_App user, as requested | Matches the requested self-service model and is documented as a demo-only trust boundary |
| Token boundary | Require `token_use: id` and `aud: Web_Client` for all three setup operations | API Gateway validates the JWT, but only Lambda can distinguish a Web_App ID token from a Quick access token |
| Secret source | `DescribeUserPoolClient` at request time | No secret in environment variables, stack outputs, static assets or deployment artifacts |
| Missing rotated secret | Return `SECRET_UNAVAILABLE`; never fall back to a cached/stale value | Cognito does not return added secrets or the original after deletion |
| OpenAPI generation | Keep `quick/lib` canonical and include it in the Lambda bundle | One implementation serves both CLI and website downloads, preventing drift |
| Download transport | Authenticated `fetch` → `Blob` → temporary object URL | A normal link cannot attach the Cognito Authorization header and must not put a token in a URL |
| Configuration source | Lambda environment for non-secret values; Cognito only for the secret | Configuration remains available even if secret retrieval fails or rotation changes access |
| Browser secret storage | Memory only; clear on hide/navigation/sign-out | Avoids persistent exposure in browser storage and URLs |

Verified references:

- `DescribeUserPoolClient` returns `ClientSecret` only for the original secret while it exists; added secrets are never returned and `ListUserPoolClientSecrets` returns metadata only: https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DescribeUserPoolClient.html
- `cognito-idp:DescribeUserPoolClient` is a read action on the `userpool` resource: https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazoncognitouserpools.html
- Quick Custom OAuth app fields and three-legged OAuth behavior: https://docs.aws.amazon.com/quick/latest/userguide/quick-action-auth.html
- Quick OpenAPI required `servers`, security schemes and generated actions: https://docs.aws.amazon.com/quick/latest/userguide/openapi-integration.html

## Architecture

```mermaid
flowchart LR
  subgraph Browser[Authenticated Web_App]
    P[Quick_Setup_Page]
    M[In-memory secret only]
  end
  subgraph API[Ticket_API, ap-southeast-1]
    G[API Gateway JWT authorizer] 
    R[Lambda router]
    Q[quick-setup module]
    C[(Cognito user pool)]
    O[canonical quick/lib/openapi.mjs]
  end
  P -->|GET /quick/config + Web ID token| G --> R --> Q
  P -->|GET /quick/openapi.json + Web ID token| G
  P -->|GET /quick/config/secret + Web ID token| G
  Q -->|non-secret env values| R
  Q -->|DescribeUserPoolClient| C
  Q --> O
  R -->|JSON / attachment / no-store| P
```

### Sequence: non-secret configuration and download

```mermaid
sequenceDiagram
  participant U as Signed-in user
  participant W as Quick_Setup_Page
  participant A as Ticket_API
  participant L as Lambda
  U->>W: Open AWS Quick setup
  W->>A: GET /quick/config (Bearer Web ID token)
  A->>A: Validate JWT
  A->>L: Route with claims
  L->>L: Require token_use=id and aud=Web_Client
  L-->>W: 200 Quick_Config, no-store
  U->>W: Download OpenAPI
  W->>A: GET /quick/openapi.json (Bearer Web ID token)
  A->>L: Route with claims
  L->>L: Build with canonical generator and validate
  L-->>W: 200 application/json attachment
  W->>W: Blob + temporary object URL; revoke after click
```

### Sequence: secret reveal/copy

```mermaid
sequenceDiagram
  participant U as Signed-in user
  participant W as Quick_Setup_Page
  participant A as Ticket_API
  participant L as Lambda
  participant C as Cognito
  U->>W: Reveal secret or Copy secret
  W->>A: GET /quick/config/secret (Bearer Web ID token)
  A->>A: Validate JWT
  A->>L: Claims
  alt not a Web_Client ID token
    L-->>W: 403 FORBIDDEN
  else Web_Client ID token
    L->>C: DescribeUserPoolClient (configured pool/client)
    alt ClientSecret returned
      C-->>L: original secret
      L-->>W: 200 { clientSecret }, no-store
      W->>W: Show or copy in memory only
    else secret absent after rotation/deletion
      C-->>L: no ClientSecret
      L-->>W: 503 SECRET_UNAVAILABLE
      W-->>U: Rotation guidance; no stale value
    end
  end
```

## Components and Interfaces

### `backend/src/quick-setup.mjs` (new)

This module isolates configuration, token classification, secret retrieval and OpenAPI generation from the ticket router.

```js
export function isWebSession(claims, webClientId)
// true only for token_use === 'id' && aud === webClientId

export function readQuickConfig(env)
// { baseUrl, clientId, domainUrl, authorizationUrl, tokenUrl, redirectUrls: string[] }
// throws a non-secret ConfigurationError when a required value is absent/malformed

export function createQuickSetup({ env, describeUserPoolClient })
// returns { getPublicConfig(), getOpenApiDocument(), getClientSecret() }
```

Responsibilities:

- `readQuickConfig` reads `QUICK_API_URL`, `QUICK_CLIENT_ID`, `COGNITO_DOMAIN_URL`, `OAUTH_AUTHORIZE_URL`, `OAUTH_TOKEN_URL` and `QUICK_REDIRECT_URLS`. URLs are validated as HTTPS. `QUICK_REDIRECT_URLS` is split on commas and an empty value becomes `[]`; it does not filter the placeholder because the UI must explain that state accurately.
- `isWebSession` compares exact string values and never treats `client_id` as a substitute for `aud`. There is no group/role check, matching Requirement 4.9.
- `createQuickSetup.getPublicConfig()` returns only the six non-secret fields and never calls Cognito.
- `getOpenApiDocument()` calls the canonical `buildOpenApi({ apiUrl: baseUrl, authorizeUrl, tokenUrl })`, then `validateQuickOpenApi`. Any violation throws before a response is produced.
- `getClientSecret()` calls the injected Cognito function with the configured user pool and Quick client. It returns a non-empty string or `null`. It never logs the returned value.
- Secret strings are never included in thrown errors or diagnostic objects.

The module uses these canonical imports:

```js
import { buildOpenApi } from '../../quick/lib/openapi.mjs';
import { validateQuickOpenApi } from '../../quick/lib/openapi-rules.mjs';
```

The deployment bundle preserves this relative layout, so there is no generated copy in source control.

### `backend/src/index.mjs` (changed)

- Read `WEB_CLIENT_ID`, `QUICK_CLIENT_ID`, `QUICK_USER_POOL_ID` and the non-secret Quick configuration from the environment.
- Create a `CognitoIdentityProviderClient` and a `DescribeUserPoolClientCommand` sender for `quick-setup.mjs`.
- Pass the resulting `quickSetup` service to `createRouter({ tickets, counters, quickSetup })`.
- Keep ticket repository setup unchanged.
- Add `@aws-sdk/client-cognito-identity-provider` to development dependencies at the same exact version as the other AWS SDK packages. The deployed Lambda uses the AWS SDK included in the Node.js runtime, consistent with the existing DynamoDB imports.

### `backend/src/router.mjs` (changed)

Add these exact routes, all behind the existing JWT authorizer:

| Route | Success body/headers | Authorization beyond API Gateway |
|---|---|---|
| `GET /quick/config` | `200` Quick_Config JSON; `Cache-Control: no-store` | Web_Session |
| `GET /quick/openapi.json` | `200` raw OpenAPI JSON; `Content-Type: application/json; charset=utf-8`; `Content-Disposition: attachment; filename="ticket-api.openapi.json"`; `Cache-Control: no-store` | Web_Session |
| `GET /quick/config/secret` | `200 { "clientSecret": "..." }`; `Cache-Control: no-store` | Web_Session |

The router keeps the existing initial Caller_Identity check. A valid token that reaches a setup route but fails `isWebSession` receives `403 FORBIDDEN`. There is no role/group check after the Web_Session check.

The existing `response` helper gains an optional extra-header argument, defaulting to no extra headers so existing responses stay byte-for-byte compatible. The OpenAPI response is serialized JSON; the frontend saves it as a file.

The Quick_Connector OpenAPI document continues to contain only the original three ticket operations. These setup routes are deliberately not added to `quick/lib/openapi.mjs`.

### `infra/template.yaml` (changed)

Add to `TicketsFunctionRole` only:

```yaml
- Effect: Allow
  Action:
    - cognito-idp:DescribeUserPoolClient
  Resource: !GetAtt UserPool.Arn
```

Add these Lambda environment values:

| Variable | Value |
|---|---|
| `WEB_CLIENT_ID` | `!Ref UserPoolClient` |
| `QUICK_CLIENT_ID` | `!Ref QuickUserPoolClient` |
| `QUICK_USER_POOL_ID` | `!Ref UserPool` |
| `QUICK_API_URL` | The same URL expression used by the `ApiUrl` output |
| `COGNITO_DOMAIN_URL` | The same URL expression used by `CognitoDomainUrl` |
| `OAUTH_AUTHORIZE_URL` | The same URL expression used by `OAuthAuthorizeUrl` |
| `OAUTH_TOKEN_URL` | The same URL expression used by `OAuthTokenUrl` |
| `QUICK_REDIRECT_URLS` | `!Join [',', !Ref QuickRedirectUrls]` |

Add `AWS::ApiGatewayV2::Route` resources for `GET /quick/config`, `GET /quick/openapi.json` and `GET /quick/config/secret`, all using `JwtAuthorizer` and `LambdaIntegration`.

No secret is added to outputs or environment variables. Existing `UserPoolClient`, `QuickUserPoolClient`, ticket routes and Lambda DynamoDB permissions remain unchanged. This is the explicit exception to old Requirement 14.2.

### `scripts/deploy-infra.sh` and Lambda staging (changed)

The canonical OpenAPI generator stays in `quick/lib`. Before `aws cloudformation package`, the deploy script calls a testable Node.js staging helper (for example `scripts/stage-lambda.mjs`) that:

1. Creates a temporary Lambda bundle directory.
2. Copies `backend/src/` to `lambda/backend/src/`.
3. Copies only `quick/lib/openapi.mjs` and `quick/lib/openapi-rules.mjs` to `lambda/quick/lib/`.
4. Writes a temporary template in which `Code` points to the staged `lambda/` directory and `Handler` is `backend/src/index.handler`.
5. Leaves the repository template and source folders unchanged.

The resulting layout preserves `../../quick/lib` imports:

```text
lambda/
  backend/src/index.mjs
  backend/src/quick-setup.mjs
  ... other backend modules
  quick/lib/openapi.mjs
  quick/lib/openapi-rules.mjs
```

`aws cloudformation package` runs against the temporary template. The existing `validate-template`, S3 artifact bucket, parameter override, `config.js` and deployment steps remain. Tests verify that the staged bundle contains both canonical generator files and no `.env`, credentials, tests or generated secret files.

### `frontend/public/js/api.js` (changed)

Refactor the existing private request logic into an authenticated fetch helper that can return either parsed JSON or a raw successful response. Preserve current ticket behavior:

```js
export function getQuickConfig()       // GET /quick/config -> object
export function getQuickSecret()       // GET /quick/config/secret -> { clientSecret }
export async function downloadOpenApi() // GET /quick/openapi.json -> Blob, or throws ApiError
```

- Keep the existing 401 refresh-and-retry behavior for all three operations.
- A non-OK download response is parsed as JSON for its error code; it is never returned as a Blob.
- Downloads do not set a custom filename from response headers; the Web_App uses the required fixed filename.
- No token or secret is placed in a query string.

### `frontend/public/js/quick-setup.js` (new)

A small view controller keeps secret lifecycle and browser side effects testable:

```js
export function createQuickSetupView({
  api,
  clipboard,
  saveBlob,
  elements,
  onSessionExpired
})
// returns { open(), close(), clearSecret(), dispose() }
```

Responsibilities:

- Render non-secret values using `textContent` and read-only form control `.value` properties.
- Keep the secret in a closure variable, never in the main ticket state or browser storage.
- Fetch the secret only after **Reveal secret** or **Copy secret**.
- Toggle the secret input between `password` and `text` for reveal/hide. Copy uses the Clipboard API without revealing when the write succeeds.
- On clipboard failure, reveal/select the value and show a manual-copy instruction. Never report success unless the write succeeded or the manual fallback is visible.
- Clear the secret on hide, close, sign-out and session expiry. Aborted/late responses must not repopulate a closed view; use a generation counter or `AbortController`.
- Download through `api.downloadOpenApi()`, then call `saveBlob(blob, 'ticket-api.openapi.json')`. The real `saveBlob` creates and revokes a temporary object URL after the click.
- Display `SECRET_UNAVAILABLE` with a link/anchor to the in-page rotation guidance. The detailed canonical procedure remains in `quick/docs/01-connector.md`.

### `frontend/public/index.html`, `app.js`, `i18n.js`, `styles.css` (changed)

- Add an **AWS Quick setup** button to the authenticated header.
- Wrap the existing ticket page heading/filter/list in a `ticket-workspace` container and add a sibling `quick-setup-view` section. Dialogs remain available only from the ticket view.
- Add the setup sections: download, connector field mapping, registered redirect URLs, secret warning/reveal/copy, public-client checkbox explanation, and concise Quick connection steps.
- Add a back-to-tickets button. Opening setup preserves `state.tickets`, filters and selected ticket; closing returns to the same list.
- Initialize the view lazily on first open, but do not fetch the secret until requested.
- `showAuthView`, sign-out and `handleExpiredSession` call `clearSecret()` and hide the setup view.
- Add all labels/messages to `TEXT.quickSetup`; use the existing `el`, `append`, `clear` and `setVisible` helpers. No HTML injection APIs or new frontend framework.

### API and frontend configuration

`frontend/public/config.js` remains unchanged: it already contains only region, API URL, user pool ID and Web client ID. The browser obtains all Quick-specific values from the authenticated API at runtime. No secret is written into the Amplify artifact.

## Data Models

### Quick_Config response

```json
{
  "baseUrl": "https://<api-id>.execute-api.ap-southeast-1.amazonaws.com",
  "clientId": "<quick-client-id>",
  "domainUrl": "https://<domain>.auth.ap-southeast-1.amazoncognito.com",
  "authorizationUrl": "https://<domain>.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize",
  "tokenUrl": "https://<domain>.auth.ap-southeast-1.amazoncognito.com/oauth2/token",
  "redirectUrls": ["https://localhost/quick-placeholder"]
}
```

There is no `clientSecret` property in this model.

### Secret success response

```json
{
  "clientSecret": "<returned-by-Cognito-at-runtime>"
}
```

### Error responses

| Status | Body | Meaning |
|---|---|---|
| 401 | `{ "error": "UNAUTHORIZED" }` | No usable caller identity or invalid/expired JWT |
| 403 | `{ "error": "FORBIDDEN" }` | Valid token is not a Web_Client ID token |
| 500 | `{ "error": "INTERNAL" }` | Missing/invalid non-secret configuration or OpenAPI generation/validation failure |
| 503 | `{ "error": "SECRET_UNAVAILABLE" }` | Cognito did not return a usable original secret |

No error body contains a token, secret, Cognito request payload or stack trace.

## Error Handling

| Situation | Backend behavior | Web_App behavior |
|---|---|---|
| Session missing/expired | Existing 401/refresh flow | Refresh once; otherwise sign out and show login |
| Quick access token or Quick ID token calls a setup route | `403 FORBIDDEN` | Show a generic permission error; never retry as if it were a Web session |
| Required non-secret environment missing | `500 INTERNAL`; do not use hard-coded values | Show configuration unavailable and a retry action |
| Cognito `DescribeUserPoolClient` fails | Log only a sanitized error name/code; return `503 SECRET_UNAVAILABLE` | Show rotation/owner guidance; keep non-secret configuration visible |
| Cognito returns no `ClientSecret` | Return `503 SECRET_UNAVAILABLE`; do not cache or substitute | Same as above; do not show `None`, `null` or empty |
| Generated OpenAPI fails validation | `500 INTERNAL`; no attachment body | Show download failure; do not save an error page |
| Clipboard write fails or API unavailable | No backend effect | Reveal/select value and show manual-copy instructions |
| User closes setup while a secret request is in flight | Client ignores/cancels the late response | Clear state and leave no visible secret |

## Security Model

- The secret endpoint is protected by both API Gateway JWT validation and the Lambda's `token_use`/`aud` check. The check is required because Quick access tokens are otherwise valid Ticket_API credentials.
- Every authenticated Web_App user can retrieve the secret. This is intentional and must not be described as per-user authorization. The UI warns that the secret is shared and must stay within the trusted demo group.
- No secret is written to API Gateway routes, Lambda environment, CloudFormation outputs, static files, test fixtures, browser storage or logs.
- The non-secret configuration endpoint does not call Cognito, so removing secret access does not break Base URL, client ID or OAuth URL display.
- HTTPS and bearer tokens protect transport. `Cache-Control: no-store` is applied to all setup responses.
- All new DOM values use text/value properties. Secrets are never interpolated into HTML.
- The Quick connector continues to expose only read/update ticket operations; it cannot retrieve the setup configuration or secret through generated actions.

## Testing Strategy

- **Backend unit and property tests** (`backend/test`):
  - Web-session claim classification across token types, audiences and roles.
  - Quick_Config shape/value mapping and secret omission.
  - Secret pass-through, no-store header and unavailable/error behavior using a fake Cognito client.
  - Exact three-operation OpenAPI document, validator success and parity with the canonical `quick/lib` generator.
  - Sanitized errors and unchanged ticket-route behavior.
- **Quick tests** (`quick/test`):
  - Import the same canonical generator through the backend module and verify the website output equals `buildOpenApi(...)` for generated URLs.
  - Confirm no configuration/secret route is added to the Quick connector specification.
- **Frontend tests** (`frontend/test`):
  - Extend the existing TestNode harness for setup field rendering, secret hiding/reveal/clear, storage/URL absence, copy fallback and authenticated download.
  - Extend i18n and static security tests.
- **Deployment tests**:
  - Verify the staging bundle contains `backend/src` and the two `quick/lib` files, uses `backend/src/index.handler`, and contains no secret/env fixture.
  - Run `cfn-lint`, `aws cloudformation validate-template`, ShellCheck and all existing suites.
- **Manual AWS/Quick checkpoint** (requires confirmation):
  - Deploy, run the unchanged smoke test, sign in to the Web_App, copy non-secret values, reveal/copy the secret, download/import the OpenAPI file, and verify `listTickets`/`getTicket` in Quick.
  - Verify an access token cannot call the secret operation and a rotated/deleted original secret produces the documented UI state.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. These properties bridge the requirements and the implementation tests. All property tests use fast-check with at least 100 runs.*

### Property 1: Public configuration is complete and secret-free

*For any* valid non-secret deployment configuration, `getPublicConfig()` returns exactly the required Base URL, client ID, domain URL, authorization URL, token URL and redirect URL list, preserves their values, and contains no property or serialized substring for a client secret; the same output is produced whether the secret is available or unavailable.

**Validates: Requirements 2.1, 2.4, 5.5, 6.6**

### Property 2: Only Web_Client ID tokens open setup operations

*For any* claims object, `isWebSession(claims, webClientId)` is true exactly when `token_use` is `id` and `aud` is the configured Web_Client ID; a setup route succeeds only when that check and the existing non-empty caller-identity check both pass, returns `403 FORBIDDEN` for a valid non-Web token, returns `401 UNAUTHORIZED` when caller identity is absent, and performs no group/role check.

**Validates: Requirements 4.3, 4.9, 5.1**

### Property 3: Secret pass-through and unavailable behavior are exact

*For any* non-empty secret string returned by Cognito, the secret operation returns exactly that string in `clientSecret` with `Cache-Control: no-store`; for a missing, empty, `None` or `null` Cognito value, it returns `503 SECRET_UNAVAILABLE` and never an empty, placeholder, cached or stale secret.

**Validates: Requirements 4.4, 6.1, 6.2**

### Property 4: Website and CLI OpenAPI generation are identical and valid

*For any* valid HTTPS API, authorization and token URLs, the website OpenAPI response deep-equals `buildOpenApi({ apiUrl, authorizeUrl, tokenUrl })`, passes `validateQuickOpenApi`, contains exactly `listTickets`, `getTicket` and `updateTicket`, contains no setup operation or client secret, and uses the attachment filename `ticket-api.openapi.json`.

**Validates: Requirements 3.3, 3.4, 3.5, 3.6, 5.2**

### Property 5: Secrets never escape through errors or diagnostics

*For any* sentinel secret value and any injected Cognito, configuration or OpenAPI failure, responses, serialized bodies and captured log calls contain neither the sentinel secret nor authorization header/token values.

**Validates: Requirements 4.5, 5.6**

### Property 6: Existing ticket API behavior is preserved

*For any* existing ticket route request that was valid before this feature, the new router produces the same status and body as the previous router for Web ID tokens, Web access tokens, Quick access tokens and username-only claims; adding setup services does not alter ticket authorization or payload normalization.

**Validates: Requirements 5.3, 5.7, 9.8**

### Property 7: Browser secret lifecycle has no persistence

*For any* sequence of open, reveal, copy, hide, close, sign-out and session-expiry actions, the secret appears only in the designated in-memory/visible field while requested, never appears in browser storage, URLs, downloaded files, HTML attributes or logs, and is absent after hide, close, sign-out or expiry.

**Validates: Requirements 4.5, 4.6**

### Property 8: Configuration and secrets render as inert text

*For any* configuration or secret string containing markup, script-like text or control characters, the setup view creates text/value content only, creates no element or event-handler attribute from the value, and never announces the full secret in a live region or long-lived notification.

**Validates: Requirements 7.3, 7.6**

### Property 9: Redirect display reflects registration state

*For any* redirect list, the setup view displays every registered URL in order; if the list contains only Placeholder_Redirect it displays the no-real-callback explanation, and it never labels the placeholder or the Web_App domain as Quick's callback.

**Validates: Requirements 2.4, 2.5, 2.6**
