# OneX Agent — Amazon Bedrock AgentCore demos

A step-by-step demo series that builds **OneX Agent**, an AI agent that works with the legacy **Ticket App** in this repository, and adds one Amazon Bedrock AgentCore feature per module.

**Story.** An agriculture and food manufacturing company handles internal requests in a legacy Ticket App (also connected to AWS Quick, see [`../quick`](../quick/README.md)). **Viet Tran, a Junior Cloud Engineer**, would rather ask in Vietnamese than click through the website. He chats with OneX Agent in the **OneX UI**. Module by module, the agent moves from a laptop script to a managed, signed-in, policy-guarded agent that reads and writes the real tickets.

Code and docs are in English; OneX Agent answers in Vietnamese. Default Region: `ap-southeast-1`.

**[PLAN.md](PLAN.md) is the single source of truth** for the roadmap, naming, credentials, legacy-app changes and each module's definition of done.

## Modules

| Module | AgentCore feature | What Viet Tran sees | Status |
|---|---|---|---|
| [00-onex-ui](00-onex-ui/README.md) | — | Chat and config UI; local dev server, Amplify Hosting with sign-in from module 06 | Ready |
| [01-first-agent](01-first-agent/README.md) | — (local Strands agent) | Answers about 8 hardcoded tickets in the terminal | Ready |
| [02-runtime](02-runtime/README.md) | Runtime, Observability | Same agent in a managed microVM, used from the OneX UI | Ready to deploy |
| [03-kb](03-kb/README.md) | Knowledge Base | Rules come from Vietnamese documents, with citations | Ready to deploy |
| [04-gateway](04-gateway/README.md) | Gateway, outbound OAuth (Identity) | Reads, creates and updates real tickets; the legacy app shows "OneX Agent" | Ready to deploy |
| [05-memory](05-memory/README.md) | Memory (short-term and long-term) | Remembers what he works on across sessions; the conversation survives a new microVM | Ready to deploy |
| [06-identity](06-identity/README.md) | Identity (inbound JWT, per-user 3-legged OAuth) | Signs in with his Ticket App account, connects OneX once; tickets show his email as creator/updater; UI on Amplify | Ready to deploy |
| [07-policy](07-policy/README.md) | Policy (Cedar on the Gateway) | Hard rules the model cannot bypass: no ticket closed without a note, a read-only colleague; OneX explains each denial | Ready to deploy |
| [08-browser](08-browser/README.md) | Browser (custom browser, recording, Live View) | OneX creates a ticket and writes a note on the legacy website, signed in as him, while he watches live; screenshots in the chat, the API confirms the result, replay afterwards | Ready to deploy |
| 09-cleanup | — | Remove everything | Not refactored yet |

Folder 09 is not written yet. Don't run it until its PLAN.md section is implemented.

## End-state architecture

```mermaid
flowchart LR
  Viet[Viet Tran] --> UI[OneX UI]
  UI -->|Cognito sign-in| Cognito[Ticket App user pool]
  UI -->|JWT| RT[AgentCore Runtime<br/>OneX Agent]
  RT --> KB[Knowledge Base]
  RT --> Mem[Memory]
  RT --> GW[Gateway + Policy]
  GW -->|user's own token<br/>AgentCore Identity| API[Legacy Ticket API]
  RT --> BR[Browser] --> Web[Legacy Ticket web app]
  Web --> API
  RT --> OBS[Observability]
```

Credentials for every hop are described in [PLAN.md §5](PLAN.md#5-credentials-per-hop-end-state-module-06). In short: the user signs in to the legacy Cognito user pool once, connects OneX to the Ticket App once (like the AWS Quick connector), and from then on the legacy app records his own email as creator or updater, with `source = agent`.

## Shared files

| File | Purpose |
|---|---|
| [`shared/models.json`](shared/models.json) | Fixed, hand-edited list of supported models: Amazon Ergo 1.0 (default), Claude Haiku 5.5, Sonnet 5.5 and Opus 5.5, with IAM model patterns and token prices (USD per 1M). The only place model IDs and prices are defined |
| [`shared/onex_usage.py`](shared/onex_usage.py) | Loads the catalog and computes the per-prompt usage report (token in/out, latency, price; price `N/A` for a model not in the list) |

Every answer, in the CLI and in the OneX UI, ends with **Token IN · Token OUT · Latency · Cost** for that prompt. Cache read/write in Token IN is Amazon Bedrock prompt caching of the prompt, not of answers.

## Configuration split

| OneX UI (browser) | AgentCore Runtime (SSM `/onex-agent/*`) |
|---|---|
| Region, Runtime ARN, Tên hiển thị (module 05 only, not verified), Cognito domain and onex-ui client ID (module 06, not secrets) | Model ID, and in later modules KB ID, Gateway URL, Memory ID, Cognito pool and client to verify tokens, allowed connect return URLs, Browser ID, Ticket App website URL, recordings bucket |

Change agent behaviour in SSM, not in the UI. Values are read when a session's microVM starts.

## Prerequisites

- AWS account with access to the default model on Amazon Bedrock in `ap-southeast-1`: `global.amazon.ergo-1.0` (Amazon Ergo 1.0, Global inference profile). Model IDs and prices are listed once in [`shared/models.json`](shared/models.json)
- AWS CLI v2 with credentials (`AWS_PROFILE` or similar)
- Python 3.10+ (containers use 3.13)
- Docker Desktop with `buildx` for `linux/arm64` images (module 02+)
- Node.js 20+ (only to run the UI tests)

## Quick start

```bash
# 1. Local agent in the terminal
cd bedrock-agentcore/01-first-agent
python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements-dev.txt
AWS_REGION=ap-southeast-1 python agent.py

# 2. Deploy the same agent to AgentCore Runtime (creates AWS resources):
#    follow the step-by-step demo script in 02-runtime/README.md (Step 2, act 1)

# 3. Chat from the OneX UI
cd ../00-onex-ui && python dev_server.py
# open http://localhost:8000/#config and paste the Runtime ARN from SSM /onex-agent/runtime_arn
```

## Tests

```bash
(cd shared && python -m pytest -q tests)
(cd 01-first-agent && python -m pytest -q tests)
(cd 02-runtime && python -m pytest -q tests)
(cd 03-kb && python -m pytest -q tests)
(cd 07-policy && python -m pytest -q tests)   # needs cedarpy (requirements-dev.txt)
(cd 00-onex-ui && python -m pytest -q tests && npm test)
```

## Cost and cleanup

Module 02 creates an ECR repository, an IAM role, two SSM parameters and an AgentCore Runtime in `ap-southeast-1`. You pay for active Runtime sessions, Bedrock tokens and image storage. Module 03 adds an S3 bucket, a Bedrock Managed Knowledge Base (index storage and Retrieve calls are billed) and a KB service role. Module 04 adds a Cognito app client in the `ticket-demo` stack, an AgentCore Identity credential provider (one Secrets Manager secret), a Gateway service role and an AgentCore Gateway (billed per operation). Module 07 adds an AgentCore Policy engine with four Cedar policies (billed per authorization request, one per Gateway tool call). Teardown commands are at the end of each module README ([02](02-runtime/README.md#teardown-resources-from-this-module), [03](03-kb/README.md#teardown-resources-from-this-module), [04](04-gateway/README.md#teardown-resources-from-this-module), [07](07-policy/README.md#teardown-resources-from-this-module)); module 09 will remove everything.

This demo series never modifies the legacy Ticket App before module 04. Module 04's changes are additive, and every change keeps the existing web app and AWS Quick integration working (see [PLAN.md §6](PLAN.md#6-legacy-ticket-app-changes-modules-04-06-08)).
