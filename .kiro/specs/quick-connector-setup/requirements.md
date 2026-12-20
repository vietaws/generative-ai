# Requirements Document

## Introduction

This feature adds an authenticated **AWS Quick setup** page to the existing Ticket_System Web_App. A signed-in user can open the page, copy the values needed by an AWS Quick Custom OAuth app connector, and download a ready-to-import `ticket-api.openapi.json` file. The page uses the deployed Ticket_System configuration, so users do not need to ask the demo owner for the API base URL, OAuth endpoints or client ID.

The requested behavior is self-service for **every authenticated Web_App user**, including access to the Quick_Client secret. This intentionally treats every signed-in user as a connector author.

> **Security decision:** Quick_Client is a confidential OAuth client shared by the Quick_Accounts. Its secret is not a per-user credential. Exposing it to every Web_App user allows any of those users to create OAuth clients against this Cognito user pool and to share the secret further. This model is acceptable only for the demo's trusted users and seed data. The secret must never be placed in a static file, the OpenAPI document, a URL, browser storage, logs or an unauthenticated response. If this trust model is not acceptable, Requirement 4 must be changed to a role-restricted model before design begins.

This feature is additive to `quick-ticket-triage`. It changes that spec's Requirement 14.2 (the Lambda IAM role gains no permissions) only to allow the narrowly scoped Cognito read needed to retrieve the Quick_Client secret at runtime. It does not change ticket access, triage behavior or the Quick connector's three actions.

## Glossary

- **Ticket_System**, **Web_App**, **Ticket_API**, **Quick_Client**, **Quick_Account**, **Quick_Connector** (called **Ticket_Connector** in `quick-ticket-triage`), **OpenAPI_Spec**, **Redirect_URL**, **Cognito_Domain** and **ID_Token**: As defined in the `quick-ticket-triage` spec.
- **Web_Client**: The existing public Cognito app client used by the Web_App.
- **Quick_Setup_Page**: The authenticated Web_App view that displays Quick connection instructions and configuration.
- **Quick_Config**: The non-secret values needed by the Quick Custom OAuth app form: API base URL, Quick client ID, Cognito domain URL, authorization URL, token URL and registered redirect URLs.
- **Quick_Config_API**: The authenticated Ticket_API operation that returns Quick_Config and never returns a client secret.
- **Quick_Secret_API**: The authenticated Ticket_API operation that returns the Quick_Client secret only to a valid Web_App ID_Token.
- **OpenAPI_Download**: The authenticated HTTP response that downloads the current OpenAPI_Spec as `ticket-api.openapi.json`.
- **Web_Session**: A browser session authenticated by an ID_Token issued to Web_Client. A Quick access token or an ID token issued to Quick_Client is not a Web_Session for this feature.
- **Placeholder_Redirect**: `https://localhost/quick-placeholder`, used before a real Quick_Account callback is registered.

## Requirements

### Requirement 1: Authenticated Quick setup entry point

**User Story:** As a signed-in Web_App user, I want a clear AWS Quick setup page, so that I can configure my own Quick_Account without reading deployment scripts or asking for stack outputs.

#### Acceptance Criteria

1. WHILE a Web_Session is active, THE Web_App SHALL show an **AWS Quick setup** navigation action in the authenticated header.
2. WHEN the user activates the AWS Quick setup action, THE Web_App SHALL show the Quick_Setup_Page without signing the user out or losing the current ticket list state.
3. WHEN the user is not authenticated, THE Web_App SHALL show the login view and SHALL NOT show Quick_Config, a client secret or an OpenAPI_Download.
4. THE Quick_Setup_Page SHALL provide an action that returns to the ticket list.
5. THE Quick_Setup_Page SHALL use the existing Vietnamese Web_App language and visual style, while keeping AWS product names and OAuth field names in English where the Quick console uses English.
6. THE Quick_Setup_Page SHALL explain that the Quick_Account may be in any AWS Region and that the Ticket_API remains in ap-southeast-1.

### Requirement 2: Complete non-secret configuration

**User Story:** As a connector author, I want every non-secret connector value in one place, so that I can fill the Quick form without copying CloudFormation outputs.

#### Acceptance Criteria

1. WHEN the Quick_Setup_Page loads with a valid Web_Session, THE Quick_Config_API SHALL return the current Quick_Config from the deployed Ticket_System.
2. THE Quick_Setup_Page SHALL display read-only values for **Base URL**, **Client ID**, **Domain URL**, **Authorization URL** and **Token URL**, each with a copy action.
3. THE Quick_Setup_Page SHALL show that **Public OAuth client** must be left unchecked because Quick_Client is confidential.
4. THE Quick_Config_API SHALL return the registered Quick redirect URLs, and the Quick_Setup_Page SHALL display them separately from the values that must be entered into Quick.
5. IF the only registered redirect URL is Placeholder_Redirect, THEN THE Quick_Setup_Page SHALL state that no real Quick_Account callback is registered and SHALL NOT present the placeholder as a working callback.
6. THE Quick_Setup_Page SHALL explain that the **Redirect URL** is the exact pre-filled callback shown by Quick and that it must be registered before sign-in. It SHALL NOT tell the user to use the Web_App or Amplify website domain.
7. THE Quick_Setup_Page SHALL explain that a new Quick_Account callback is registered by the demo owner with `quick/scripts/add-redirect-url.sh '<redirect-url-from-quick>'`; a Web_App user SHALL NOT be given a browser action that deploys infrastructure.
8. IF Quick_Config cannot be loaded, THEN THE Quick_Setup_Page SHALL show an actionable error and SHALL NOT display stale or hard-coded replacement values.

### Requirement 3: Authenticated OpenAPI download

**User Story:** As a connector author, I want to download the current OpenAPI specification from the website, so that I can import it into Quick without running a local build command.

#### Acceptance Criteria

1. THE Quick_Setup_Page SHALL provide a **Download ticket-api.openapi.json** action.
2. WHEN an authenticated user activates the download action, THE Web_App SHALL call the OpenAPI_Download with the user's ID_Token and save the response as `ticket-api.openapi.json`.
3. THE OpenAPI_Download SHALL require authentication, SHALL return `application/json` with an attachment filename of `ticket-api.openapi.json`, and SHALL NOT put the ID_Token or any secret in the URL or response body.
4. THE downloaded OpenAPI_Spec SHALL use the deployed Ticket_System URLs and SHALL define exactly `listTickets`, `getTicket` and `updateTicket`. It SHALL NOT include the configuration or secret operations.
5. THE downloaded OpenAPI_Spec SHALL pass the existing Quick OpenAPI validator and SHALL contain no client secret.
6. THE OpenAPI_Download and the existing `quick/generated/ticket-api.openapi.json` build SHALL use the same generation rules so that their operations and validation behavior cannot drift.
7. IF the download fails, THEN THE Web_App SHALL show an error and SHALL NOT save an HTML error page or partial response as a JSON file.

### Requirement 4: Self-service client secret for signed-in Web_App users

**User Story:** As a signed-in user configuring Quick, I want to reveal or copy the Quick_Client secret after an explicit action, so that I can complete the Custom OAuth app form without using the AWS CLI.

#### Acceptance Criteria

1. THE Quick_Setup_Page SHALL show the client secret as hidden until the user explicitly activates **Reveal secret** or **Copy secret**.
2. WHEN a user activates **Reveal secret** or **Copy secret**, THE Web_App SHALL call the Quick_Secret_API with the current Web_Session ID_Token.
3. THE Quick_Secret_API SHALL accept only an ID_Token issued to Web_Client for a currently authenticated user. A valid Ticket_API token that is not a Web_Client ID_Token SHALL receive HTTP 403 `{ "error": "FORBIDDEN" }` and no secret.
4. THE Quick_Secret_API SHALL return the secret only in a `Cache-Control: no-store` response, and THE Web_App SHALL hold it only in memory for the requested reveal or clipboard action.
5. THE Web_App SHALL NOT put the secret in `localStorage`, `sessionStorage`, IndexedDB, cookies, a URL, browser history, a downloaded file, an HTML attribute, logs or an analytics event.
6. WHEN the user hides the secret, leaves the Quick_Setup_Page or signs out, THE Web_App SHALL clear the in-memory secret and any visible secret text.
7. THE Quick_Setup_Page SHALL display a warning that the secret is shared, must not be committed or shared outside the trusted demo group, and must not be entered into an untrusted website.
8. THE Web_App SHALL NOT require or accept a client secret typed into a browser form; it SHALL obtain the value only from the Quick_Secret_API.
9. This version intentionally grants this capability to every authenticated Web_App user and does not add a role or group check.

### Requirement 5: Backend protection and least additional privilege

**User Story:** As the system owner, I want the new configuration operations to expose only their intended data, so that adding self-service setup does not weaken the rest of the Ticket_System.

#### Acceptance Criteria

1. THE Ticket_API SHALL expose the Quick_Config_API, Quick_Secret_API and OpenAPI_Download as authenticated operations; no part of them SHALL be available anonymously.
2. THE Quick_Config_API, Quick_Secret_API and OpenAPI_Download SHALL NOT appear in the OpenAPI_Spec downloaded for the Quick_Connector.
3. THE Ticket_API SHALL continue to accept the same Web_App and Quick tokens for the existing ticket operations with unchanged behavior.
4. THE Lambda IAM role SHALL gain only the Cognito read permission required to describe the configured Quick_Client, scoped to the Ticket_System user pool. It SHALL gain no permissions for listing users, changing users, changing clients or reading unrelated secrets.
5. THE Ticket_System SHALL provide the Lambda with the non-secret Quick_Config values and the Web_Client and Quick_Client IDs through environment or deployment configuration. It SHALL NOT provide the client secret as an environment variable, template literal or stack output.
6. THE Ticket_API SHALL NOT log request authorization headers, ID_Tokens, client secrets or complete secret-bearing responses. Error responses SHALL NOT contain a secret.
7. THE existing Ticket routes, methods, status codes and error codes not related to this feature SHALL remain unchanged.

### Requirement 6: Secret availability and rotation

**User Story:** As a connector author, I want a clear result when the shared secret cannot be read, so that I do not configure Quick with a stale or empty value.

#### Acceptance Criteria

1. WHEN Cognito returns the current Quick_Client secret, THE Quick_Secret_API SHALL return that value without modification.
2. IF Cognito does not return a secret value, including after the original secret has been deleted during native Cognito secret rotation, THEN THE Quick_Secret_API SHALL return a clear non-secret error and SHALL NOT return `None`, `null`, an empty string or a cached old value.
3. WHEN the secret is unavailable, THE Quick_Setup_Page SHALL explain that the active secret must be obtained from the connector owner's secure rotation record and SHALL link to the rotation procedure in `quick/docs/01-connector.md`.
4. THE Quick_Setup_Page SHALL NOT claim that every future rotated secret can be retrieved from Cognito.
5. THE feature documentation SHALL explain that Cognito returns only the original create-time secret through `DescribeUserPoolClient` and that `ListUserPoolClientSecrets` does not return secret values.
6. A secret rotation or a deployment without the required Cognito permission SHALL NOT change any non-secret Quick_Config value.

### Requirement 7: Accessible and safe browser interactions

**User Story:** As a keyboard or assistive-technology user, I want the setup controls to be understandable and operable, so that I can copy configuration safely.

#### Acceptance Criteria

1. EVERY displayed configuration value and action SHALL have an accessible label, and all copy, reveal, hide and download actions SHALL be keyboard operable.
2. Copy success and failure SHALL be announced through an accessible status message.
3. THE Web_App SHALL render all configuration values and secrets as text and SHALL NOT use `innerHTML`, `outerHTML` or `insertAdjacentHTML` for them.
4. THE Quick_Setup_Page SHALL remain usable at the Web_App's supported mobile and desktop widths without horizontal page scrolling.
5. IF the Clipboard API is unavailable, THE Web_App SHALL provide a documented manual-copy fallback and SHALL NOT silently report success.
6. THE client secret SHALL NOT be included in a page title, toast message that outlives the action, screenshot-oriented placeholder or accessible announcement of the full value.

### Requirement 8: Documentation and operator guidance

**User Story:** As the demo owner, I want the self-service page and its security model documented, so that users can set up Quick while understanding the shared-secret risk.

#### Acceptance Criteria

1. `quick/README.md` and `quick/docs/01-connector.md` SHALL describe the new website-based configuration and download flow as an alternative to running `show-oauth-config.sh` and `build-openapi.mjs` locally.
2. THE documentation SHALL include the exact field mapping from the Quick_Setup_Page to the Quick Custom OAuth app form, including leaving **Public OAuth client** unchecked.
3. THE documentation SHALL explain how to register a new Quick_Account Redirect_URL and why the Web_App domain must not be used.
4. THE documentation SHALL repeat the shared-secret warning, the post-rotation limitation and the instruction to use only demo or seed data.
5. THE root `README.md` SHALL link to the Quick setup instructions without adding a file at the repository root.
6. `.kiro/specs/quick-ticket-triage/requirements.md` and `design.md` SHALL be updated to record the narrowly scoped IAM exception and to reference this feature's self-service page.

### Requirement 9: Verification and regression coverage

**User Story:** As a maintainer, I want automated checks for the configuration contracts and secret boundaries, so that a future change cannot accidentally expose the secret or break Quick setup.

#### Acceptance Criteria

1. Backend tests SHALL verify that Quick_Config contains every required non-secret value and no secret field.
2. Backend tests SHALL verify that the Quick_Secret_API accepts a Web_Client ID_Token, rejects a Quick access token and rejects an unauthenticated request without returning a secret.
3. Backend tests SHALL verify that a missing Cognito secret produces the documented error and no placeholder or stale value.
4. Backend tests SHALL verify that the OpenAPI_Download has the required filename and content type, passes the existing Quick validator, and contains exactly the three ticket operations.
5. Frontend tests SHALL verify that all values render as text, the secret is hidden until requested, no secret is written to browser storage or a URL, and sign-out or leaving the page clears it.
6. Frontend tests SHALL verify copy/download success and failure states, accessible labels and keyboard operation.
7. Infrastructure checks SHALL verify that the Lambda role has only the new narrowly scoped Cognito read permission and that no stack output, static asset or generated file contains a client secret.
8. THE existing backend, frontend, seed and Quick test suites SHALL pass, and the existing Smoke_Test SHALL pass unchanged against the updated stack.
9. A deployment checkpoint SHALL manually verify login, non-secret copy, secret reveal/copy, OpenAPI download and import into Quick using test users and demo data only.

## Out of Scope

- Per-user Quick OAuth clients, per-user client secrets or a self-service infrastructure deployment button.
- Storing the Quick_Client secret in DynamoDB, `frontend/public/config.js`, a committed file or the downloadable OpenAPI document.
- Adding Quick configuration or secret operations to the Ticket_Connector.
- Changing ticket authorization, ticket fields, triage flows, routines or the Rules_Space.
- Production multi-tenant secret isolation or a new user-role administration system.
- Automatically rotating the Quick_Client secret or changing the existing rotation runbook into an unattended process.
