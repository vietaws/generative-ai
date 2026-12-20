# Ticket API connector for AWS Quick

This runbook creates the **Ticket API** OpenAPI connector in an AWS Quick account and authorizes it against the Ticket_System Cognito user pool.

The connector exposes exactly three actions:

| Action | API operation | Purpose |
|---|---|---|
| `listTickets` | `GET /tickets` | Read tickets newest first; use `status=open` and `limit=10` for triage batches |
| `getTicket` | `GET /tickets/{id}` | Read one ticket before proposing a triage change |
| `updateTicket` | `PATCH /tickets/{id}` | Write reviewer-approved `status`, `category`, `resolver`, `resolverNote` and `aiSuggestion` |

There is no create or delete action. `updateTicket` is a write action and must always require human approval.

> **Console status:** the console steps, action names and permissions below follow the official AWS Quick documentation listed at the end of this page. They have not yet been exercised in the demo Quick account; checkpoint 14 in the implementation plan is the first live verification. AWS Quick is changing quickly: if a label differs, use the linked documentation for that page rather than guessing.

## Prerequisites

- The Ticket_System stack and updated Web_App are deployed in **ap-southeast-1**. The stack outputs include `ApiUrl`, `OAuthAuthorizeUrl`, `OAuthTokenUrl`, `CognitoDomainUrl`, `QuickClientId`, `QuickRedirectUrls` and `UserPoolId`. Website-only connector authors do not need to read these outputs directly.
- For the local CLI path or owner-run redirect registration, the AWS CLI is configured for the account and Region that contain the stack. The default stack name is `ticket-demo` and the default Region is `ap-southeast-1`.
- For those CLI/owner operations, Node.js 26 or later is available. The shell scripts use `jq` as well; `scripts/deploy-infra.sh`, which `add-redirect-url.sh` calls, requires `aws`, `jq` and `node`. The authenticated website download/copy path does not require local Node.js, AWS CLI, `jq`, or `curl`.
- You have an AWS Quick Enterprise account in any Region, with an **Author** role or higher. The OpenAPI integration documentation also requires API endpoint access and permission to create a cloud connector.
- You have a Ticket_System user name and password for the sign-in pop-up. This is a user in the Cognito user pool; it is not your AWS console credential.

## 1. Obtain the OpenAPI specification and connector values

Choose either the authenticated website or the local CLI. Both paths use the same canonical OpenAPI generator and the same deployed Ticket_System configuration; complete only one path.

### 1A. Authenticated website — alternative to both local scripts

The deployed Web_App provides an **AWS Quick setup** page that replaces the local `build-openapi.mjs` and `show-oauth-config.sh` steps for connector authors:

1. Sign in to the Web_App with a trusted demo user and choose **AWS Quick setup** in the authenticated header.
2. The page loads read-only **Base URL**, **Client ID**, **Domain URL**, **Authorization URL**, and **Token URL** values. Use the adjacent copy actions rather than retyping them.
3. Leave **Public OAuth client** unchecked in Quick. Quick_Client is a confidential app client, not a public client.
4. Choose **Download ticket-api.openapi.json** and import that downloaded file in step 2.1. The authenticated response uses the deployed URLs and canonical generator, passes the same OpenAPI validation, and saves the fixed filename `ticket-api.openapi.json`. It contains only `listTickets`, `getTicket`, and `updateTicket`; it contains no setup/configuration/secret operations and no client secret.
5. Use **Reveal secret** or **Copy secret** only when ready to fill the Quick form. The value is hidden until requested and held only in page memory. **Hide secret**, leaving the page, or signing out clears it. The website does not accept a secret typed into a browser form.
6. Use **Registered Redirect URLs** only to verify an owner-completed registration. It is not a source for the new callback; copy the exact pre-filled **Redirect URL** from the Quick form as described in step 2.2.

The website has no infrastructure deployment action. Opening setup, copying non-secret values, and downloading the specification do not require local Node.js or AWS CLI access. The owner still uses `add-redirect-url.sh` to register a new Quick callback.

**Trust boundary:** every authenticated Web_App user can retrieve the same shared Quick_Client secret. Give Web_App access only to trusted demo users, and use this website flow only with demo/seed data. It is not per-user authorization or production-grade secret isolation. Do not commit or send the secret, enter it into an untrusted website, or use real customer, employee, or production data.

**Post-rotation limitation:** the website can return only the original create-time secret that `DescribeUserPoolClient` exposes. `ListUserPoolClientSecrets` returns metadata only, and secrets added during rotation are never returned as values. After the original secret is deleted, the website returns `SECRET_UNAVAILABLE` rather than a stale or placeholder value. Obtain the active secret from the connector owner's secure rotation record and enter it directly into Quick; do not type it into the Web_App. Follow section 7.

### 1B. Local CLI — generate the same OpenAPI document

Run this from the repository root:

```bash
npm --prefix quick run build:openapi
```

The script reads `ApiUrl`, `OAuthAuthorizeUrl` and `OAuthTokenUrl` from CloudFormation, builds the spec with the same canonical generator used by the website, validates it, and writes:

```text
quick/generated/ticket-api.openapi.json
```

`quick/generated/` is git-ignored. Do not hand-edit the generated file and do not commit it. If you use a non-default stack or Region, pass them through npm:

```bash
npm --prefix quick run build:openapi -- --stack-name <stack-name> --region <region>
```

The generator refuses to write a file when validation fails. It prints every violation and exits non-zero. The generated document is OpenAPI 3.0.3 JSON, below 1 MiB, with three operations, inline schemas, no array types, no composition keywords and no `$ref`.

The **Base URL** form value is the `ApiUrl` stack output, also available as `servers[0].url` in the generated file. `show-oauth-config.sh` prints the other non-secret OAuth values but not Base URL.

Before importing, you can run the local checks:

```bash
npm --prefix quick test
```

## 2. Create the cloud connector

### 2.1 Start the OpenAPI integration

In the AWS Quick console:

1. Choose **Customize**, then the **Connectors** tab.
2. Choose **Create**, then **Cloud connector**.
3. Find and choose **OpenAPI Specification**.
4. On the **Add Schema** page, select **Import Schema** and choose the `ticket-api.openapi.json` downloaded from **AWS Quick setup** (1A), or `quick/generated/ticket-api.openapi.json` from the CLI build (1B).
5. Choose **Next**.
6. For the integration name, enter **Ticket API**. Add a description if the form offers one.
7. If the form shows **Connection type**, choose **Public network**: the Ticket API is a public HTTPS API.
8. For **OAuth Configuration**, choose **Custom OAuth app**.

These are the OpenAPI-specific steps in the current Quick documentation. Some newer console pages describe the same connector catalog from the **Integrations** page; the OpenAPI flow itself remains **Customize → Connectors → Create → Cloud connector → OpenAPI Specification**.

### 2.2 Copy the Redirect URL and register it

The **Custom OAuth app** form contains a **Redirect URL**, pre-filled with the AWS Quick callback URL for this account. Copy that exact value now. Cognito compares the callback URL exactly, so do not retype it, add or remove a trailing slash, substitute another Region's URL, or use an entry from the website's **Registered Redirect URLs** list.

**Never use the Web_App or Amplify website domain as the Redirect URL.** The callback must be the value pre-filled by Quick. The website's registered list is a read-only verification aid, not a source for the callback, and the placeholder `https://localhost/quick-placeholder` cannot complete sign-in.

Only the demo owner who can deploy the ticket stack registers a new callback; the authenticated website does not deploy infrastructure. From the repository root, pass the Quick callback as one quoted argument:

```bash
quick/scripts/add-redirect-url.sh '<redirect-url-copied-from-the-quick-form>'
```

The script:

1. Reads the current `QuickRedirectUrls` stack output.
2. Validates the new URL: it must start with `https://`, be a valid URL, contain no comma or whitespace, and be at most 1024 characters.
3. Merges it with the existing list, preserving order, removing duplicates, and dropping the `https://localhost/quick-placeholder` value once a real URL exists.
4. Redeploys through `scripts/deploy-infra.sh --quick-redirect-urls "<merged-list>"`.

It exits without deploying if the URL is invalid or is already registered. `--stack-name` and `--region` are passed through when supplied. A new stack starts with the placeholder callback, so register a real URL before the first sign-in.

Wait for deployment, then verify registration using either path:

- In the Web_App, return to the ticket list and reopen **AWS Quick setup**. **Registered Redirect URLs** must contain the exact Quick callback. If only the placeholder is shown, no real callback is registered.
- Or run the non-secret CLI check:

  ```bash
  quick/scripts/show-oauth-config.sh
  ```

  Check that `Redirect URLs:` contains the exact URL shown by Quick. This command does not print the client secret.

### 2.3 Fill the Custom OAuth app form

Use the source path selected in section 1. On the website, choose **AWS Quick setup** and use the copy buttons; the values are read-only. On the CLI path, `show-oauth-config.sh` prints the non-secret values noted below.

| Quick form field | Authenticated Web_App (1A) | Local CLI (1B) |
|---|---|---|
| **Base URL** | **Base URL** | `ApiUrl` stack output, or `servers[0].url` in `quick/generated/ticket-api.openapi.json`; `show-oauth-config.sh` does not print this field |
| **Client ID** | **Client ID** | `Client ID:` from `show-oauth-config.sh` |
| **Client secret** | **Reveal secret** or **Copy secret** in **AWS Quick setup**, subject to the rotation limitation below | `Client secret:` from `show-oauth-config.sh --show-secret`, subject to the rotation limitation below |
| **Public OAuth client** | Leave **unchecked** | Leave **unchecked** |
| **Domain URL** (OAuth URL) | **Domain URL** | `Domain URL:` from `show-oauth-config.sh` |
| **Authorization URL** (OAuth URL) | **Authorization URL** | `Authorization URL:` from `show-oauth-config.sh` |
| **Token URL** (OAuth URL) | **Token URL** | `Token URL:` from `show-oauth-config.sh` |
| **Redirect URL** | The exact callback pre-filled by this Quick form in step 2.2, after the owner registers it | Same exact pre-filled Quick callback, after owner registration |

**Public OAuth client must remain unchecked** because Quick_Client is a confidential client with a client secret. The website's **Registered Redirect URLs** list must not be pasted into **Redirect URL**; that list only shows values already registered in Cognito, while Quick's form is the source of the new callback.

#### Website secret handling

Use **Reveal secret** or **Copy secret** only when ready to paste the value into the Quick form. The browser requests the secret using the current Web_Session ID token, receives a `Cache-Control: no-store` response, and keeps the value only in page memory for the requested action. It is not in the non-secret configuration, OpenAPI download, URL, browser storage, or page source. Choose **Hide secret** when finished; leaving the page or signing out also clears it. If the Clipboard API is unavailable, the page displays a manual-copy instruction instead of reporting false success.

The website never accepts a manually typed client secret. If it reports `SECRET_UNAVAILABLE`, follow the post-rotation guidance below rather than trying to enter a replacement secret into the Web_App.

#### CLI secret handling

For the non-secret values, run:

```bash
quick/scripts/show-oauth-config.sh
```

Only when you are ready to paste the secret into the Quick form, run:

```bash
quick/scripts/show-oauth-config.sh --show-secret
```

This first reads `UserPoolClient.ClientSecret` from Cognito at that moment and uses the original create-time secret when Cognito returns it. If Cognito does not return it, including after that original secret is deleted during rotation, the script explains that rotated values cannot be read back and prompts for the active secret from the secure rotation record. The prompt works only in an interactive terminal and disables echo; non-interactive use, piped input, or redirected output fails clearly instead of reading or printing a secret. The script sets `AWS_PAGER=''`, disables shell tracing, uses a restrictive `umask`, and never writes the secret to disk. Even so:

- Run it only in a private terminal, not in CI, screen sharing, recorded sessions or a shared shell.
- Do not redirect or pipe the output to a file, `tee`, a ticket, a chat message or a commit.
- Do not leave the value in shell history by assigning it inline. The script prints it; copy it directly into the Quick form.
- Never put an actual secret in this runbook, a prompt, a generated spec, a downloaded file, or a test fixture.

For a non-default stack or Region, add `--stack-name <name>` and `--region <region>` to either invocation. The script validates the stack outputs and fails rather than printing malformed values.

#### Shared-secret warning for both paths

All Quick accounts share Quick_Client and the same client secret. Every authenticated Web_App user can also retrieve the original secret through **AWS Quick setup**. This is intentional demo self-service, not per-user credential isolation: anyone with the client ID, secret, and a registered redirect URL can configure a connector as this client. Give Web_App access only to trusted demo users, share the secret only with trusted demo authors, and use only demo/seed data. Never commit, log, send, or enter it into an untrusted website. If a copy leaks, rotate it for every connector.

#### Post-rotation limitation for both paths

`DescribeUserPoolClient` returns only the original create-time secret while that value remains available; `ListUserPoolClientSecrets` returns secret metadata, not secret values. Secrets added with `AddUserPoolClientSecret` are never returned by either operation. Consequently:

- After the original is deleted, **AWS Quick setup** returns `SECRET_UNAVAILABLE` and does not fall back to a cached, stale, `None`, `null`, empty, or placeholder value. Obtain the active secret from the connector owner's secure rotation record and enter it directly into Quick. The website does not accept a typed replacement secret.
- After the original is unavailable, `show-oauth-config.sh --show-secret` prompts for the active secret from that secure rotation record in an interactive terminal. While both old and new secrets are active, the script still prints the original because that is what Cognito returns; use the secure record for the new value.
- Do not attempt to recover a rotated value from Cognito. Follow the full procedure in section 7 and update every Quick account before deleting the old secret.

The non-secret configuration and Base URL remain available through the website even when secret retrieval is unavailable.

### 2.4 Authorize and review the actions

1. Complete the sign-in pop-up with your own Ticket_System user name and password. Cognito shows the classic hosted UI for the user pool domain. AWS Quick receives an authorization code, exchanges it for tokens, and stores the tokens in its token vault; it never receives your password.
2. On the review page, confirm that the generated actions are exactly `listTickets`, `getTicket` and `updateTicket`. There must be no `POST /tickets`, create or delete action. The website's configuration, OpenAPI-download, and secret operations are authenticated Ticket_API routes only; they are not connector actions.
3. Confirm that `updateTicket` is treated as a **write** operation. Its review form labels must be **Status**, **Category**, **Resolver email**, **Resolution note (Vietnamese)** and **AI suggestion**.
4. Choose **Create and continue**.

The OpenAPI integration documentation describes this as reviewing the available actions, selecting **Create and continue**, choosing users, and selecting **Next**. Other connector pages call the final step **Publish**; use the final action shown by your console.

### 2.5 Share the connector

Share **Ticket API** with the demo users, teams or groups, or with the organization, and set the appropriate permission level. You can also do this later from the connector details page with **Share → Share integration**.

Sharing gives users the connector configuration. It does **not** share your sign-in session: each user must complete the per-user sign-in described below.

## 3. Make `updateTicket` always require approval

Do not rely on Smart Approvals or on a user preference for this action.

1. Open **Customize → Connectors → Ticket API**.
2. Open the connector's **Manage permissions** (or **Action permissions**) controls. They are available from the connector actions menu; the Smart Approvals documentation uses the term **Action permissions**.
3. For `updateTicket`, set the connector-owner level to **Always ask** and save. Leave `listTickets` and `getTicket` as read actions.
4. Confirm that no user-level **Always allow** setting overrides it. **Always ask** at connector-owner level is enforced for every user and cannot be overridden by a user preference.

Why this also disables Smart Approvals for the write:

- Smart Approvals reviews an action only when the connector author chose **Let user choose** (the connector documentation says **Let users choose**) **and** the user's permission is **Ask each time**.
- An action set to **Always ask** goes straight to the user for approval. Smart Approvals does not review it first.
- Smart Approvals never grants new access and does not remove a human approval that policy already requires. It is also currently available only in the Quick desktop and mobile apps, not the web app, so it is not a control you can depend on for this demo.

For the Phase 2 routine, repeat the requirement under the routine's **Uses** settings: `updateTicket` must require approval there too. Routine runs pause in **Needs input** until the owner approves or denies each write.

## 4. Test the action APIs

Open the connector details page and choose **Test action APIs** in the **Actions** section. This option is available for connectors, not knowledge bases.

1. **`listTickets`**
   - Set `status` to `open`.
   - Set `limit` to `2` for a small test (use `10` for a triage batch).
   - Run the action and expect HTTP 200 with an `items` collection of ticket objects, newest first.
   - Confirm that the response is parsed into fields that later steps can use, not merely displayed as an opaque error or a raw string.
2. **`getTicket`**
   - Use a `ticketId` returned by the list test, for example `TK-000042`.
   - Expect HTTP 200 and the full ticket, including `category`, `status`, `resolverNote` and `aiSuggestion`.

Do not use **Test action APIs** to make an unreviewed `updateTicket` call against a ticket you care about. Approval behavior for the write is checked in the flow/routine checkpoints.

If the list action fails to import or to parse, follow [List response parsing](#list-response-parsing-and-the-fallback).

## 5. Author setup, user sign-in, refresh and Re-Connect

| Stage | Who does it | How often | What happens |
|---|---|---|---|
| Register the redirect URL, fill the Custom OAuth app form, review actions and set permissions | Demo owner registers the redirect; connector author uses **AWS Quick setup** or the CLI and sets permissions | Once per connector in each Quick account | Creates the shared OAuth configuration and action policy |
| Share the connector | Connector author | Once, then when membership changes | Makes the connector available; it does not copy tokens |
| Sign in through the pop-up | Every Quick user, including the author | Once per user, then again after sign-in expires | Creates that user's token-vault entry; the user acts as themselves |
| Access-token refresh | AWS Quick | Automatically until the refresh token expires | The 60-minute access token is renewed with the refresh token |
| **Re-Connect** | The affected user, or the routine owner for a routine | After the 30-day refresh window or a revoked/interrupted session | Repeats the sign-in and replaces the stored tokens |

Important consequences:

- The author's sign-in does not authorize anyone else. A user who has not signed in sees **Sign in** on the connector details page.
- Quick stores OAuth tokens in a token vault in the Quick account and uses the refresh token to renew the access token. The Cognito access token is valid for 60 minutes; the refresh token is valid for **30 days**.
- Refreshing does not extend the 30-day window. This stack does not enable Cognito refresh-token rotation, and even with rotation the new refresh token keeps only the remaining time of the original window. After expiry, Quick cannot refresh and the action needs sign-in.
- Use **Re-Connect** on the connector details page after expiry or an interrupted session. If the connector has never been signed in, the button is **Sign in** instead.
- A routine runs with the routine owner's connector sign-ins. If that sign-in is needed and absent, the routine asks for it and the run fails if the owner does not sign in. After the 30-day expiry, the owner must **Re-Connect** and then rerun or wait for the next schedule. Tickets that were not approved remain unchanged.
- Creating a separate connector in another Quick account repeats the author setup there. You do not create another Cognito app client: register that account's redirect URL and use the same client values.

## 6. Data-region warning

The Ticket API, Cognito user pool and ticket data store are in **ap-southeast-1**. AWS Quick invokes the connector from the Quick account, which can be in any AWS Region.

**When the Quick account is outside ap-southeast-1, ticket data leaves ap-southeast-1 and is processed in the Quick account's Region.** That includes ticket titles, descriptions, resolver notes and AI suggestions, and any data Quick stores for runs. The connector uses public HTTPS endpoints; there is no private cross-Region path in this demo.

This is acceptable **only for demo or seed data**. Do not connect this demo to real customer, employee or production ticket data. Use a Quick account in ap-southeast-1 if data must remain in that Region, and confirm your organization's data-residency requirements before sharing the connector.

## 7. One shared Quick_Client and client secret

All Quick accounts use the same Cognito app client, `QuickUserPoolClient` (the **Quick_Client**), and therefore the same client ID and client secret. The OpenAPI spec and connector configuration are the same in every account; only each account's redirect URL differs. The stack's `QuickRedirectUrls` list is the set of callback URLs allowed for that one client.

Treat the client secret as a shared confidential credential:

- Only the connector author needs the secret to fill the form. Separately, every authenticated Web_App user can retrieve the original secret through **AWS Quick setup**; there is no role/group restriction in this demo version.
- Do not commit it, place it in generated or downloaded files, send it to other Quick users, or print it in logs. Use **Reveal secret** / **Copy secret** on the website or `show-oauth-config.sh --show-secret` only for the form. The website retains it only in memory and never accepts a typed secret.
- Anyone who has the client ID, secret and a registered redirect URL can configure a connector as this client. Give Web_App and connector-author access only to trusted demo users, use only demo/seed data, and rotate for everyone if one copy leaks.

### 7.1 Rotation is supported natively

Amazon Cognito now supports on-demand app-client secret rotation: `AddUserPoolClientSecret` adds a second secret, an app client can have up to two active secrets, and `DeleteUserPoolClientSecret` removes the old one. This permits a zero-downtime rotation. The design's older fallback of replacing the CloudFormation logical ID is **not** needed for routine secret rotation.

Use the following procedure. It was checked against the Cognito API and developer documentation linked at the end of this page.

#### Step 1: Identify the client and current secrets

```bash
USER_POOL_ID="$(aws cloudformation describe-stacks \
  --stack-name ticket-demo --region ap-southeast-1 \
  --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue | [0]" \
  --output text)"
QUICK_CLIENT_ID="$(aws cloudformation describe-stacks \
  --stack-name ticket-demo --region ap-southeast-1 \
  --query "Stacks[0].Outputs[?OutputKey=='QuickClientId'].OutputValue | [0]" \
  --output text)"

aws cognito-idp list-user-pool-client-secrets \
  --user-pool-id "$USER_POOL_ID" \
  --client-id "$QUICK_CLIENT_ID" \
  --region ap-southeast-1 \
  --query 'ClientSecrets[].{Id:ClientSecretId,Created:ClientSecretCreateDate}' \
  --output table
```

Record the existing secret ID as the **old** ID. The list operation returns IDs and creation dates only, never secret values. Use your actual stack name/Region if they differ.

#### Step 2: Add a second, new secret and securely capture its value

```bash
aws cognito-idp add-user-pool-client-secret \
  --user-pool-id "$USER_POOL_ID" \
  --client-id "$QUICK_CLIENT_ID" \
  --region ap-southeast-1 \
  --output json
```

Do not pass `--client-secret`, so Cognito generates the value. The response's `ClientSecretDescriptor.ClientSecretValue` contains the new secret. Copy it immediately from the response into the **secure rotation record** (the approved secret store or password-manager entry used for this operation), then use that record to update every connector. For a Cognito-generated value, this `AddUserPoolClientSecret` response and the secure record are the only sources of the value: it is not retrievable later. `DescribeUserPoolClient` never returns secrets added by rotation, and `ListUserPoolClientSecrets` returns metadata only. The value is returned only when Cognito generates the secret. If you choose a custom value instead, Cognito does not return it and you must already know it.

There are now two valid secrets, so connectors still using the old one keep working while you update them. Do not redirect this command's output to an unprotected file or a log, and do not put the value in the repository, a ticket, a chat message or shell history.

#### Step 3: Update every connector, then verify

For **every** Quick account that has a Ticket API connector:

1. Open **Customize → Connectors → Ticket API**, choose **Edit** from the connector menu, and replace **Client secret** with the new value from the secure rotation record. Save.
2. Use **Test action APIs** on `listTickets` and `getTicket`, or ask a user to **Re-Connect**, to confirm the new secret works.

While both secrets are still active, `show-oauth-config.sh --show-secret` and **AWS Quick setup → Reveal/Copy secret** continue to return the original secret because that is the value Cognito exposes. Use the secure rotation record for the new value during these updates, not either retrieval path. After the original is deleted, the website reports `SECRET_UNAVAILABLE` and the CLI prompts for the active secret from the secure record; neither website nor CLI provides a way to store a rotated value.

Because all accounts share the client, missing one connector leaves it broken after the old secret is deleted.

#### Step 4: Delete the old secret

Only after every connector is updated and verified:

```bash
aws cognito-idp list-user-pool-client-secrets \
  --user-pool-id "$USER_POOL_ID" \
  --client-id "$QUICK_CLIENT_ID" \
  --region ap-southeast-1 \
  --query 'ClientSecrets[].{Id:ClientSecretId,Created:ClientSecretCreateDate}' \
  --output table

aws cognito-idp delete-user-pool-client-secret \
  --user-pool-id "$USER_POOL_ID" \
  --client-id "$QUICK_CLIENT_ID" \
  --client-secret-id '<old-secret-id>' \
  --region ap-southeast-1
```

Cognito refuses to delete the last remaining secret. Keep the new secret ID, creation date and active value in the secure rotation record; never record its value in the repository.

### 7.2 Rotation caveats for this stack

- **Rotated secrets come from the secure record; they are not read back from Cognito.** `DescribeUserPoolClient` returns `ClientSecret` only for the original create-time secret, never for secrets added with `AddUserPoolClientSecret`; `ListUserPoolClientSecrets` returns metadata only. **AWS Quick setup** uses that same describe operation, returns only the original while available, and returns `SECRET_UNAVAILABLE` after it is unavailable; it never falls back to a stale value, accepts a typed replacement, or affects non-secret configuration. `quick/scripts/show-oauth-config.sh --show-secret` uses the original secret while Cognito returns it, including while both secrets are active during rotation. Once the original is unavailable, the script explains the limitation and, in an interactive terminal, prompts for the active secret from the secure rotation record with echo disabled. Non-interactive use, piped input or redirected output fails clearly instead of accepting or printing a secret. `quick/scripts/oauth-check.sh` uses the same secure fallback for its token exchange and likewise fails clearly rather than prompting in non-interactive execution. Neither script accepts the secret as a command-line argument or reads it from a file. Keep the active value only in the secure rotation record.
- **Do not enable managed Secrets Manager rotation for this demo connector.** Setting `PublishSecretsInAWSSecretsManager` makes Cognito store and rotate the secret every seven days by default and stops returning plaintext through `DescribeUserPoolClient`. The Quick connector does not read Secrets Manager automatically, so each rotation would break every connector until an author manually updated it. Managed rotation also disallows `AddUserPoolClientSecret` and `DeleteUserPoolClientSecret`. The stack deliberately leaves `PublishSecretsInAWSSecretsManager` unset, which defaults to `false`.
- **Do not confuse secret rotation with app-client replacement.** `GenerateSecret` requires CloudFormation replacement. If a stack change replaces `QuickUserPoolClient` (or you deliberately change its logical ID), the **client ID changes as well**, and every connector in every Quick account must be updated with the new client ID and secret and must sign in again. Use native secret rotation for credential rotation; reserve replacement for a deliberate client rebuild.
- A user pool app client can have at most two secrets at a time. If two exist and one is stale, delete the stale one before starting another rotation.

## 8. Troubleshooting

### `redirect_mismatch` in the Cognito pop-up

**Cause:** the `redirect_uri` Quick sends is not registered exactly for `QuickUserPoolClient`, or the form value differs from the registered value.

1. Copy the **Redirect URL** from the Quick form again; do not reconstruct it from memory.
2. Run `quick/scripts/add-redirect-url.sh '<url>'` and wait for the deployment.
3. Run `quick/scripts/show-oauth-config.sh` and compare `Redirect URLs:` character for character, including scheme, host, path and trailing slash.
4. Retry sign-in. If you created connectors in several Quick accounts, each account's callback must be in the list.
5. If the list still contains only `https://localhost/quick-placeholder`, the real URL was not registered; the placeholder cannot complete a normal browser redirect.

### HTTP 401 from the Ticket API or Quick

First determine which component returned 401:

- **Ticket API 401 with `{"error":"UNAUTHORIZED"}` and no useful identity:** the token reached Lambda but had neither a non-empty `email` nor a non-empty `username` claim. Use the Cognito access token from this connector's authorization-code flow, not an arbitrary JWT.
- **API Gateway 401 before Lambda:** the token failed issuer, signature, expiry, `aud` or `client_id` validation. Cognito access tokens carry `client_id`, not `aud`, and API Gateway checks `client_id` only when `aud` is absent. The HTTP API JWT authorizer audience must include both the Web_Client ID and the Quick_Client ID. Confirm the deployed template has `QuickUserPoolClient` in `JwtAuthorizer.Audience`, redeploy if it does not, and compare `QuickClientId` from `show-oauth-config.sh` with the token's client.
- **Token endpoint errors such as `invalid_client`:** the client ID or secret in the connector does not match Cognito. Re-enter them from `show-oauth-config.sh` and, only when needed, `show-oauth-config.sh --show-secret`. After the original secret is deleted, that command prompts for the active value from the secure rotation record; `quick/scripts/oauth-check.sh` uses the same fallback for its token exchange. See the rotation caveats in section 7.2.
- **An old or stale sign-in:** open the connector details and choose **Re-Connect**, then retry. Access tokens expire after 60 minutes; Quick should refresh them, but an expired or revoked refresh token requires a new sign-in.

Do not log tokens or paste them into a JWT debugger on a shared machine. Decode only non-secret claim metadata if you need to inspect `client_id`, `username` or `exp`.

### Expired sign-in on a flow or routine

The run shows **Needs input** for sign-in, or it fails because the connector sign-in expired. A routine is the common case: it runs with its owner's sign-in and fails if that sign-in is not renewed.

1. Open the connector as the affected user or routine owner.
2. Choose **Re-Connect** (or **Sign in** if it has never been used).
3. Complete the Cognito pop-up.
4. Rerun the flow. For a routine, wait for the next schedule or trigger a test run; confirm the owner's sign-in is valid before the next 30-day expiry.

An expired sign-in does not justify turning off approval. Unapproved tickets stay unchanged.

### Spec validation errors

Local errors are printed by `npm --prefix quick run build:openapi`; the script writes no file when any rule fails. Run `npm --prefix quick test` for the validator unit tests.

Quick shows import errors below the schema editor. Common causes in the official documentation are:

- Missing `openapi`, `info`, `servers` or `paths`.
- Invalid path pattern or operation ID, or missing/over-5000-character descriptions.
- `type: array`, `allOf`, `oneOf`, `anyOf`, `not`, or circular `$ref`.
- A media type other than `application/json`, a file over 1 MiB, or more than 100 operations.
- An unsupported security scheme, or an OAuth flow without authorization/token URLs and scopes.

Fix `quick/lib/openapi.mjs` or the generator inputs, rebuild, and import the new file. Do not patch the generated JSON, because the next build overwrites it. If the build reports `Stack output ... was not found`, deploy the updated infrastructure first; an old stack does not have `OAuthAuthorizeUrl` or `OAuthTokenUrl`.

### List response parsing and the fallback

Quick does not support `type: array`. To avoid it, the generated `listTickets` 200 response is an object with an `items` property that has a description but **no `type`**. The real API returns `{"items":[...]}`.

**Current verification status:** local generation and validator tests are in place; live Quick import and response parsing are still to be recorded at checkpoint 14.

During **Test action APIs**, check that `listTickets` returns 200 and that the `items` value is usable as a list of ticket objects. Keep `limit` small (2 for a test, 10 for triage) because a flow keeps at most 20,000 characters per step output; an agent step receives only a preview when output is larger.

If Quick rejects the untyped `items` property at import, or accepts the import but cannot parse the list at run time, apply the design's fallback:

1. In `quick/lib/openapi.mjs`, change the `listTickets` 200 response schema to a plain `type: object` with only a description (remove the `items` property).
2. Keep `limit` small in every caller so the response stays within the step-output limit.
3. Run `npm --prefix quick test`, rebuild with `npm --prefix quick run build:openapi`, re-import the spec, and repeat **Test action APIs**.
4. Record here whether the untyped `items` form or the fallback worked, with the date and Quick Region, so the next author does not have to rediscover it.

Do not "fix" either version by adding `type: array`; Quick rejects it.

## 9. Requirements checklist

| Requirement | Where this runbook covers it |
|---|---|
| quick-connector-setup 8.1 | Sections 1–2: authenticated website alternative to `build-openapi.mjs` and `show-oauth-config.sh`, plus the unchanged CLI path |
| quick-connector-setup 8.2 | Section 2.3: exact Base URL, Client ID, Client secret, Public OAuth client, OAuth URL and Redirect URL field mapping |
| quick-connector-setup 8.3 | Sections 2.2–2.3: exact Quick pre-filled Redirect URL, owner registration with `add-redirect-url.sh`, and the Web_App/Amplify-domain prohibition |
| quick-connector-setup 8.4 | Sections 1A, 2.3, 2.4 and 5–7: shared-secret warning, post-rotation limitation, trusted-demo-users/seed-data-only restriction, and exactly three connector actions |
| quick-ticket-triage 8.1 | Sections 1–2: generate/download and import the three-operation OpenAPI specification |
| quick-ticket-triage 8.2 | Sections 2.2–2.5 and 5: author setup, per-user sign-in, refresh, 30-day expiry and **Re-Connect** |
| quick-ticket-triage 8.4 | Section 3: `updateTicket` is **Always ask** and cannot be auto-approved by Smart Approvals |
| quick-ticket-triage 8.5 | Section 8: `redirect_mismatch`, HTTP 401, expired sign-in and spec validation errors |
| quick-ticket-triage 14.4 | Section 6: data leaves ap-southeast-1 for a Quick account elsewhere; demo/seed data only |
| quick-ticket-triage 14.6 | Section 7: one shared Quick_Client and secret, with a verified rotation procedure |

## Official references

Checked on 2026-12-16:

- AWS Quick, [OpenAPI Specification integration](https://docs.aws.amazon.com/quick/latest/userguide/openapi-integration.html) — console path, JSON/1 MB/1–100 operations, OAuth 2.0 flows, extensions, validation errors, sharing and troubleshooting.
- AWS Quick, [Authentication methods](https://docs.aws.amazon.com/quick/latest/userguide/quick-action-auth.html) — Custom OAuth app fields, token vault, 3LO sign-in and automatic access-token refresh.
- AWS Quick, [Integration workflows](https://docs.aws.amazon.com/quick/latest/userguide/integration-workflows.html) — **Sign in**, **Re-Connect**, **Test action APIs**, edit and share.
- AWS Quick, [Connectors and tool permissions](https://docs.aws.amazon.com/quick/latest/userguide/connector-tool-permissions.html) — **Let users choose**, **Always ask**, **Always allow**, **Ask each time**, and read/write defaults.
- AWS Quick, [Managing Smart approvals](https://docs.aws.amazon.com/quick/latest/userguide/managing-smart-approvals.html) — eligibility, the **Always Ask** bypass, desktop/mobile-only availability and audit behavior.
- AWS Quick, [Running and monitoring a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-running-monitoring.html) — **Needs input**, routine **Uses**, owner sign-in, Mission Control and the 20,000-character step output.
- AWS Quick, [Editing a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-editing.html) — capabilities and action permissions.
- Amazon Cognito, [Application-specific settings with app clients](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-client-apps.html) — two secrets per client, rotation behavior, `DescribeUserPoolClient` visibility rules and managed Secrets Manager secrets.
- Amazon Cognito API, [AddUserPoolClientSecret](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AddUserPoolClientSecret.html), [DeleteUserPoolClientSecret](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DeleteUserPoolClientSecret.html) and [ListUserPoolClientSecrets](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_ListUserPoolClientSecrets.html).
- Amazon Cognito, [Refresh tokens](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html) — 30-day default expiry, refresh behavior and the fixed validity window.
- Amazon Cognito, [Access tokens](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-access-token.html) — access-token claims and configurable expiry.
- Amazon API Gateway, [Control access to HTTP APIs with JWT authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html) — `aud` is checked before `client_id`; an access token without `aud` is authorized by `client_id`.
- Amazon Cognito, [AWS::Cognito::UserPoolClient](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-cognito-userpoolclient.html) — `GenerateSecret` requires replacement; `PublishSecretsInAWSSecretsManager` defaults to false and rotates managed secrets every seven days.
- AWS Secrets Manager, [How Amazon Cognito uses AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/latest/userguide/integrating_how-services-use-secrets_cognito-idp.html) — managed secret behavior and the instruction not to delete the managed secret directly.