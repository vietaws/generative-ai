# Requirements Document

## Introduction

This feature connects the existing Ticket_System demo to AWS Quick so that Quick users can triage tickets with AI and a human review step. Quick reads a ticket through the Ticket_API, an AI step proposes a category and a resolution, and a person reviews, edits and submits the result (or rejects it) inside Quick before anything is written back.

The work has two parts:

1. **Backend and infrastructure changes** in the existing demo so that Quick can call the Ticket_API with OAuth 2.0 access tokens. The changes are additive. The current Web_App, the current API contract, the seed tool, the smoke test and all existing tests keep working.
2. **Quick demo artifacts** in a new top-level `quick/` folder (same level as `frontend/` and `backend/`): the OpenAPI spec generator, helper scripts, runbooks, prompts and Quick Space rule files for a three-phase demo:
   - Phase 1: a manual Quick Flow that triages one ticket.
   - Phase 2: a Quick routine that runs the same flow on a schedule over open tickets.
   - Phase 3: a custom Quick agent that uses a Quick Space with resolution rules.

The Ticket_API stays in ap-southeast-1. The Quick demo account can be in any AWS Region and any AWS account. The repository root keeps only `README.md`.

This spec changes two acceptance criteria of the existing `ticket-management-demo` spec: Requirement 3.4 (a missing `email` claim always returns 401) and Requirement 9.10 (`category` can never change on update). Requirements 2 and 3 of this document define the new behavior, and Requirement 13 requires the old spec text to be updated to match.

Verified references:
- Quick OpenAPI connector rules (OpenAPI 3.0+, JSON only, 1 MB, 1–100 operations, no array types, no composition keywords, OAuth 2.0 authorization code or client credentials, `x-amzn-form-display-name`, `x-amzn-operation-type`): https://docs.aws.amazon.com/quick/latest/userguide/openapi-integration.html
- Quick connector authentication methods (Custom OAuth app fields, token vault, refresh): https://docs.aws.amazon.com/quick/latest/userguide/quick-action-auth.html
- Quick Flows, run approvals, routines, 20,000-character step output: https://docs.aws.amazon.com/quick/latest/userguide/flows-running-monitoring.html
- Quick Flow step settings, capabilities and validations: https://docs.aws.amazon.com/quick/latest/userguide/flows-editing.html
- Quick custom agents: https://docs.aws.amazon.com/quick/latest/userguide/custom-agents.html
- HTTP API JWT authorizer (`client_id` checked when `aud` is absent): https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html
- Cognito managed login and classic hosted UI (Lite plan supports the classic hosted UI only): https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-managed-login.html
- `AWS::Cognito::UserPoolDomain` (`ManagedLoginVersion: 1` is the classic hosted UI): https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-cognito-userpooldomain.html

## Glossary

- **Ticket_System**, **Ticket_API**, **Web_App**, **Deploy_Script**, **Smoke_Test**, **Seed_Script**, **Ticket**, **Category**, **Status**, **ID_Token**: As defined in the `ticket-management-demo` spec.
- **Web_Client**: The existing public Cognito app client used by the Web_App (`UserPoolClient`).
- **Quick_Client**: A new confidential Cognito app client (`QuickUserPoolClient`) used only by AWS Quick for the OAuth 2.0 authorization code grant.
- **Cognito_Domain**: The Cognito user pool prefix domain that hosts the classic hosted UI sign-in page and the `/oauth2/authorize` and `/oauth2/token` endpoints.
- **Access_Token**: A Cognito access token (JWT). It has a `client_id` claim and a `username` claim, and no `aud` or `email` claim.
- **Caller_Identity**: The pair `{ email, subject }` the Lambda derives from the JWT claims. `subject` is `email` when present, otherwise the `username` claim.
- **AI_Suggestion**: The new ticket field `aiSuggestion`, a text of 0–4000 characters that stores the AI-proposed category, confidence, reasoning and cited rule.
- **Quick_Account**: Any AWS Quick Enterprise account, in any AWS Region, used to run the demo.
- **Redirect_URL**: The OAuth redirect (callback) URL that a Quick_Account shows on the Custom OAuth app connector form.
- **OpenAPI_Spec**: The generated file `quick/generated/ticket-api.openapi.json` that is imported into Quick.
- **Ticket_Connector**: The Quick OpenAPI connector named "Ticket API" built from the OpenAPI_Spec.
- **Triage_Flow**: The Quick Flow named "Ticket Triage".
- **Triage_Routine**: The Quick routine that runs the published Triage_Flow on a schedule.
- **Rules_Space**: The Quick Space named "Ticket Resolution Rules" that holds the rule files.
- **Triage_Agent**: The custom Quick agent named "Ticket Triage Assistant".
- **Quick_Folder**: The top-level `quick/` folder that holds all Quick demo artifacts.

## Requirements

### Requirement 1: Backward compatibility

**User Story:** As the demo owner, I want the Quick integration to be additive, so that the existing Web_App and API keep working without changes for current users.

#### Acceptance Criteria

1. THE Ticket_API SHALL keep the existing routes, methods, request bodies, status codes and error codes for every request the current Web_App sends.
2. WHEN a request carries an ID_Token issued to the Web_Client, THE Ticket_API SHALL behave exactly as before this change.
3. THE Ticket_API SHALL return every existing ticket field with the same name, type and meaning; new fields SHALL only be added.
4. WHEN `GET /tickets` is called without query parameters, THE Ticket_API SHALL return every ticket sorted newest first, as before.
5. THE Web_Client configuration (no secret, `ALLOW_USER_PASSWORD_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH`, prevention of user existence errors) SHALL stay unchanged.
6. THE existing backend, frontend and seed tests SHALL pass, with changes only to the tests whose asserted rule this spec changes (patchable fields and identity claims).
7. THE Smoke_Test SHALL pass unchanged against the updated stack.
8. WHEN the Deploy_Script runs on an existing stack without Quick options, THE Deploy_Script SHALL keep the previously deployed Quick settings.

### Requirement 2: Caller identity from access tokens

**User Story:** As a Quick user, I want the Ticket_API to accept the OAuth access token that Quick sends, so that Quick can read and update tickets on my behalf.

#### Acceptance Criteria

1. THE Ticket_API SHALL derive Caller_Identity from `requestContext.authorizer.jwt.claims`, using the `email` claim when it is a non-empty string and the `username` claim otherwise.
2. IF neither a non-empty `email` claim nor a non-empty `username` claim is present, THEN THE Ticket_API SHALL return HTTP 401 `{ "error": "UNAUTHORIZED" }`.
3. WHEN a request has a `username` claim but no `email` claim, THE Ticket_API SHALL serve `GET /tickets`, `GET /tickets/{id}` and `PATCH /tickets/{id}`.
4. IF a `POST /tickets` request has no non-empty `email` claim, THEN THE Ticket_API SHALL return HTTP 401 `{ "error": "UNAUTHORIZED" }` and SHALL NOT reserve a ticket ID.
5. THE Ticket_API SHALL continue to set `createdBy` only from the `email` claim.

### Requirement 3: Triage fields on update

**User Story:** As a reviewer, I want to save the AI-assisted category and suggestion together with the resolution, so that the triage result is stored on the ticket.

#### Acceptance Criteria

1. THE Ticket_API SHALL accept `category` and `aiSuggestion` in `PATCH /tickets/{id}` in addition to `status`, `resolver` and `resolverNote`.
2. IF `category` is present and is not one of `technical`, `business`, `account`, `leave`, `device`, THEN THE Ticket_API SHALL return HTTP 400 `{ "error": "INVALID_ENUM", "field": "category" }`.
3. IF `aiSuggestion` is present and is not a string of at most 4000 characters, THEN THE Ticket_API SHALL return HTTP 400 `{ "error": "TOO_LONG", "field": "aiSuggestion" }`.
4. THE Ticket_API SHALL keep rejecting any other field with `UNKNOWN_FIELD` and an empty patch with `EMPTY_PATCH`.
5. THE Ticket_API SHALL NOT change `ticketId`, `title`, `description`, `priority`, `createdAt`, `dueAt`, `createdBy` or `source` on update.
6. WHEN a patch does not include `category` or `aiSuggestion`, THE Ticket_API SHALL keep their stored values.
7. WHEN the Ticket_API creates a ticket, THE Ticket_API SHALL set `aiSuggestion` to an empty string and SHALL ignore any client-supplied `aiSuggestion`.
8. WHEN the Ticket_API returns a ticket that has no stored `aiSuggestion`, THE Ticket_API SHALL return `aiSuggestion` as an empty string.
9. THE Ticket_API SHALL keep the existing `resolvedAt` rules when `status` changes.

### Requirement 4: Optional list filters

**User Story:** As a Quick flow author, I want to list only open tickets and cap the result size, so that flow steps stay within Quick's step output size.

#### Acceptance Criteria

1. THE Ticket_API SHALL accept an optional `status` query parameter on `GET /tickets` that limits the result to tickets with that status.
2. THE Ticket_API SHALL accept an optional `limit` query parameter on `GET /tickets` that limits the number of returned tickets after sorting and filtering.
3. IF `status` is not one of `open`, `in-progress`, `done`, THEN THE Ticket_API SHALL return HTTP 400 `{ "error": "INVALID_ENUM", "field": "status" }`.
4. IF `limit` is not an integer from 1 to 100 written in decimal digits, THEN THE Ticket_API SHALL return HTTP 400 `{ "error": "INVALID_LIMIT", "field": "limit" }`.
5. THE Ticket_API SHALL ignore unknown query parameters.
6. THE Ticket_API SHALL apply the filters to the full sorted list, so a filtered response is the newest-first list restricted to the status and then truncated to the limit.

### Requirement 5: Cognito OAuth for Quick

**User Story:** As a Quick user, I want to sign in once with my own Ticket_System username and password on a Cognito page, so that Quick acts as me without seeing my password.

#### Acceptance Criteria

1. THE Ticket_System stack SHALL create a Cognito_Domain with a prefix derived from the project name and AWS account ID, using the classic hosted UI (`ManagedLoginVersion: 1`).
2. THE Ticket_System stack SHALL create a Quick_Client with a client secret, the `code` OAuth flow only, the scopes `openid`, `email` and `profile`, the `COGNITO` identity provider, and `ALLOW_REFRESH_TOKEN_AUTH`.
3. THE Quick_Client SHALL use the Redirect_URL list from Requirement 6 for its callback and logout URLs.
4. THE Quick_Client SHALL issue refresh tokens valid for 30 days and access tokens valid for 60 minutes.
5. THE JWT authorizer SHALL accept tokens whose audience or `client_id` is either the Web_Client ID or the Quick_Client ID, and no other.
6. THE Ticket_System stack SHALL output `CognitoDomainUrl`, `QuickClientId`, `OAuthAuthorizeUrl` and `OAuthTokenUrl`.
7. THE Ticket_System stack and the repository SHALL NOT expose the Quick_Client secret in stack outputs, generated files, logs or committed files. The authenticated runtime endpoint `GET /quick/config/secret` introduced by `quick-connector-setup` SHALL be the sole self-service path for retrieving the secret; it SHALL require a Web_Client ID_Token and return the secret only in a `Cache-Control: no-store` response.
8. WHEN a user opens `OAuthAuthorizeUrl` with a registered Redirect_URL and signs in, THE Cognito_Domain SHALL return an authorization code that the token endpoint exchanges for an Access_Token the Ticket_API accepts.

### Requirement 6: Redirect URLs for Quick accounts in any Region

**User Story:** As the demo owner, I want to register Quick accounts from any Region or AWS account, so that I can run the demo from whichever Quick account is available.

#### Acceptance Criteria

1. THE Ticket_System stack SHALL accept a `QuickRedirectUrls` comma-delimited parameter whose default is the single placeholder `https://localhost/quick-placeholder`.
2. WHERE the `--quick-redirect-urls` option or the `QUICK_REDIRECT_URLS` environment variable is given, THE Deploy_Script SHALL pass its value as `QuickRedirectUrls`; otherwise it SHALL keep the stack's previous value.
3. THE Quick_Folder SHALL provide `quick/scripts/add-redirect-url.sh <url>`, which reads the current list from the stack, merges the new URL and redeploys through the Deploy_Script.
4. THE redirect URL merge SHALL keep the existing order, append new URLs, drop duplicates, drop the placeholder once at least one real URL is present, and return the placeholder when the list would be empty.
5. IF a URL does not start with `https://`, contains a comma or whitespace, or is longer than 1024 characters, THEN `add-redirect-url.sh` SHALL exit with an error and SHALL NOT redeploy.
6. THE Ticket_Connector and OpenAPI_Spec SHALL be the same for every Quick_Account, independent of the Quick_Account Region.

### Requirement 7: OpenAPI spec for the Quick connector

**User Story:** As a Quick author, I want a ready-to-import OpenAPI spec, so that the Ticket_Connector imports without validation errors and shows a clear review form.

#### Acceptance Criteria

1. THE Quick_Folder SHALL provide `quick/scripts/build-openapi.mjs`, which reads the stack outputs and writes the OpenAPI_Spec as JSON.
2. THE OpenAPI_Spec SHALL use OpenAPI 3.0.x and include `openapi`, `info`, `servers` (the `ApiUrl` output) and `paths`.
3. THE OpenAPI_Spec SHALL define exactly the operations `listTickets` (`GET /tickets`), `getTicket` (`GET /tickets/{id}`) and `updateTicket` (`PATCH /tickets/{id}`), and SHALL NOT expose `POST /tickets`.
4. THE OpenAPI_Spec SHALL define an `oauth2` security scheme with the `authorizationCode` flow, `authorizationUrl`, `tokenUrl` and the scopes `openid`, `email` and `profile`, and SHALL apply it to every operation.
5. THE OpenAPI_Spec SHALL give every operation and parameter a description of 1–5000 characters, use only `application/json`, use operation IDs that match `^[a-zA-Z0-9_ ]{1,256}$`, and use paths that match `^/[^/]*(/[^/]*)*$`.
6. THE OpenAPI_Spec SHALL NOT contain `type: array`, `allOf`, `oneOf`, `anyOf`, `not` or `$ref`, and SHALL be at most 1 MB.
7. THE `updateTicket` request body SHALL be a flat object with `status`, `category`, `resolver`, `resolverNote` and `aiSuggestion`, each with an `x-amzn-form-display-name` label, and SHALL be marked `x-amzn-operation-type: write`.
8. THE Quick_Folder SHALL include a validator that checks rules 2–7 and fails the Quick_Folder test run on any violation.
9. THE OpenAPI_Spec SHALL be generated into `quick/generated/`, which is git-ignored.

### Requirement 8: Ticket_Connector setup runbook

**User Story:** As a Quick author, I want step-by-step setup instructions, so that I can create and authorize the Ticket_Connector in any Quick_Account.

#### Acceptance Criteria

1. THE Quick_Folder SHALL provide a runbook that creates the Ticket_Connector from the OpenAPI_Spec with the Custom OAuth app method.
2. THE runbook SHALL explain the one-time author setup (connector form) and the one-time per-user sign-in pop-up, including token refresh and re-connect after the refresh token expires.
3. THE Quick_Folder SHALL provide `quick/scripts/show-oauth-config.sh`, which prints the values for the connector form and reads the Quick_Client secret from Cognito only when it runs, without writing it to disk.
4. THE runbook SHALL require that `updateTicket` always asks for approval and is not auto-approved by Smart Approvals.
5. THE runbook SHALL include a troubleshooting section for `redirect_mismatch`, HTTP 401, expired sign-in and spec validation errors.

### Requirement 9: Phase 1, manual Triage_Flow

**User Story:** As a support engineer, I want to run a triage flow on one ticket, so that I can review and submit an AI-proposed category and resolution.

#### Acceptance Criteria

1. THE Quick_Folder SHALL provide the chat prompt that creates the Triage_Flow, the agent-step instructions and the validation rules.
2. THE Triage_Flow SHALL take the inputs `ticketId` (required for Phase 1) and `reviewerEmail`.
3. THE Triage_Flow SHALL read the ticket with `getTicket`, propose a category, a Vietnamese `resolverNote`, an `aiSuggestion` and a recommended status, and then call `updateTicket`.
4. THE Triage_Flow agent step SHALL validate that the category is in the Category enum, `resolverNote` has at most 2000 characters and `aiSuggestion` has at most 4000 characters.
5. WHEN the Triage_Flow reaches `updateTicket`, THE Triage_Flow SHALL pause with **Needs input** so the reviewer can edit the form and approve, or deny.
6. WHEN the reviewer denies the action, THE ticket SHALL stay unchanged.
7. IF `getTicket` returns 404, THEN THE Triage_Flow SHALL report that the ticket was not found and SHALL NOT call `updateTicket`.
8. THE runbook SHALL include test cases for approve-with-edit, deny and not-found.

### Requirement 10: Phase 2, scheduled Triage_Routine

**User Story:** As a team lead, I want open tickets triaged on a schedule, so that suggestions are waiting for review each morning.

#### Acceptance Criteria

1. THE Quick_Folder SHALL provide the chat prompt that adds a batch mode to the Triage_Flow: when `ticketId` is empty, list open tickets with `listTickets` (`status=open`, `limit=10`) and process them one at a time.
2. THE runbook SHALL create a Triage_Routine on the published Triage_Flow with a daily schedule in the routine owner's time zone.
3. THE runbook SHALL require that `updateTicket` needs approval under the routine's **Uses** settings.
4. WHEN the Triage_Routine runs, THE pending writes SHALL appear in Mission Control as **Needs input**, and tickets not approved SHALL stay unchanged.
5. THE runbook SHALL explain that the routine uses the owner's connector sign-in and fails when that sign-in has expired.

### Requirement 11: Phase 3, Rules_Space and Triage_Agent

**User Story:** As a support engineer, I want triage to follow written rules and to ask questions about tickets in chat, so that suggestions are consistent and explainable.

#### Acceptance Criteria

1. THE Quick_Folder SHALL provide four rule files: category guide, priority and SLA rules, resolution playbook per category, and escalation rules.
2. THE rule files SHALL be consistent with the Ticket_System enums, SLA hours and field limits.
3. THE runbook SHALL create the Rules_Space, upload the rule files, and add the Rules_Space to the Triage_Flow agent step.
4. WHEN the Triage_Flow uses the Rules_Space, THE `aiSuggestion` SHALL name the rule file and section used.
5. THE Quick_Folder SHALL provide the Triage_Agent instructions, welcome message and starter prompts, with the Rules_Space and Ticket_Connector as capabilities.
6. THE Triage_Agent SHALL answer read questions (for example overdue tickets) with `listTickets` and `getTicket`, and SHALL ask for approval before every `updateTicket`.
7. THE runbook SHALL include a test that edits one rule file and checks that the next suggestion reflects the change.

### Requirement 12: AI suggestion in the Web_App

**User Story:** As a Web_App user, I want to see the AI suggestion on the ticket, so that I can see what Quick proposed.

#### Acceptance Criteria

1. WHEN a ticket has a non-empty `aiSuggestion`, THE Web_App SHALL show it read-only in the ticket detail view with the Vietnamese label "Gợi ý AI".
2. WHEN `aiSuggestion` is empty or missing, THE Web_App SHALL show the Vietnamese placeholder "Chưa có gợi ý".
3. THE Web_App SHALL render `aiSuggestion` as text and never as HTML.
4. THE Web_App SHALL NOT send `category` or `aiSuggestion` in its own PATCH requests.

### Requirement 13: Repository layout and documentation

**User Story:** As a maintainer, I want the Quick artifacts in one place and the docs in sync, so that the demo is easy to find and run.

#### Acceptance Criteria

1. THE Quick_Folder SHALL be a top-level folder next to `backend/`, `frontend/`, `infra/` and `scripts/`, and SHALL hold all Quick scripts, tests, runbooks, prompts and rule files.
2. THE repository root SHALL contain only `README.md` and folders.
3. THE root `README.md` SHALL have a short "AWS Quick integration" section that links to `quick/README.md`.
4. THE `quick/README.md` SHALL describe the architecture, prerequisites (Quick Enterprise account, Author role or higher, any Region), run order and the end-to-end demo script.
5. THE `ticket-management-demo` spec SHALL be updated so that Requirement 3.4, Requirement 9.10, the data model and the affected correctness properties match this spec.
6. THE Quick_Folder SHALL have its own `package.json` with a `node --test` script and no runtime dependencies beyond Node.js 26.

### Requirement 14: Security and data handling

**User Story:** As the system owner, I want the integration to keep least privilege and human control, so that the demo is safe to show.

#### Acceptance Criteria

1. THE Ticket_System SHALL keep all signed-in users equal; Quick users SHALL have the same access as Web_App users and no more.
2. THE Lambda IAM role SHALL gain no new permissions except `cognito-idp:DescribeUserPoolClient` on the Ticket_System user pool, added by `quick-connector-setup` so its authenticated runtime endpoint can retrieve the Quick_Client secret.
3. THE Ticket_Connector SHALL expose no create or delete operation.
4. THE runbooks SHALL state that ticket data leaves ap-southeast-1 when the Quick_Account is in another Region, and that this is acceptable only for demo or seed data.
5. THE scripts SHALL quote all values they pass to shell commands and SHALL validate URLs before they are used in a deployment.
6. THE runbooks SHALL state that all Quick_Accounts share one Quick_Client secret and explain how to rotate it.
