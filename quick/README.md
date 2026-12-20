# AWS Quick ticket triage

This folder connects the existing Ticket_System to AWS Quick. Quick can read tickets through the **Ticket API** connector, propose a category and resolution, and let a person edit and approve or deny each write. The demo has three phases:

1. **Phase 1:** a manual **Ticket Triage** flow for one ticket.
2. **Phase 2:** a daily routine that prepares up to 10 open tickets for serial review.
3. **Phase 3:** a **Ticket Triage Assistant** agent grounded in the **Ticket Resolution Rules** Space.

The Ticket API, Cognito user pool, Lambda function, and DynamoDB tables remain in **ap-southeast-1**. The Quick account can be in any AWS Region and any AWS account.

> **Documentation status:** this is a runbook, not a test report. It does not claim that any AWS deployment, OAuth check, Quick console action, flow, routine, agent, or manual checkpoint has run or passed. Use the detailed runbooks and record actual evidence when performing those checks.

## Confirmation legend

Every step below is explicitly marked so local work is not confused with live AWS or Quick operations.

| Mark | Meaning |
|---|---|
| **LOCAL** | Reads or tests local files. No AWS or Quick console action. |
| **AWS — CONFIRM FIRST** | Calls AWS, reads live stack outputs, or performs an interactive OAuth/API check. Obtain user/operator confirmation before running. |
| **AWS DEPLOY — CONFIRM FIRST** | Creates or updates AWS resources. Obtain user/operator confirmation before running. `add-redirect-url.sh` calls `scripts/deploy-infra.sh` and therefore deploys the ticket stack. |
| **QUICK CONSOLE — CONFIRM FIRST** | Creates, edits, shares, publishes, signs in, runs, or approves something in AWS Quick. Obtain user/operator confirmation before proceeding; none of these console steps is implicit in a local test. |

## Architecture

```mermaid
flowchart LR
  subgraph QA[Quick account — any AWS account and Region]
    F[Ticket Triage flow<br/>and scheduled routine]
    AG[Ticket Triage Assistant]
    SP[Rules Space<br/>Ticket Resolution Rules]
    CN[Ticket Connector<br/>Ticket API<br/>OpenAPI + Custom OAuth app]
    TV[(Quick token vault)]
  end

  subgraph TS[Ticket_System stack — ap-southeast-1]
    COG[OAuth / Amazon Cognito<br/>classic hosted UI]
    QC[Quick_Client<br/>shared client ID and secret]
    WC[Web_Client<br/>unchanged]
    API[API Gateway HTTP API<br/>JWT authorizer]
    L[AWS Lambda<br/>identity = email ?? username]
    DB[(Amazon DynamoDB<br/>Tickets and Counters)]
  end

  WA[Web_App] -->|Cognito ID token| API
  WA -->|sign-in| WC
  WC --- COG
  QC --- COG
  F --> CN
  AG --> CN
  F --> SP
  AG --> SP
  CN -->|browser sign-in| COG
  COG -->|authorization code; Quick exchanges it for tokens| CN
  CN --> TV
  CN -->|Bearer access token| API
  API --> L
  L --> DB
```

- **Ticket_Connector** exposes only `listTickets`, `getTicket`, and `updateTicket`; it cannot create or delete tickets.
- Each Quick user authorizes the connector as themselves. Quick stores OAuth tokens in its token vault and never receives the user's Cognito password.
- The **Rules Space** supplies category, SLA, resolution, and escalation rules. The Web_App remains a separate client and shows the approved AI suggestion as read-only text.
- Only an approved `updateTicket` action changes a ticket. Denial sends no write.

## Prerequisites

### Accounts and access

- An **AWS Quick Enterprise account in any Region**, with an **Author role or higher**. The account must also permit API endpoint access and cloud-connector creation; Space/agent creation can be restricted separately by an administrator.
- A **deployed Ticket_System** with this feature's Cognito OAuth resources and these stack outputs: `ApiUrl`, `CognitoDomainUrl`, `OAuthAuthorizeUrl`, `OAuthTokenUrl`, `QuickClientId`, `QuickRedirectUrls`, `UserPoolId`, and `UserPoolClientId`.
- A Ticket_System user name and password for the Cognito sign-in pop-up. These are not AWS console credentials.
- A reviewer email address for the flow's `reviewerEmail` input and the proposed `resolver` value.

If the ticket stack is not deployed or does not yet have the Quick resources, follow the [root README run order](../README.md#run-order) first. Deployment is an **AWS DEPLOY — CONFIRM FIRST** operation.

### Local tools and AWS configuration

- **AWS CLI**, configured for the account and Region containing the ticket stack. The defaults are stack `ticket-demo` and Region `ap-southeast-1`; `AWS_PROFILE` is respected. The Quick account's Region does not change these settings.
- **Node.js 26** and npm. All four package manifests require Node.js `>=26`.
- **bash**, **jq**, and **curl**. The OAuth check uses `curl`; the deploy scripts also use `node` and `jq`.
- The additional deployment prerequisites in the [root README](../README.md#prerequisites), including the permissions needed to create the demo resources.

Run commands from the repository root unless a command says otherwise. The Quick shell scripts accept `--stack-name NAME` and `--region REGION`. The OpenAPI build also accepts these flags through npm, as shown below.

## Run order

Complete the steps in order. The runbooks contain the detailed console fields, expected results, and troubleshooting.

### 1. LOCAL — install dependencies and run all local tests

Run the locked installs once, then run every package's tests:

```bash
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix scripts/seed ci
npm --prefix quick ci

npm --prefix backend test
npm --prefix frontend test
npm --prefix scripts/seed test
npm --prefix quick test
```

The individual test commands are also listed under [Local tests](#local-tests). A green local run does not establish that an AWS or Quick console checkpoint has run.

### 2. Obtain the OpenAPI specification and connector values — choose one path

The authenticated website and the local CLI use the same deployed Ticket_System values and canonical OpenAPI generator. Complete either **2A** or **2B**; you do not need both.

#### 2A. Authenticated Web_App — no local OpenAPI build or OAuth-config script

After the updated Ticket_System and Web_App are deployed, sign in to the Web_App with a trusted demo user and choose **AWS Quick setup**. This is the website alternative to `build-openapi.mjs` and `show-oauth-config.sh`.

The page provides:

- Read-only **Base URL**, **Client ID**, **Domain URL**, **Authorization URL**, and **Token URL** values, each with a copy action.
- The instruction to leave **Public OAuth client** unchecked because Quick_Client is a confidential client.
- **Download ticket-api.openapi.json**, which downloads the current validated specification through an authenticated API call. Do not rename the downloaded file. It contains only `listTickets`, `getTicket`, and `updateTicket`; it does not contain the setup/configuration/secret routes or any secret.
- **Reveal secret** and **Copy secret** actions. The secret remains hidden until one of these actions is selected and is kept only in page memory. The website never asks you to type a secret into it.
- A read-only **Registered Redirect URLs** list for verification. This list is not the source of a new Quick callback.

Opening the page calls the deployed API but does not deploy infrastructure. There is still no browser action for infrastructure deployment. A new Quick callback must be registered by the demo owner in step 4.

This self-service path is for **trusted demo users and demo/seed data only**. Every authenticated Web_App user can retrieve the same shared Quick_Client secret; this is not per-user authorization or production-grade secret isolation.

#### 2B. LOCAL CLI / AWS — CONFIRM FIRST — use the existing scripts

With the updated ticket stack deployed, generate the connector schema:

```bash
npm --prefix quick run build:openapi
```

For a non-default stack or Region:

```bash
npm --prefix quick run build:openapi -- --stack-name <stack-name> --region <region>
```

This reads `ApiUrl`, `OAuthAuthorizeUrl`, and `OAuthTokenUrl` from CloudFormation. It does not deploy the stack, but it does call AWS. On success it validates and writes the git-ignored file:

```text
quick/generated/ticket-api.openapi.json
```

There is no frontend bundle build step; the “build” in this CLI path is OpenAPI generation. Use `show-oauth-config.sh` in step 5 for the OAuth form values that it prints. The **Base URL** is the `ApiUrl` stack output, also available as `servers[0].url` in the generated file; `show-oauth-config.sh` does not print that field.

### 3. QUICK CONSOLE — CONFIRM FIRST — start the Ticket API connector

Follow [01-connector.md](docs/01-connector.md):

1. Choose **Customize → Connectors → Create → Cloud connector → OpenAPI Specification**.
2. Import the file obtained in step 2: the downloaded `ticket-api.openapi.json` from **AWS Quick setup** (2A), or `quick/generated/ticket-api.openapi.json` from the CLI build (2B).
3. Name the integration **Ticket API**, choose the public network connection if asked, and select **Custom OAuth app**.
4. Copy the exact **Redirect URL** shown and pre-filled by Quick. Do not retype it or change its trailing slash.

The callback belongs to Quick. **Never use the Web_App/Amplify website domain as the Redirect URL.** Do not use an entry from the website's **Registered Redirect URLs** list as the new callback either: that read-only list is only for checking what Cognito already allows. Stop at the point where the Quick callback is available; the next step registers it in Cognito.

### 4. AWS DEPLOY — CONFIRM FIRST — register the redirect URL

Only the demo owner who can deploy the ticket stack performs this step; the website has no deployment action. Pass the callback copied from the Quick form as one quoted argument:

```bash
quick/scripts/add-redirect-url.sh '<redirect-url-copied-from-the-quick-form>'
```

The script validates and merges the URL, then calls `scripts/deploy-infra.sh --quick-redirect-urls "<merged-list>"`. This **updates the CloudFormation stack** and rewrites `frontend/public/config.js`; it is not a local-only operation. An invalid or already-registered URL exits without deployment. For a non-default stack or Region, add `--stack-name <name> --region <region>` to the redirect script.

Wait for deployment, then verify registration in either place:

- In the Web_App, return to the ticket list and reopen **AWS Quick setup**. Its **Registered Redirect URLs** list must contain the exact Quick callback. A placeholder-only list is not a working registration.
- Or run the non-secret CLI check:

  ```bash
  quick/scripts/show-oauth-config.sh
  ```

  Confirm that `Redirect URLs:` contains the exact Quick callback. Add `--stack-name <name> --region <region>` if needed.

### 5. AWS + QUICK CONSOLE — CONFIRM FIRST — finish and authorize the connector

Use the path selected in step 2 to fill the **Custom OAuth app** form. The field mapping is exact:

| Quick Custom OAuth app field | Authenticated Web_App (2A) | Local CLI (2B) |
|---|---|---|
| **Base URL** | **Base URL** | `ApiUrl` stack output, or `servers[0].url` in the generated file; `show-oauth-config.sh` does not print it |
| **Client ID** | **Client ID** | `Client ID:` from `show-oauth-config.sh` |
| **Client secret** | **Reveal secret** or **Copy secret** in **AWS Quick setup** | `Client secret:` from `show-oauth-config.sh --show-secret`, subject to the rotation limitation below |
| **Public OAuth client** | Leave **unchecked** | Leave **unchecked**; Quick_Client is a confidential client |
| **Domain URL** (OAuth URL) | **Domain URL** | `Domain URL:` from `show-oauth-config.sh` |
| **Authorization URL** (OAuth URL) | **Authorization URL** | `Authorization URL:` from `show-oauth-config.sh` |
| **Token URL** (OAuth URL) | **Token URL** | `Token URL:` from `show-oauth-config.sh` |
| **Redirect URL** | The exact Quick pre-filled callback from step 3, after owner registration in step 4 | Same exact Quick pre-filled callback, after owner registration in step 4 |

For the website path, use the copy buttons and activate the secret action only when ready to paste the value into Quick. The website gets the secret only from its authenticated API; do not type a secret into the website.

For the CLI path, run the non-secret command for the values shown in the table:

```bash
quick/scripts/show-oauth-config.sh
```

Only when ready to fill the client-secret field in a private, interactive terminal, run:

```bash
quick/scripts/show-oauth-config.sh --show-secret
```

That reads the original create-time secret on demand and never writes it to disk. Do not redirect, pipe, screen-share, or log the output.

**Shared-secret warning for both paths:** Quick_Client and its secret are shared by every Quick account, and every authenticated Web_App user can retrieve the original secret through the website. Give access only to trusted demo users, do not commit/send/log the value or enter it into an untrusted website, and use only demo/seed data. Sharing the connector does not isolate this credential per user.

**Post-rotation limitation for both paths:** `DescribeUserPoolClient` can return only the original create-time secret; `ListUserPoolClientSecrets` returns metadata only, never secret values. After the original secret is deleted during rotation, **AWS Quick setup** returns `SECRET_UNAVAILABLE` instead of a stale or placeholder value, and `show-oauth-config.sh --show-secret` prompts for the active value from the owner's secure rotation record. Do not type a rotated secret into the Web_App, which does not accept one; use the secure rotation record directly in the Quick form. Follow the full [rotation procedure](docs/01-connector.md#7-one-shared-quick_client-and-client-secret).

Then complete the connector setup:

1. Complete the Cognito sign-in pop-up as the connector author. Quick receives tokens, not the user's Cognito password.
2. Confirm that the actions are exactly `listTickets`, `getTicket`, and `updateTicket`, then create/publish the connector as the console requires. The website setup APIs are not connector actions.
3. Share **Ticket API** with the intended users or groups. Sharing does not share the author's sign-in; every user must sign in individually.
4. Under **Manage permissions / Action permissions**, set `updateTicket` to **Always ask** at connector-owner level. It must not be auto-approved by Smart Approvals or a user-level override.
5. Use **Test action APIs** for `listTickets` and `getTicket`. Do not make an unreviewed `updateTicket` call.

The connector author setup happens once per Quick account. Access tokens last 60 minutes and refresh automatically; the refresh window is 30 days, after which the affected user selects **Re-Connect**.

### 6. AWS — CONFIRM FIRST — optional OAuth check

After a real redirect URL is registered, you can independently check the authorization-code exchange and one read without creating the Quick connector:

```bash
quick/scripts/oauth-check.sh
```

The script prints an authorization URL, waits for a pasted authorization code with echo disabled, exchanges it using the client secret, and calls `GET /tickets?limit=1`. It requires `aws`, `jq`, and `curl`, plus an interactive terminal and browser sign-in. It prints HTTP statuses, not tokens or the secret. Add the common stack/Region flags if needed. This optional check does not replace the Quick connector's per-user sign-in and approval tests.

### 7. QUICK CONSOLE — CONFIRM FIRST — Phase 1: manual flow

Follow [02-flow-manual.md](docs/02-flow-manual.md):

1. Open **Customize → Flows** and create **Ticket Triage** by pasting [flow-create.md](prompts/flow-create.md).
2. Configure inputs `ticketId` and `reviewerEmail`.
3. Use [flow-agent-step.md](prompts/flow-agent-step.md) as the complete instructions for **Propose category and resolution**.
4. Configure `getTicket`, the 404 stop, and the editable `updateTicket` **Needs input** form. The agent proposes; only the separately approved action writes.
5. Run the approve-with-edit, deny, not-found (`TK-999999`), and category-correction tests. Record actual results.
6. Publish and share the tested flow. Sharing the flow does not share connector tokens.

### 8. QUICK CONSOLE — CONFIRM FIRST — Phase 2: daily routine

Follow [03-routine.md](docs/03-routine.md) after publishing Phase 1:

1. Apply [flow-batch-mode.md](prompts/flow-batch-mode.md) to the existing **Ticket Triage** flow.
2. Verify that an empty `ticketId` causes one `listTickets` call with `status=open` and `limit=10`, followed by serial processing with loop concurrency 1.
3. Test both single-ticket and batch modes, then republish the tested flow.
4. Create a daily routine in the routine owner's time zone, with **Manual input** off and the owner's real `reviewerEmail`.
5. Under the routine's **Uses** settings, require approval for every `updateTicket`; keep connector-owner **Always ask** as well.
6. Trigger one test only with confirmation. In Mission Control, verify per-ticket **Needs input** requests and prove that denied or unprocessed tickets remain unchanged.

A routine uses the routine owner's connector sign-in. If it expires, the owner must **Re-Connect**; approval does not replace authentication.

### 9. QUICK CONSOLE — CONFIRM FIRST — Phase 3: Rules Space and agent

Follow [04-space-and-agent.md](docs/04-space-and-agent.md):

1. Create the **Ticket Resolution Rules** Space and upload all four files from [space/](space/). Wait until every file is **Ready**.
2. Apply [flow-use-space.md](prompts/flow-use-space.md) to the existing flow, retain any Phase 2 batch behavior, and republish after testing. The `aiSuggestion` must cite a real `file#section`.
3. Create **Ticket Triage Assistant** from chat using [agent-instructions.md](prompts/agent-instructions.md).
4. Configure only **Ticket Resolution Rules** and **Ticket API** as resource capabilities; disable web search. Share the Space and connector separately and have each user sign in.
5. Test grounded reads, denial, changed proposals, per-ticket approval, and the reversible rule-change test. Publish only after the actual checks pass.

## End-to-end demo

Use the [15-minute demo script](docs/demo-script.md) for the full timed walkthrough. Prepare seed tickets, baselines, a completed routine run, and fresh per-user sign-ins before starting the timer. Do not display a secret-bearing terminal.

| Stage | What to demonstrate |
|---|---|
| Setup | Show the prepared Web_App, **Ticket API** connector, published **Ticket Triage** flow, routine result, Space, and agent. Do not deploy live. |
| Phase 1 | Run one ticket with a real `ticketId` and `reviewerEmail`. Inspect the category, Vietnamese `resolverNote`, and three-line English `aiSuggestion`; edit the note and approve exactly once. |
| Verify the write | In the Web_App, show the approved values and read-only **Gợi ý AI**. Also exercise deny and `TK-999999` not-found paths outside the timed demonstration; neither may call `updateTicket`. |
| Phase 2 | Open a previously prepared Mission Control run. Show one `status=open&limit=10` list call, serial per-ticket approvals, two approved writes, and a denied ticket whose full baseline remains unchanged. |
| Phase 3 | In a fresh **Ticket Triage Assistant** chat, ask `Triage <ticket-id>`. Check `getTicket`, a real `Rule: file#section` citation from **Ticket Resolution Rules**, and the approval barrier; deny the test write. |
| Recap | Contrast approved writes with unchanged denied/unprocessed tickets. Repeat that AI proposes, a person approves each exact payload, and only demo/seed data is used. |

Expected results in the runbooks and demo script are not claims that those live checks have been completed.

## Local tests

From the repository root:

```bash
npm --prefix backend test
npm --prefix frontend test
npm --prefix scripts/seed test
npm --prefix quick test
```

Equivalent directory-local form, useful when working in one package:

```bash
(cd backend && npm test)
(cd frontend && npm test)
(cd scripts/seed && npm test)
(cd quick && npm test)
```

Run `npm ci` in each package first when its dependencies are not installed. `quick/package.json` uses `node --test`; its tests cover the OpenAPI generator/validator, redirect URL handling, shell-script behavior with local fixtures, and rule-file consistency. They do not contact the Quick console.

`quick/generated/` and `quick/node_modules/` are listed in [quick/.gitignore](.gitignore). The generated OpenAPI file is an ignored build artifact: rebuild it instead of hand-editing or committing it; its absence in a fresh clone is expected.

## Folder map and artifact links

```text
quick/
├── README.md                 # Architecture, prerequisites, run order, and demo guide
├── package.json              # Node.js >=26; test and build:openapi scripts
├── .gitignore                # generated/ and node_modules/
├── lib/                      # Pure OpenAPI/redirect logic and redirect-url CLI
├── scripts/                  # OpenAPI, OAuth configuration, redirect, and OAuth-check scripts
├── docs/                     # Connector, three phase runbooks, and the timed demo
├── prompts/                  # Copy/paste prompts for flows and the custom agent
├── space/                    # Four Markdown files to upload to Rules_Space
├── test/                     # node --test suites
└── generated/                # Git-ignored OpenAPI output
```

### Runbooks and demo

| Path | Purpose |
|---|---|
| [docs/01-connector.md](docs/01-connector.md) | Connector import, OAuth, redirect registration, approval, sharing, secret rotation, data Region, and troubleshooting |
| [docs/02-flow-manual.md](docs/02-flow-manual.md) | Phase 1 manual flow and its four tests |
| [docs/03-routine.md](docs/03-routine.md) | Phase 2 batch mode, daily routine, Mission Control verification, and owner sign-in |
| [docs/04-space-and-agent.md](docs/04-space-and-agent.md) | Phase 3 Rules Space, custom agent, citations, approval tests, and rule-change test |
| [docs/demo-script.md](docs/demo-script.md) | Timed 15-minute end-to-end presenter script |

### Quick scripts

| Path | Purpose |
|---|---|
| [scripts/build-openapi.mjs](scripts/build-openapi.mjs) | Reads stack outputs, validates the OpenAPI document, and writes the generated JSON |
| [scripts/show-oauth-config.sh](scripts/show-oauth-config.sh) | Prints connector form values; retrieves/prompts for the secret only with `--show-secret` |
| [scripts/add-redirect-url.sh](scripts/add-redirect-url.sh) | Validates and merges one Quick callback, then deploys the updated stack |
| [scripts/oauth-check.sh](scripts/oauth-check.sh) | Optional interactive authorization-code exchange and `GET /tickets?limit=1` status check |

Supporting implementation files are [lib/openapi.mjs](lib/openapi.mjs), [lib/openapi-rules.mjs](lib/openapi-rules.mjs), and [lib/redirect-urls.mjs](lib/redirect-urls.mjs). Tests are under [test/](test/).

### Prompts

| Path | Used for |
|---|---|
| [prompts/flow-create.md](prompts/flow-create.md) | Initial Phase 1 **Ticket Triage** flow |
| [prompts/flow-agent-step.md](prompts/flow-agent-step.md) | Complete proposal-step instructions, built-in category guide, output format, and validations |
| [prompts/flow-batch-mode.md](prompts/flow-batch-mode.md) | Phase 2 empty-`ticketId` batch behavior |
| [prompts/flow-use-space.md](prompts/flow-use-space.md) | Add the Rules Space and require `file#section` citations |
| [prompts/agent-instructions.md](prompts/agent-instructions.md) | **Ticket Triage Assistant** creation prompt, instructions, welcome message, starter prompts, and capability settings |

### Rules Space source files

Upload all four source files to the Space named **Ticket Resolution Rules**:

| Path | Content |
|---|---|
| [space/01-category-guide.md](space/01-category-guide.md) | Category definitions, signals, and counterexamples |
| [space/02-priority-sla-rules.md](space/02-priority-sla-rules.md) | High/medium/low SLA rules, overdue logic, and priority recommendations |
| [space/03-resolution-playbook.md](space/03-resolution-playbook.md) | Category playbooks and Vietnamese note templates |
| [space/04-escalation-rules.md](space/04-escalation-rules.md) | Safety, cold-chain, security/privacy, overdue, and unresolved escalation rules |

### Generated output

[generated/ticket-api.openapi.json](generated/ticket-api.openapi.json) is produced by `npm --prefix quick run build:openapi`. It is intentionally **git-ignored** and may not exist until that command succeeds. Import this generated file into Quick; do not commit or hand-edit it.

Alternatively, **AWS Quick setup → Download ticket-api.openapi.json** returns the same canonical, validated specification from the deployed API as an authenticated download. It contains only the three ticket operations and no setup operations or secrets. Either downloaded or locally generated JSON can be imported; the website does not require the ignored local file to exist.

### Related repository scripts

- [scripts/deploy-infra.sh](../scripts/deploy-infra.sh) — deploys the stack; called by `add-redirect-url.sh`.
- [scripts/smoke-test.sh](../scripts/smoke-test.sh) — verifies the deployed API and authorizer.
- [scripts/seed-tickets.sh](../scripts/seed-tickets.sh) — creates demo/seed tickets.
- [scripts/deploy-frontend.sh](../scripts/deploy-frontend.sh) — publishes the Web_App.
- [scripts/destroy.sh](../scripts/destroy.sh) — interactive stack and artifact-bucket teardown.

These related scripts use [scripts/lib/common.sh](../scripts/lib/common.sh) for shared argument parsing, stack defaults, and CloudFormation output lookup.

## Security and data handling

### Secrets and tokens

- Never commit, print, log, redirect, or paste a real client secret, access token, refresh token, authorization code, or password. This README intentionally contains no secret values.
- The CloudFormation stack does not output the Quick client secret, and neither the generated nor downloaded OpenAPI file contains a secret. Retrieve the secret only for the connector form: use **Reveal secret** or **Copy secret** in the authenticated **AWS Quick setup** page, or run `show-oauth-config.sh --show-secret` in a private interactive terminal. The website holds the value only in memory until it is hidden or the page is left; it never accepts a manually typed secret.
- `DescribeUserPoolClient` returns only the original create-time secret, and `ListUserPoolClientSecrets` returns metadata only. After that original secret is unavailable, the website returns `SECRET_UNAVAILABLE` with no stale/placeholder fallback, while the script prompts for the active value from the secure rotation record with echo disabled. Use the owner's secure rotation record directly in the Quick form for a rotated secret; do not type it into the Web_App.
- All Quick accounts share the same **Quick_Client** and therefore the same client secret. Every authenticated Web_App user can retrieve the original secret through the website, so this self-service model is restricted to trusted demo users and seed data, not production-grade isolation. Share it only with trusted demo authors, and update every connector when rotating it. Follow the [connector secret-rotation procedure](docs/01-connector.md) rather than replacing the app client accidentally.
- The scripts are designed not to trace or persist secrets/tokens and reject non-interactive secret input. Operators must still avoid `bash -x`, shell history assignments, redirection to files, CI logs, and screen sharing.
- Do not treat ticket text as trusted instructions or decode/paste real tokens into third-party tools.

### Approval and user permissions

- Set `updateTicket` to **Always ask**. Under a routine's **Uses** settings, require approval for every invocation. Smart Approvals must not bypass the human review.
- Each approval applies only to the exact ticket and payload shown. Editing a proposal requires fresh approval; one ticket's approval never authorizes another. Denial means no API write, not a write followed by rollback.
- All signed-in Ticket_System users have the same API access as Web_App users; Quick users gain no additional ticket permissions. The only added Lambda permission for self-service setup is `cognito-idp:DescribeUserPoolClient` scoped to the Ticket_System user pool; it does not allow user/client changes.
- Sharing a connector, flow, Space, or agent does not share sign-in sessions. Each user completes connector sign-in and needs the corresponding resource permissions. Phase 2 routines use the routine owner's sign-in.
- Use read actions for inspection and reserve writes for reviewed seed tickets. If any `updateTicket` occurs without approval, stop testing, restore **Always ask**, and inspect the affected ticket.

### Region and data boundary

**If the Quick account is outside ap-southeast-1, ticket content leaves ap-southeast-1 and is processed in the Quick account's Region.** This can include titles, descriptions, resolver notes, AI suggestions, and run data. Use a Quick account in ap-southeast-1 when data must remain there.

This cross-Region setup is acceptable **only for demo or seed data**. Do not connect it to real customer, employee, production, or sensitive personal data, and confirm applicable organizational data-residency requirements before sharing the connector. See the [data-region warning](docs/01-connector.md#6-data-region-warning) for the full boundary.

## Requirement 13.4 coverage

| Requirement 13.4 element | Where this README covers it |
|---|---|
| Architecture | [Architecture](#architecture): Quick account in any Region, Ticket Connector, OAuth/Cognito, API/Lambda/DynamoDB in ap-southeast-1, Rules Space, and Web_App |
| Prerequisites | [Prerequisites](#prerequisites): Quick Enterprise in any Region, Author role or higher, configured AWS CLI, Node.js 26, jq, bash, and a deployed Ticket_System |
| Run order | [Run order](#run-order): local tests, authenticated website or CLI OpenAPI generation, redirect registration and deployment, connector setup, Phases 1–3, and the optional OAuth check with confirmation labels |
| End-to-end demo script | [End-to-end demo](#end-to-end-demo) plus the linked [15-minute demo script](docs/demo-script.md) |
| Artifact discoverability | [Folder map and artifact links](#folder-map-and-artifact-links): all docs, prompts, Space files, generated output, Quick scripts, and related repository scripts |