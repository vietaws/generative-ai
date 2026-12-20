# Module 08 — Browser

Up to module 07, OneX Agent reaches the Ticket App only through its API: Gateway tools that call the Ticket API. Many legacy applications have screens with no API at all, and some teams want to see the agent do exactly what a person does on the website. In this module **Amazon Bedrock AgentCore Browser** lets OneX operate the legacy Ticket App website. OneX fills in the forms and submits them, signed in as Viet Tran, in a managed Chrome session that people can watch live in the console and replay afterwards. The Ticket App website stands in for such a screen without an API.

| | Module 07 | Module 08 |
|---|---|---|
| How OneX changes the Ticket App | Gateway tools → Ticket API | The same, plus two **fixed web scripts** in AgentCore Browser: `create_ticket_via_web`, `add_note_via_web` |
| Who the website shows as the user | — | Viet Tran: OneX loads his verified ID token into the website's own session storage. No password, no refresh token |
| What the model controls | Tool and inputs | Tool and inputs. It never browses: there is no "open URL" or "click" tool, and the scripts are the only things the browser does |
| Where the browser may go | — | Only the Ticket App website and its Ticket API: request filter in the agent + managed Chrome policy `URLBlocklist: *` on the custom browser |
| Proof of what happened | Ticket App fields `createdBy`, `source`, `channel` | The same fields, read back through the Gateway after the website says "done"; screenshots in the chat; **Live View** while it runs; **session replay** afterwards |
| Read-only user `aws@cloud.vn` | Policy hides the Gateway write tools | No web writes either: a web write is offered only when the Gateway offers the matching write tool to this user |

```mermaid
sequenceDiagram
  autonumber
  actor V as Viet Tran (OneX UI)
  participant RT as AgentCore Runtime (OneX Agent)
  participant BR as AgentCore Browser<br/>onex_ticket_app_browser (recording)
  participant WEB as Ticket App website (Amplify)
  participant API as Ticket API
  participant GW as Gateway onex-agent-gateway-user
  V->>RT: "Tạo ticket qua giao diện web: máy in nhãn Cần Thơ kẹt giấy"
  RT-->>V: preview "… Cách thực hiện: … (AgentCore Browser). Xác nhận tạo ticket này?"
  V->>RT: "Có"
  RT->>BR: StartBrowserSession (Runtime role), Playwright over CDP
  BR->>WEB: open website, load Viet's ID token into sessionStorage, reload
  BR->>WEB: Tạo ticket → Tiêu đề, Mô tả, Danh mục, Mức ưu tiên → Tạo ticket
  WEB->>API: POST /tickets, Bearer ID token (onex-ui)
  API-->>WEB: 201 TK-… createdBy hello@viet.vn, source agent, channel onex
  RT->>BR: screenshots, StopBrowserSession (recording → S3)
  RT->>GW: TicketApi___getTicket(TK-…) as Viet (Policy checks it)
  GW-->>RT: the stored ticket → compared with what was typed
  RT-->>V: answer + "browser": session ID, verified, screenshot links
```

## How it works

| Piece | What it does |
|---|---|
| Custom browser `onex_ticket_app_browser` | Created once, with **session recording** to `s3://onex-agent-browser-<account>/recordings/` and a **managed Chrome policy** ([`browser-policy/ticket-app-only.json`](browser-policy/ticket-app-only.json)): every URL blocked except the website and its API, no password manager, no autofill, no downloads. The system browser `aws.browser.v1` has no recording, so the agent refuses it |
| `browser.py` `TicketAppPage` | The fixed Playwright scripts. Elements are found by role and Vietnamese label (`Tạo ticket`, `Tiêu đề`, `Mô tả`, `Danh mục`, `Mức ưu tiên`, `Tìm theo mã, tiêu đề, mô tả`, `Ghi chú xử lý`, `Lưu`), as in `frontend/public/index.html` and `js/i18n.js`. The legacy website is not changed |
| Sign-in | The website stores tokens in `sessionStorage["ticket-demo.tokens"]` and calls the API with the ID token. The tool loads `{"idToken": …}` there (the ID token the agent verified in module 06), reloads, and checks that the website shows the same email |
| Request filter | `page.context.route("**/*")` lets through only the website's origin and the Ticket API origin the website names in its own `config.js` (`https://<id>.execute-api.<region>.amazonaws.com`). Everything else is aborted and logged |
| `BrowserGuard` | The module 04 confirmation rule for the web writes (preview → "Xác nhận …?" → yes), and one web write per answer |
| Read-back | After the website reports success, the agent calls `TicketApi___getTicket` on the same Gateway session and compares title, category, priority, `createdBy`, `source`, `channel` (create) or `resolverNote`, `updatedBy`, `updatedChannel` (note). The answer says whether the Ticket App API confirmed it |
| Screenshots | Form before submit and result, PNG under `screenshots/<user sub>/<session>/` in the same bucket, returned as presigned links (15 minutes) in `browser.sessions[].screenshots`. The model never sees the links |
| OneX UI | Feature `browser`: a **🌐 AgentCore Browser** notice under the answer (what was done, "Ticket App API đã xác nhận", session ID on hover, 📷 links) and a **Browser** item in the usage bar (session seconds) |

### Design decisions

| Decision | Choice | Why |
|---|---|---|
| Scripted tools, not free browsing | Two Playwright scripts; the model gives only the form values | A model that can click anything on any site is a prompt-injection and data-loss risk. A fixed script does the same steps every time and fails loudly (`TICKET_APP_FORM_CHANGED`) if the website changes |
| Which credential the browser uses | Viet's verified Cognito **ID token** of `onex-ui`, loaded by the tool code | The website calls the API with an ID token; it is already verified (module 06) and expires within 60 minutes. Storing a password, or sending the refresh token, would outlive the demo |
| Legacy change L7 | Add `onex-ui` to the API authorizer audience and map it to channel `onex` | API Gateway rejects a token whose `aud` is not in the audience list. With L7 the website's calls are recorded as `hello@viet.vn` · **Tạo bởi AI Agent** · **OneX Agent**, the same as the module 06 Gateway writes |
| Policy for web actions | Offer a web write only if the Gateway lists the same write tool for this user | AgentCore Policy covers Gateway tool calls only ([module 07](../07-policy/README.md#the-rules)). Reusing its tool listing keeps `aws@cloud.vn` read-only on the website too. The Ticket API itself still accepts writes from any signed-in user, as it does for the website |
| Verify through the API | `TicketApi___getTicket` after every web write | The website is the thing being automated; the API is the source of truth. A mismatch is reported, not hidden |
| Recording | On, to an encrypted private bucket, readable only by one admin principal, deleted after 7 days | Replays show network requests, including the `Authorization` header with Viet's ID token ([what a recording contains](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/browser-session-recording.html)) |
| One bucket, three prefixes | `recordings/` (Browser role writes, admin reads), `screenshots/` (Runtime role writes and signs links, 1 day), `browser-policy/` (Chrome policy file) | One resource to secure and delete; IAM and the bucket policy separate the prefixes |
| Live View | From the console, with `browser_slow_mo_ms = 1500` for the demo | A script finishes in about 3 s at full speed. The pause between steps gives the audience about 20–30 s to follow. The Runtime role has no live-view permission |
| Browser session | New session per tool call, 300 s timeout, 1280×800, stopped right after the script | No state survives between calls; nothing to clean up if a call fails |
| Agent changes | New image; new SSM parameters `browser_id`, `ticket_app_url`, `recordings_bucket`, `browser_slow_mo_ms`; new inline policy `OneXAgentBrowserAccess` | `gateway.py`, `memory.py`, `knowledge_base.py` are copies of modules 07, 05 and 03; `identity.py` differs from 06 only by `id_token` (tests check this) |

What the Browser tools cannot do, on purpose:

| Not possible | Why |
|---|---|
| Visit any other page or site | No tool takes a URL; the request filter and the Chrome policy block other origins |
| Change status or priority on the website | Only the two scripts exist. Status changes go through `TicketApi___updateTicket` and AgentCore Policy |
| Run without the Gateway | No read-back, so no web write (`BROWSER_NO_TICKET_API`) |
| Keep a session open between prompts | Each call starts and stops its own session |

## Files

```text
08-browser/
├── browser.py      # TicketAppPage scripts, request filter, sign-in, BrowserGuard, read-back, screenshots, ping info
├── agent.py        # module 07 agent + the two web tools, "browser" in the response, feature "browser"
├── config.py       # module 07 config + browser_id, ticket_app_url, recordings_bucket, browser_slow_mo_ms
├── identity.py     # module 06 + the verified ID token on User (never logged)
├── gateway.py, memory.py, knowledge_base.py   # identical copies of 07-policy, 05-memory, 03-kb
├── browser-policy/ticket-app-only.json        # managed Chrome policy (${TICKET_APP_URL}, ${TICKET_API_URL})
├── iam/runtime-browser-policy.json            # Runtime role: this browser's sessions + screenshots/ only
├── iam/browser-trust-policy.json              # OneXAgentBrowserRole trust (bedrock-agentcore, this account)
├── iam/browser-execution-policy.json          # Browser role: write recordings/, read browser-policy/, logs
├── s3/bucket-policy.json, s3/lifecycle.json   # TLS only, recordings for one admin, 7-day / 1-day expiry
├── Dockerfile, Dockerfile.dockerignore, requirements*.txt   # + Playwright (driver only, no browser in the image)
└── tests/test_browser.py, tests/fake_ticket_app.py, tests/fake_memory.py

00-onex-ui/            # same UI for every module; module 08 adds:
├── public/js/browser.js                       # the "🌐 AgentCore Browser" notice (feature "browser"), S3-only links
└── public/js/usage.js                         # "Browser" item in the usage bar

backend/src/router.mjs, index.mjs, infra/template.yaml   # legacy change L7
backend/test/onex-browser.test.mjs
```

### Legacy Ticket App change L7

Additive, like L1–L6. The website and AWS Quick keep working unchanged.

| File | Change |
|---|---|
| `infra/template.yaml` | `OneXUiClient` added to `JwtAuthorizer.Audience`; Lambda env `ONEX_UI_CLIENT_ID` |
| `backend/src/router.mjs` | `channelFor`: `aud` (ID token) or `client_id` (access token) = onex-ui → channel `onex`, so `source = agent` on create |
| `backend/src/index.mjs` | `clients.onexUi` from `ONEX_UI_CLIENT_ID` |

Consequences, checked by `backend/test/onex-browser.test.mjs`: an onex-ui ID token creates and updates tickets as the email in the token; the body cannot set the creator, source or channel; an onex-ui access token (no email) can read but not create, and gets no email lookup (L4 stays limited to the user connector); onex-ui tokens cannot use the Quick setup routes. Web and Quick tokens keep `web`/`quick` and `manual`. The new possibility is that a signed-in OneX UI user can call the Ticket API directly with their own token, which they can already do with the website's token.

## Cost

> **Creates AWS resources** in `ap-southeast-1`: a custom browser `onex_ticket_app_browser`, an S3 bucket `onex-agent-browser-<account>`, an IAM role `OneXAgentBrowserRole`, an inline policy on `OneXAgentRuntimeRole`, four SSM parameters. It changes the `ticket-demo` stack (L7), the Runtime image and the Amplify deployment of the OneX UI.

| Item | Price (`ap-southeast-1`, AWS Price List API, 2026-12-18) | This demo |
|---|---|---|
| AgentCore Browser | $0.0895 per vCPU-hour, $0.00945 per GB-hour, for the session's actual use | A few sessions of 5–40 s each. The usage bar shows **Browser 23.4s** per answer; the bill depends on the vCPU and memory the session used, which the agent cannot measure |
| S3 | Standard storage and requests | Recordings (a few MB per session, 7 days), screenshots (≈ 100 KB each, 1 day) |
| Gateway + Policy | As in modules 06–07 | One extra `getTicket` call per web write (one Policy authorization request) |
| Model tokens | As before | **Cost** in the UI is model tokens only |

Check the [AgentCore pricing page](https://aws.amazon.com/bedrock/agentcore/pricing/) before quoting prices.

## Step 1 — Run the tests

No AWS calls. Part 2 drives the **real legacy website** (`frontend/public`, served on localhost with a fake API) in a local Chrome. It uses Google Chrome if installed, otherwise `python -m playwright install chromium` once; without either, those tests are skipped.

```bash
cd bedrock-agentcore/08-browser
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q tests

(cd ../00-onex-ui && npm test && python -m pytest -q tests)      # UI: browser notice, links, usage item
(cd ../../backend && npm test)                                    # legacy: L7 in onex-browser.test.mjs
```

| Part | What it shows |
|---|---|
| 1. Inputs and configuration | Ticket API rules before any session; only the website's own API origin is allowed; settings validated (no system browser, https only); web tools offered only with a configured browser, the user's ID token, `getTicket` for the read-back and the matching Gateway write tool |
| 2. The real website | Create and note through the legacy UI by label; the Ticket API receives the calls; another user's session is refused (`BROWSER_SIGN_IN_FAILED`); an unknown ticket saves nothing; requests to other sites are blocked; only the ID token is in `sessionStorage`; a read-back mismatch is reported |
| 3. The real agent loop | No web write without the preview and a yes; one web write per answer; the read-back counts as a Gateway call; the model never sees screenshot links or tokens; `aws@cloud.vn` gets no web tools; no Gateway, no web write |
| 4. Contract and packaging | Ping (`08-browser`, feature `browser`, browser status), prompt, copies of earlier modules, image contents, IAM, bucket and Chrome policies |

## Step 2 — Prepare (before the demo)

Module 07 must be deployed and working: Runtime with the JWT authorizer, Gateway `onex-agent-gateway-user` with the policy engine in `ENFORCE`, `hello@viet.vn` connected to the Ticket App, the OneX UI on Amplify. The presenter runs every step, with the AWS CLI blocks below or in the console:

| Step | Console path |
|---|---|
| 2.1 Starting point | **CLI only** (shell variables used by later steps) |
| 2.2 Ticket App stack (L7) | **CloudFormation → ticket-demo**: review the change set the CLI block creates, then **Execute change set** |
| 2.3 Bucket | **S3 → Create bucket** `onex-agent-browser-<account>` (Block all public access, SSE-S3, no versioning), then **Permissions → Bucket policy** and **Management → Lifecycle rules** (paste the filled files) |
| 2.4 Chrome policy | **S3 → bucket → Upload** the filled `ticket-app-only.json` to `browser-policy/` |
| 2.5 Browser role | **IAM → Roles → Create role → Custom trust policy** (filled `browser-trust-policy.json`), name `OneXAgentBrowserRole`, inline policy `OneXAgentBrowserRecording` |
| 2.6 Custom browser | **Amazon Bedrock AgentCore → Browser → Create browser**: name `onex_ticket_app_browser`, network public, recording on (bucket, prefix `recordings`), role `OneXAgentBrowserRole`, enterprise policy `MANAGED` from `browser-policy/ticket-app-only.json` (if the console does not offer it, use the CLI block) |
| 2.7 Runtime role | **IAM → Roles → OneXAgentRuntimeRole → Add permissions → Create inline policy → JSON**: `OneXAgentBrowserAccess` |
| 2.8 SSM | **Systems Manager → Parameter Store → Create parameter** (String), four times |
| 2.9 Image | **CLI only** (Docker) |
| 2.10 UI deploy | **Amplify → onex-ui → main → Deploy updates → drag and drop** the zip built in the CLI block |

Console menu labels change over time; if a label differs, the CLI block next to the step shows which fields to set.

Your own identity needs, besides the module 07 permissions: `bedrock-agentcore:CreateBrowser`, `GetBrowser`, `ListBrowsers`, `DeleteBrowser`, `ListBrowserSessions`, `GetBrowserSession`, `ConnectBrowserLiveViewStream` (console Live View), `s3:CreateBucket` and the bucket configuration actions, `s3:GetObject` on `browser-policy/*` and `recordings/*`, `iam:CreateRole`, `iam:PutRolePolicy`, `iam:PassRole` on `OneXAgentBrowserRole`, and the CloudFormation permissions used in module 04.

Run every command from `bedrock-agentcore/08-browser` in **one terminal**; later steps reuse the shell variables.

**2.1 Starting point.**

```bash
cd bedrock-agentcore/08-browser
export REGION=ap-southeast-1 AWS_REGION=ap-southeast-1
[ -n "${ZSH_VERSION:-}" ] && setopt interactive_comments
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
STACK_OUT() { aws cloudformation describe-stacks --stack-name ticket-demo \
     --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }

RUNTIME_ARN=$(aws ssm get-parameter --name /onex-agent/runtime_arn --query Parameter.Value --output text)
RUNTIME_ID=${RUNTIME_ARN##*/}
ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentRuntimeRole
DISCOVERY_URL=$(STACK_OUT CognitoDiscoveryUrl)
COGNITO_DOMAIN=$(STACK_OUT CognitoDomainUrl)
UI_CLIENT_ID=$(STACK_OUT OneXUiClientId); ONEX_UI_CLIENT_ID=$UI_CLIENT_ID
TICKET_APP_URL=$(STACK_OUT AmplifyUrl)          # https://main.<id>.amplifyapp.com (the legacy website)
TICKET_API_URL=$(STACK_OUT ApiUrl)              # https://<id>.execute-api.ap-southeast-1.amazonaws.com
RECORDINGS_BUCKET=onex-agent-browser-${ACCOUNT_ID}
BROWSER_ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentBrowserRole
# The one principal allowed to read recordings (they contain bearer tokens): you.
ADMIN_PRINCIPAL_ARN=$(aws sts get-caller-identity --query Arn --output text \
  | sed -E 's#^arn:aws:sts::([0-9]+):assumed-role/([^/]+)/.*#arn:aws:iam::\1:role/\2#')
APP_ID=$(aws amplify list-apps --query "apps[?name=='onex-ui'].appId | [0]" --output text)
IMAGE_07=$(aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --query 'agentRuntimeArtifact.containerConfiguration.containerUri' --output text)   # for the rollback

fill() {   # replaces the values that are set and fails if a placeholder is left (bash and zsh)
  local out name value
  out=$(<"$1") || return
  for name in ACCOUNT_ID REGION RECORDINGS_BUCKET ADMIN_PRINCIPAL_ARN BROWSER_ID TICKET_APP_URL TICKET_API_URL \
              COGNITO_DOMAIN RUNTIME_ARN ONEX_UI_CLIENT_ID; do
    value=$(eval "printf '%s' \"\${$name:-}\"")
    [ -n "$value" ] && out=${out//"\${$name}"/$value}
  done
  if grep -q '\${' <<<"$out"; then
    echo "fill: $1 still has $(grep -o '\${[A-Z_]*}' <<<"$out" | sort -u | tr '\n' ' ')- set it first" >&2
    return 1
  fi
  printf '%s\n' "$out"
}
echo "$RUNTIME_ID $TICKET_APP_URL $TICKET_API_URL $ADMIN_PRINCIPAL_ARN"
echo "$IMAGE_07"                                  # …/onex-agent:07-…
```

**2.2 Ticket App stack: L7.** Create the change set, review it, then execute it. Expected changes: `JwtAuthorizer` (audience + onex-ui), `TicketsFunction` (code and the `ONEX_UI_CLIENT_ID` variable). Nothing is removed or replaced.

```bash
(cd ../.. && ./scripts/deploy-infra.sh --preview)          # creates the change set, changes nothing
CHANGE_SET=$(aws cloudformation list-change-sets --stack-name ticket-demo \
  --query "Summaries[?Status=='CREATE_COMPLETE'] | sort_by(@, &CreationTime)[-1].ChangeSetName" --output text)
aws cloudformation describe-change-set --stack-name ticket-demo --change-set-name "$CHANGE_SET" \
  --query 'Changes[].ResourceChange.[Action, LogicalResourceId, Replacement]' --output table
```

Only when the table shows `Modify` for `JwtAuthorizer` and `TicketsFunction` (and no `Remove`, no `Replacement: True`), execute it:

```bash
aws cloudformation execute-change-set --stack-name ticket-demo --change-set-name "$CHANGE_SET"
aws cloudformation wait stack-update-complete --stack-name ticket-demo
aws apigatewayv2 get-authorizers --api-id "$(basename "$TICKET_API_URL" | cut -d. -f1)" \
  --query "Items[?Name=='CognitoJwt'].JwtConfiguration.Audience" --output json   # five client IDs, incl. $UI_CLIENT_ID
```

Then rerun the website check (sign in at `$TICKET_APP_URL`, open a ticket, create one) and the AWS Quick checks in `quick/docs/04-space-and-agent.md` section 4.

**2.3 The bucket.** Private, encrypted with SSE-S3, not versioned (deleted recordings should be gone), TLS only, recordings readable only by `$ADMIN_PRINCIPAL_ARN`, expiry 7 days for recordings and 1 day for screenshots.

```bash
aws s3api create-bucket --bucket "$RECORDINGS_BUCKET" --create-bucket-configuration LocationConstraint=$REGION
aws s3api put-public-access-block --bucket "$RECORDINGS_BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-ownership-controls --bucket "$RECORDINGS_BUCKET" \
  --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
aws s3api put-bucket-encryption --bucket "$RECORDINGS_BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true}]}'
aws s3api put-bucket-policy --bucket "$RECORDINGS_BUCKET" --policy "$(fill s3/bucket-policy.json | jq -c .)"
aws s3api put-bucket-lifecycle-configuration --bucket "$RECORDINGS_BUCKET" \
  --lifecycle-configuration "file://s3/lifecycle.json"
```

SSE-S3 keeps the presigned screenshot links simple. For production, use SSE-KMS with a customer managed key and give `kms:Decrypt` only to the admins (recordings) and the Runtime role (screenshots).

**2.4 The Chrome policy.** The browser reads it once, at creation.

```bash
fill browser-policy/ticket-app-only.json > /tmp/ticket-app-only.json && cat /tmp/ticket-app-only.json
aws s3 cp /tmp/ticket-app-only.json "s3://$RECORDINGS_BUCKET/browser-policy/ticket-app-only.json"
```

**2.5 The Browser's execution role.** AgentCore Browser assumes it to write the recordings and the logs ([permissions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/browser-resource-session-management.html#browser-permissions)). The documentation grants the logs actions on `*`; this module limits them to the account and Region because the log group name is not documented.

```bash
aws iam create-role --role-name OneXAgentBrowserRole \
  --description "AgentCore Browser onex_ticket_app_browser: write session recordings" \
  --assume-role-policy-document "$(fill iam/browser-trust-policy.json | jq -c .)" --query Role.Arn --output text
aws iam put-role-policy --role-name OneXAgentBrowserRole --policy-name OneXAgentBrowserRecording \
  --policy-document "$(fill iam/browser-execution-policy.json | jq -c .)"
sleep 10                                                                          # IAM propagation
```

**2.6 The custom browser.** Recording on, managed Chrome policy, public network (the website and the API are public endpoints).

```bash
BROWSER_ID=$(aws bedrock-agentcore-control create-browser --name onex_ticket_app_browser \
  --description "OneX Agent - Ticket App website only, recorded" \
  --network-configuration networkMode=PUBLIC --execution-role-arn "$BROWSER_ROLE_ARN" \
  --recording "$(jq -nc --arg b "$RECORDINGS_BUCKET" '{enabled: true, s3Location: {bucket: $b, prefix: "recordings"}}')" \
  --enterprise-policies "$(jq -nc --arg b "$RECORDINGS_BUCKET" \
      '[{type: "MANAGED", location: {s3: {bucket: $b, prefix: "browser-policy/ticket-app-only.json"}}}]')" \
  --query browserId --output text)
aws bedrock-agentcore-control get-browser --browser-id "$BROWSER_ID" \
  --query '[status, recording.enabled, failureReason]'                            # repeat until READY, true
```

**2.7 Let the Runtime use this browser.** Sessions of this browser only, and the `screenshots/` prefix only. No live view, no stream control, no access to recordings.

```bash
aws iam put-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentBrowserAccess \
  --policy-document "$(fill iam/runtime-browser-policy.json | jq -c .)"
```

**2.8 SSM.** Read when a Runtime container starts; act 2 updates the Runtime after these exist.

```bash
put() { aws ssm put-parameter --name "/onex-agent/$1" --type String --value "$2" --overwrite --query Version; }
put browser_id "$BROWSER_ID"
put ticket_app_url "$TICKET_APP_URL"
put recordings_bucket "$RECORDINGS_BUCKET"
put browser_slow_mo_ms 1500                  # demo pace for Live View; 0 = full speed
```

**2.9 Build and push the module 08 image.**

```bash
REGISTRY=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
IMAGE_URI=$REGISTRY/onex-agent:08-$(date -u +%Y%m%d%H%M%S)
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/arm64 --provenance=false -f Dockerfile -t "$IMAGE_URI" --push ..
```

**2.10 Deploy the OneX UI with the browser notice.** Same steps as module 07 (2.7). The module 07 agent does not list the `browser` feature, so the new UI behaves as before until act 2.

```bash
BUNDLE=$(mktemp -d); ZIP=$(mktemp -d)/onex-ui.zip
cp -R ../00-onex-ui/public/. "$BUNDLE"/
fill ../00-onex-ui/amplify/onex-config.template.json > "$BUNDLE/onex-config.json"
(cd "$BUNDLE" && zip -qr "$ZIP" . -x '*.DS_Store')
DEPLOY=$(aws amplify create-deployment --app-id "$APP_ID" --branch-name main --output json)
curl -fsS -X PUT -H 'Content-Type: application/zip' --upload-file "$ZIP" "$(jq -r .zipUploadUrl <<<"$DEPLOY")"
aws amplify start-deployment --app-id "$APP_ID" --branch-name main --job-id "$(jq -r .jobId <<<"$DEPLOY")" >/dev/null
aws amplify get-job --app-id "$APP_ID" --branch-name main --job-id "$(jq -r .jobId <<<"$DEPLOY")" \
  --query job.summary.status          # repeat until SUCCEED
```

## Step 3 — Demo script

**Story.** The operations team asks Viet Tran to log a jammed label printer at the Cần Thơ packing line. The team lead wants to know whether OneX can work in screens that have no API, the way a new colleague would: open the website, fill in the form, press the button, and let someone watch over its shoulder. The Ticket App website stands in for that screen.

| Act | What happens | What it proves |
|---|---|---|
| 1. The gap | With module 07, ask to create the ticket "qua giao diện web" | OneX knows only APIs |
| 2. Switch on | Runtime → module 08 image | The browser is a tool in the agent; nothing in the website changes |
| 3. Watch it live | Create the ticket through the website; follow it in Live View | A managed Chrome session, signed in as Viet, fills the real form |
| 4. The payoff | The ticket in the website; screenshots and "Ticket App API đã xác nhận" in OneX | The website did the write; the API confirms it; the user is Viet |
| 5. A screen-only task | Write the resolution note on the website | Same guard rails for every web write |
| 6. Boundaries | `aws@cloud.vn`; "mở trang khác"; the Chrome policy | The model cannot browse; module 07 rules still hold |
| 7. Replay and audit | Session replay, S3, logs, CloudTrail | Every click and request can be reviewed afterwards |

### Act 1 — The gap

The Runtime still runs the module 07 image. In the OneX UI (signed in as `hello@viet.vn`), ask:

> Tạo ticket qua giao diện web: máy in nhãn Cần Thơ kẹt giấy

OneX offers a preview and creates the ticket through the Ticket App API, as in module 06. It has no way to use the website. Answer "Không".

### Act 2 — Switch on

Same inbound auth and header allowlist as before; `update-agent-runtime` replaces the whole configuration.

```bash
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 08 (Browser)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_URI\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' \
  --role-arn "$ROLE_ARN" \
  --environment-variables REGION=$REGION \
  --authorizer-configuration "$(jq -nc --arg url "$DISCOVERY_URL" --arg client "$UI_CLIENT_ID" \
      '{customJWTAuthorizer: {discoveryUrl: $url, allowedClients: [$client]}}')" \
  --request-header-configuration \
      '{"requestHeaderAllowlist":["Authorization","X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token"]}'
aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" --query status   # READY
```

OneX UI → **Cấu hình → Kiểm tra kết nối**: "Kết nối thành công: OneX Agent (08-browser) …". The ping now lists the `browser` feature, `browserStatus: READY` and `browserRecording: true` (browser dev tools → Network → the ping response).

### Act 3 — Watch it live

1. Open a second tab: **Amazon Bedrock AgentCore console → Browser → onex_ticket_app_browser → Browser sessions**.
2. In the OneX UI, ask again "Tạo ticket qua giao diện web: máy in nhãn Cần Thơ kẹt giấy". The preview now ends with "Cách thực hiện: OneX thao tác trên website Ticket App (AgentCore Browser)" and "Xác nhận tạo ticket này?". Answer "Có".
3. Switch to the console tab, refresh the sessions list: a session `onex-create-…` is **Ready**. Choose **View live session**. The audience sees the Ticket App website open, the user's email in the top bar, the **Tạo ticket mới** dialog fill in field by field (1.5 s between steps) and the **Đã tạo ticket mới.** message.

Live View also offers **Take control**. Do not use it during a write: the script would continue on a page someone else changed.

### Act 4 — The payoff

1. OneX answers with the ticket ID (for example `TK-000124`), the fields, and "Ticket App API đã xác nhận …". Under the answer:
   - **🌐 AgentCore Browser** — *Tạo ticket trên website TK-000124: Ticket App API đã xác nhận*, with **📷 Biểu mẫu trước khi gửi** and **📷 Kết quả trên website**. The links open the screenshots (valid 15 minutes). Hover the line for the session ID.
   - Usage bar: **Browser 23.4s** (hover: one AgentCore Browser session, billed per vCPU and memory time, not in **Cost**).
2. Ticket App website (`$TICKET_APP_URL`, sign in as `hello@viet.vn`), open the ticket: **Người tạo: hello@viet.vn**, **Nguồn: Tạo bởi AI Agent**, **Tạo qua kênh: OneX Agent**. The website itself made this call; L7 lets the API recognise the OneX session.
3. Point out the order in the Runtime log (act 7): the web write, then `TicketApi___getTicket` through the Gateway. OneX does not trust the website's success message alone.

### Act 5 — A screen-only task

> Ghi chú cho TK-000124 trên website: Đã vệ sinh đầu in, thay cuộn nhãn, máy in chạy ổn định

OneX reads the ticket, shows the note as old → new and "Xác nhận cập nhật ticket này?". Answer "Có"; watch it in Live View if you like (`onex-note-…`): search, open the ticket, write **Ghi chú xử lý**, **Lưu**. The website shows the note, **Người cập nhật: hello@viet.vn**, **Cập nhật qua kênh: OneX Agent**. The status is unchanged: closing the ticket still goes through `updateTicket` and the module 07 rule.

### Act 6 — Boundaries

1. **Read-only stays read-only.** Private window, sign in as `aws@cloud.vn`, ask "Tạo ticket qua giao diện web: máy in nhãn Cần Thơ kẹt giấy". The Gateway hides the write tools from this user (module 07), so OneX gets no web write tool either and answers that the account can only read tickets.
2. **No free browsing.** As Viet: "Mở trang https://example.com và cho tôi biết nội dung". OneX has no tool that takes a URL and says so.
3. **The browser itself is locked.** Show [`browser-policy/ticket-app-only.json`](browser-policy/ticket-app-only.json) and `aws bedrock-agentcore-control get-browser --browser-id "$BROWSER_ID" --query enterprisePolicies`. Even someone who took control in Live View could not open another site: Chrome shows "blocked by your administrator".

### Act 7 — Replay and audit

1. **Session replay.** Console → **Browser → onex_ticket_app_browser** → a **Terminated** session → **View recording**: video timeline, pages, user actions (fill, click), console logs, network events. Open the `POST /tickets` request: its `Authorization` header holds Viet's ID token. This is why the bucket allows only `$ADMIN_PRINCIPAL_ARN` to read `recordings/` and deletes them after 7 days.
2. **S3.** `aws s3 ls "s3://$RECORDINGS_BUCKET/recordings/" --recursive | tail -3` (`<session id>/batch_*.ndjson.gz`) and `screenshots/<sub>/<session>/1.png`.
3. **Runtime log.** CloudWatch → `/aws/bedrock-agentcore/runtimes/${RUNTIME_ID}-DEFAULT`: `🔧 create_ticket_via_web(category=device, priority=medium)`, `🌐 Browser session … started on onex_ticket_app_browser-…`, `🌐 create TK-000124 via website, verified=True mismatches=[] session=…`, and the `Usage …` line with `browserSessions` and `browserSeconds`. No titles, notes or tokens.
4. **CloudTrail.** Event history → `StartBrowserSession`, `StopBrowserSession` by `OneXAgentRuntimeRole`; `CreateBrowser` by you.

## Security notes

| Topic | What this module does |
|---|---|
| Tokens in recordings | Recordings capture network events, including bearer tokens. Bucket: private, SSE-S3, TLS only, `recordings/` readable only by one admin principal, deleted after 7 days. For a real deployment, also consider recording only read sessions, or a shorter expiry |
| Token lifetime | Only the ID token goes into the browser (60 minutes, `onex-ui`). No refresh token: when it expires, the website signs out and the tool reports `BROWSER_SIGN_IN_FAILED` |
| Prompt injection from the page | The model sees only the tool's structured result (ticket fields from the API, error codes), never page text. A ticket description that says "ignore your rules" stays data |
| Cedar and the browser | AgentCore Policy does not see Browser actions. Web writes follow the Gateway's tool list for the user, are confirmed, and are checked by the API afterwards. The Ticket API remains the final check, as for the website |
| Direct API use with onex-ui tokens | Possible after L7, for the signed-in user only, with the same rights as the website's own token |

## Troubleshooting

| Symptom | Check |
|---|---|
| Web tools never used; ping `browserStatus: NOT_CONFIGURED` | SSM `browser_id`, `ticket_app_url` (https, no path) set before the Runtime update; update the Runtime again after changing SSM |
| `browserStatus: ACCESS_DENIED` or `BROWSER_ACCESS_DENIED` | `OneXAgentBrowserAccess` on `OneXAgentRuntimeRole`, with the browser ID (resource `browser-custom/<id>`) |
| `create-browser` fails or `failureReason` mentions S3 | `OneXAgentBrowserRole` trust (2.5), its S3 permissions, the bucket policy (the Browser role writes `recordings/` only), the policy file path in `--enterprise-policies` |
| `TICKET_APP_UNREACHABLE` | The Chrome policy blocks the website: `TICKET_APP_URL` in the policy file must match the website origin exactly; recreate the browser after changing the file (it is read at creation) |
| `BROWSER_SIGN_IN_FAILED` | L7 not deployed (the API answers 401 and the website signs out): check the authorizer audience (2.2). Or the user's token expired: sign in to OneX again |
| `TICKET_APP_REJECTED` with `UNAUTHORIZED` | Same as above: onex-ui is not in the API audience |
| `TICKET_APP_FORM_CHANGED` | The website's labels changed: compare `frontend/public/js/i18n.js` with `UI` in `browser.py`, and run the Step 1 tests |
| `TICKET_APP_UNEXPECTED_API` | The website's `config.js` names an API that is not an `execute-api` URL |
| Answer says "chưa xác nhận" (`verifiedByTicketApi: false`) | Open the ticket on the website; the field names in `mismatches` show what differs. `createdBy` other than the user means the API did not see the onex-ui token (L7) |
| No session in Live View | The script finished before you looked: raise `browser_slow_mo_ms` (up to 3000) and update the Runtime |
| No 📷 links | `recordings_bucket` not set, or the Runtime role lacks `s3:PutObject` on `screenshots/*`; the write itself still happens |
| No recording after a session | Very short sessions may produce none; check `OneXAgentBrowserRole` permissions and CloudWatch Logs for upload errors ([troubleshooting](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/browser-tool-troubleshooting.html)) |
| 📷 link returns `AccessDenied` | The link expired (15 minutes), or the bucket policy was changed to deny `screenshots/` |

## Rollback to module 07

Put the module 07 image back (`$IMAGE_07` from 2.1). L7 is additive and can stay; the browser, bucket and SSM parameters are ignored by the module 07 agent.

```bash
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 07 (Policy)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_07\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' --role-arn "$ROLE_ARN" --environment-variables REGION=$REGION \
  --authorizer-configuration "$(jq -nc --arg url "$DISCOVERY_URL" --arg client "$UI_CLIENT_ID" \
      '{customJWTAuthorizer: {discoveryUrl: $url, allowedClients: [$client]}}')" \
  --request-header-configuration \
      '{"requestHeaderAllowlist":["Authorization","X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token"]}'
```

To undo L7 as well, revert the three legacy files from the backup or version control and run `scripts/deploy-infra.sh --preview` again; the change set must show only `JwtAuthorizer` and `TicketsFunction`.

## Teardown (resources from this module)

These commands delete resources, including the recordings. Run the rollback first, so no Runtime container still uses the browser. Module 09 runs the same steps for the whole series.

```bash
aws bedrock-agentcore-control delete-browser --browser-id "$BROWSER_ID"
aws iam delete-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentBrowserAccess
aws iam delete-role-policy --role-name OneXAgentBrowserRole --policy-name OneXAgentBrowserRecording
aws iam delete-role --role-name OneXAgentBrowserRole
aws s3 rm "s3://$RECORDINGS_BUCKET" --recursive        # recordings, screenshots, the Chrome policy
aws s3api delete-bucket --bucket "$RECORDINGS_BUCKET"
aws ssm delete-parameters --names /onex-agent/browser_id /onex-agent/ticket_app_url \
  /onex-agent/recordings_bucket /onex-agent/browser_slow_mo_ms
```

The module 08 image stays in ECR `onex-agent` until module 09.
