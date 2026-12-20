# Ticket Management Demo

A Vietnamese ticket-management web app for an agriculture and food manufacturing company. The demo uses a static frontend on AWS Amplify Hosting, Amazon Cognito for email sign-up/sign-in, an API Gateway HTTP API with a Lambda backend, and DynamoDB for tickets and sequential ticket IDs.

Default Region: `ap-southeast-1` (Singapore). Default stack: `ticket-demo`.

## Architecture

```mermaid
flowchart LR
  Browser[Vietnamese Web App] -->|Cognito JSON API| Cognito[Amazon Cognito]
  Browser -->|Bearer ID token| API[API Gateway HTTP API]
  API -->|JWT authorizer| Lambda[AWS Lambda<br/>nodejs26.x arm64]
  Lambda --> Tickets[(DynamoDB Tickets)]
  Lambda --> Counters[(DynamoDB Counters)]
  Browser -->|static files| Amplify[Amplify Hosting]
  Seed[Local seed script] --> Tickets
  Seed --> Counters
  CFN[CloudFormation] --> API
  CFN --> Cognito
  CFN --> Amplify
  CFN --> Tickets
  CFN --> Counters
```

All backend and hosting resources are defined in `infra/template.yaml`. Lambda uses the AWS SDK v3 included in its managed runtime; the deployment zip contains `backend/src` plus the canonical `quick/lib/openapi.mjs` and `quick/lib/openapi-rules.mjs` files used to generate the OpenAPI document.

## Prerequisites

- AWS CLI v2, configured with credentials allowed to create the demo resources
- Node.js 26 and npm
- `jq`
- `cfn-lint` (for example `uvx cfn-lint`)
- `zip` and `unzip`
- `curl`
- `shellcheck` (optional)
- An AWS profile with permission to create IAM roles, Lambda, API Gateway, DynamoDB, Cognito, Amplify, CloudWatch Logs and S3 resources

The AWS identity is never stored in source files. Use `AWS_PROFILE` or another supported AWS credentials mechanism. API Gateway allows browser CORS requests from any origin (`*`) for this demo; ticket routes still require a valid Cognito JWT.

## Run order

From the repository root:

```bash
# 1. Deploy backend and hosting resources and generate frontend/public/config.js
./scripts/deploy-infra.sh

# 2. Verify the deployed API and Cognito authorizer
./scripts/smoke-test.sh

# 3. Add 30 realistic Vietnamese tickets (repeat as needed)
./scripts/seed-tickets.sh

# 4. Publish frontend/public to Amplify Hosting
./scripts/deploy-frontend.sh
```

Each script accepts `--stack-name NAME` and `--region REGION`. The defaults are `ticket-demo` and `ap-southeast-1`. `AWS_PROFILE=my-profile` is respected by the AWS CLI.

Useful seed options:

```bash
./scripts/seed-tickets.sh --dry-run          # Generate 30 tickets without AWS calls
./scripts/seed-tickets.sh --count 100        # Insert 100 tickets
./scripts/seed-tickets.sh --count 30 --dry-run
```

`deploy-infra.sh` creates a private, encrypted artifact bucket, packages the Lambda code, deploys the CloudFormation stack, and writes `frontend/public/config.js` from stack outputs. `deploy-frontend.sh` zips only the contents of `frontend/public`, including that generated configuration.

## Local development

1. Run `./scripts/deploy-infra.sh` once so `frontend/public/config.js` exists.
2. Serve the static files locally:

   ```bash
   python3 -m http.server 5500 -d frontend/public
   ```

3. Open `http://localhost:5500`. Register with a real email address that can receive the Cognito verification code.

The local frontend calls the deployed API and Cognito user pool. A backend change must be deployed with `./scripts/deploy-infra.sh` before it appears in the local browser.

## Tests and checks

```bash
(cd backend && npm ci && npm test)
(cd scripts/seed && npm ci && npm test)
(cd frontend && npm ci && npm test)
uvx cfn-lint infra/template.yaml
shellcheck scripts/*.sh scripts/lib/*.sh
```

Backend and seed tests include property-based tests. Frontend tests cover pure formatting/filtering/i18n modules and reject unsafe HTML-rendering APIs in `frontend/public/js`.

## Demo walkthrough

1. Open the local URL or the `AmplifyUrl` printed by `deploy-frontend.sh`.
2. Register, enter the email verification code, sign in, and sign out.
3. Review the seeded tickets and use the category, status, priority, overdue and text filters. Search does not call the API again.
4. Create a ticket; it appears at the top of the list. Open it, choose **Nhận xử lý**, add a note, and choose **Hoàn thành**.
5. Reopen a completed ticket by changing its status and saving. `resolvedAt` is removed when the ticket leaves `done`.
6. To verify safe text rendering, create a ticket titled `<img src=x onerror=alert(1)>`; it must appear as literal text.

Ticket IDs are sequential (`TK-000001`, `TK-000002`, ...). The API computes `isOverdue` on reads; `out-of-sla` is not stored as a status. Category, priority and status values remain English enums in DynamoDB and appear only as Vietnamese labels in the UI.

## Main API routes

All routes require a Cognito ID token in `Authorization: Bearer <token>`.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/tickets` | List all tickets, newest first; optional `status` and `limit` query parameters |
| `POST` | `/tickets` | Create a manual ticket |
| `GET` | `/tickets/{id}` | Read one ticket |
| `PATCH` | `/tickets/{id}` | Update `status`, `resolver`, `resolverNote`, `category` and/or `aiSuggestion` |

`status` is `open`, `in-progress` or `done`; `limit` is an integer from 1 to 100. Ticket responses include `aiSuggestion` (0–4000 characters, empty when not set).

## AWS Quick integration

The optional `quick/` folder connects the Ticket API to AWS Quick so a flow can propose a category and resolution and a person can approve or deny each write. See [quick/README.md](quick/README.md) for the connector, flow, routine, Rules Space and agent runbooks. For the website-based configuration values and connector form, follow the [AWS Quick setup instructions](quick/docs/01-connector.md).

## Teardown

```bash
./scripts/destroy.sh
```

Type the exact stack name when prompted. The script deletes the CloudFormation stack, waits for completion, then empties and deletes the artifact bucket. A confirmation mismatch exits without deleting anything.

## Repository layout

```text
README.md                  # This file; the only root-level file
infra/template.yaml        # CloudFormation stack
backend/src/               # Lambda router, domain and repositories
backend/test/               # Backend unit and property tests
frontend/public/            # HTML, CSS, browser ES modules and generated config.js
frontend/test/              # Frontend unit and property tests
scripts/                    # Deploy, smoke, seed, frontend and teardown scripts
scripts/seed/               # Vietnamese seed generator and batch writer
```
