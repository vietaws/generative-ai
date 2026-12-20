# OneX UI

The chat UI Viet Tran uses to talk to OneX Agent. It is a static, no-build web app (vanilla ES modules) in Vietnamese, with two pages:

- **Trò chuyện (chat):** conversation, suggestion chips, **Phiên mới** (new session). While the agent works, an animated "OneX đang suy nghĩ" bubble shows the elapsed time. Under each answer a status bar shows **Token IN**, **Token OUT**, **Latency** and **Cost** for that prompt (hover for cache tokens, agent-side time and the model used for the price); from module 05 also **Memory**, from module 07 **Policy** (Ticket App tool calls denied by AgentCore Policy), from module 08 **Browser** (AgentCore Browser session time, when a session ran).
- **Cấu hình (config):** AWS Region and AgentCore Runtime ARN, saved in the browser's `localStorage`, plus **Kiểm tra kết nối** (sends `{"action":"ping"}`, no model call).
  From module 05 also **Tên hiển thị** (display name), sent as `userName` with each prompt so the agent picks that user's memory. It is not verified; module 06 replaces it with Cognito sign-in.
  From module 06 also **Cognito domain** and **App client ID (onex-ui)**. With both set, the top bar shows **Đăng nhập** (Ticket App account, authorization code + PKCE) and the browser calls the Runtime directly with the user's tokens.
- **One UI for every module (feature detection):** on load, after **Lưu** and on **Kiểm tra kết nối**, the UI pings the agent (no model call, same session ID as the chat). The ping reply's `features` list decides which fields appear: `memory` (module 05+) shows **Tên hiển thị** and sends `userName`; `signIn` (module 06) hides **Tên hiển thị** again (`data-hide-feature`), shows the signed-in email and handles **Kết nối Ticket App**. `policy` (module 07) shows a **🛡️ AgentCore Policy đã chặn thao tác** notice under an answer whose response lists Gateway tool calls the policy engine denied (`policy.denied`, rendered by `js/policy.js`), and a **Policy** item in the usage bar. `browser` (module 08) shows a **🌐 AgentCore Browser** notice under an answer whose response lists Browser sessions (`browser.sessions`, rendered by `js/browser.js`): what OneX did on the Ticket App website, whether the Ticket App API confirmed it, the session ID (hover) and 📷 screenshot links (https S3 URLs only, opened in a new tab with `noopener`). Modules 02–04 report no features and get the plain chat UI. The last result is cached per Region and Runtime ARN (`onex.features.v1`); unknown feature names are ignored. Elements gated this way carry `data-feature="…"` and start `hidden` in `index.html`.
- **Giao diện (theme):** picker in the top bar: Theo hệ thống (default, follows the OS light/dark setting), Sáng, Tối. Saved in `localStorage` (`onex.theme.v1`) and applied before the first paint by `js/theme-init.js`. OneX's name in the chat is coral; the user's stays grey.

The UI stores only what it needs to reach the agent. Agent settings such as the model, Knowledge Base, Gateway and Memory live in SSM Parameter Store under `/onex-agent/` and are read by the Runtime.

## How it reaches the agent

### Modules 02–05: local dev server

```mermaid
flowchart LR
  B[Browser<br/>localhost:8000] -->|POST /api/invoke<br/>region, runtimeArn, sessionId, payload| S[dev_server.py<br/>127.0.0.1 only]
  S -->|SigV4 with your AWS credentials| RT[AgentCore Runtime]
  S -.->|runtimeArn = http://localhost:8080| L[Local agent<br/>02-runtime/agent.py]
```

Until module 06 adds sign-in, there is no public endpoint. `dev_server.py` serves the static files and calls `InvokeAgentRuntime` with **your** AWS credentials; the browser never sees them. It binds to `127.0.0.1`, rejects other `Host`/`Origin` headers, requires `application/json`, limits body size and validates every field.

### Module 06+: signed in, on Amplify Hosting

```mermaid
flowchart LR
  B[Browser<br/>Amplify or localhost:8000] -->|code + PKCE| C[Cognito<br/>Ticket App pool, onex-ui]
  B -->|POST /runtimes/ARN/invocations<br/>Bearer access token + ID-token header| RT[AgentCore Runtime<br/>JWT authorizer]
  B -.->|runtimeArn = http://localhost:8080| S[dev_server.py] -.->|token headers, localhost only| L[Local agent]
```

- `js/auth.js` signs in with the authorization code flow and PKCE (S256, random `state`, single-use verifier) and keeps the tokens in `sessionStorage` (this tab only). It refreshes them before they expire. The UI reads the ID token's email for display only; the agent verifies both tokens.
- `js/agent-client.js` calls `https://bedrock-agentcore.<region>.amazonaws.com/runtimes/<ARN>/invocations` directly. The Runtime endpoint answers CORS preflight for these headers, so no proxy is needed.
- `js/connect.js` handles **Kết nối Ticket App**: the agent's answer carries `connect.url` (from AgentCore Identity); the UI shows a button and redirects in the same tab. AgentCore Identity returns to `/connect/callback?session_id=…`, and the UI sends `complete_connection` with the user's tokens. The callback is completed only for a connection this tab started in the last 10 minutes, for the same user.
- Hosting: `amplify/custom-rules.json` serves the app at `/connect/callback`; `amplify/custom-headers.yaml` sets a CSP whose `connect-src` allows only the page's origin, the Cognito domain and the Runtime endpoint. `onex-config.json` (from `amplify/onex-config.template.json`) gives every browser the Region, Runtime ARN and sign-in values. Deployment steps: [06-identity/README.md](../06-identity/README.md) Step 2.

## Run

Prerequisites: Python 3.10+, AWS credentials (for example `AWS_PROFILE`) allowed to call `bedrock-agentcore:InvokeAgentRuntime` on the Runtime, and a deployed Runtime from [module 02](../02-runtime/README.md).

```bash
cd bedrock-agentcore/00-onex-ui
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python dev_server.py            # http://localhost:8000; restart it after pulling changes (its Python code loads once)
```

1. Open <http://localhost:8000/#config>.
2. Region `ap-southeast-1`; Runtime ARN from `aws ssm get-parameter --name /onex-agent/runtime_arn --query Parameter.Value --output text`.
3. **Lưu**, then **Kiểm tra kết nối**: "Kết nối thành công: OneX Agent (02-runtime), model …".
4. Go to **Trò chuyện** and ask "Có ticket nào quá hạn không?".

To test against a local agent instead, run `SSM_ENABLED=false python agent.py` in `02-runtime/` and enter `http://localhost:8080` as the Runtime ARN.

Token counts and price come from the agent's `usage` object (computed with `shared/models.json`; a model not listed there shows Cost `N/A`). **Latency** is the round trip measured by the browser, which includes the network and any Runtime cold start; the tooltip shows the agent's own processing time.

Agent answers are Markdown. `js/markdown.js` renders a small safe subset (headings, lists, tables, bold, code) with DOM APIs only, so model output is never interpreted as HTML.

## Files

```text
00-onex-ui/
├── dev_server.py           # static files + POST /api/invoke → InvokeAgentRuntime
├── public/
│   ├── index.html, styles.css
│   └── js/ app.js, config.js, agent-client.js, auth.js, connect.js, features.js, markdown.js, policy.js, browser.js, usage.js, theme*.js
├── amplify/                # module 06 hosting: CSP headers, /connect/callback rewrite, onex-config.json template
├── test/                   # node:test – config, client, sign-in, connect, policy notice, browser notice, markdown, usage, hosting, no-innerHTML check
└── tests/                  # pytest – dev server validation, token forwarding, callback route, Host/Origin checks
```

## Tests

```bash
npm test                                  # Node 20+, no dependencies
pip install -r requirements-dev.txt && python -m pytest -q tests
```
