# Module 02 — Runtime

In module 01 OneX Agent ran in your terminal. Here the **same agent** (same tools, hardcoded tickets and prompt) runs on **Amazon Bedrock AgentCore Runtime**: a managed, serverless host where every session gets its own isolated microVM. Viet Tran then chats with it through the OneX UI.

| | Module 01 | Module 02 |
|---|---|---|
| Where it runs | Your laptop | AgentCore Runtime (microVM, `linux/arm64` container from ECR) |
| Entry point | CLI loop | `BedrockAgentCoreApp` entrypoint on `POST /invocations`, port 8080 |
| Configuration | Environment variable | SSM Parameter Store `/onex-agent/model_id` |
| Sessions | One process, one conversation | One microVM per `runtimeSessionId`; conversations are isolated |
| Observability | Console logs | CloudWatch logs + traces in GenAI Observability |
| Tools and data | Hardcoded, read-only | Unchanged |

The **agent** moves to the cloud in this module; the **OneX UI stays on your laptop**. `00-onex-ui/dev_server.py` (bound to `127.0.0.1:8000`) signs `InvokeAgentRuntime` with your local AWS credentials, so there is no public endpoint. Module 06 moves the UI to Amplify Hosting with Cognito sign-in.

```mermaid
flowchart LR
  UI[OneX UI<br/>localhost:8000] -->|POST /api/invoke| Dev[dev_server.py<br/>your AWS credentials]
  Dev -->|SigV4 InvokeAgentRuntime| RT[AgentCore Runtime<br/>onex_agent]
  RT -->|image| ECR[(ECR onex-agent)]
  RT -->|startup| SSM[SSM /onex-agent/model_id]
  RT --> Model[Bedrock model<br/>Global inference profile]
  RT --> CW[CloudWatch logs<br/>GenAI Observability]
```

## Files

```text
02-runtime/
├── agent.py            # module 01 tools + prompt, plus the Runtime entrypoint
├── tickets.py          # identical copy of 01-first-agent/tickets.py (a test checks this)
├── Dockerfile.dockerignore  # build context is bedrock-agentcore/; ships only the files the image needs
├── config.py           # SSM → env var → default
├── requirements.txt    # strands-agents, bedrock-agentcore, boto3, aws-opentelemetry-distro
├── Dockerfile          # arm64 multi-stage image, non-root, opentelemetry-instrument; copies ../shared
├── iam/                # trust policy and least-privilege execution policy templates
└── tests/
```

The only new code in `agent.py` is the entrypoint:

```python
app = BedrockAgentCoreApp()

@app.entrypoint
def invoke(payload, context):
    if payload.get("action") == "ping":          # cheap health check, no model call
        return {"result": "pong", ...}
    result, usage = run_with_usage(agent, prompt, cfg.model_id)   # shared/onex_usage.py
    return {"result": str(result).strip(), "usage": usage.to_dict()}
```

The response contract stays the same in every later module, so the OneX UI never has to change for it:

```json
{"result": "Có 3 ticket quá hạn: …",
 "usage": {"modelId": "global.amazon.ergo-1.0", "inputTokens": 3113, "outputTokens": 892,
           "uncachedInputTokens": 8, "cacheReadInputTokens": 2224, "cacheWriteInputTokens": 881,
           "latencyMs": 7206, "costUsd": 0.003852}}
```

The OneX UI shows `usage` under each answer; the Runtime also logs it (`Usage session=…`) so CloudWatch has the same numbers.

## Step 1 — Test locally

```bash
cd bedrock-agentcore/02-runtime
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q tests

# Run the Runtime HTTP server on localhost:8080 (skips SSM)
SSM_ENABLED=false REGION=ap-southeast-1 python agent.py   # imports ../shared automatically
```

In another terminal:

```bash
curl -s localhost:8080/ping
curl -s -X POST localhost:8080/invocations -H 'Content-Type: application/json' \
  -d '{"prompt":"Tóm tắt hàng đợi ticket hôm nay"}'
```

Optional, the same image Runtime will run (needs Docker Desktop):

```bash
cd ..   # build context is bedrock-agentcore/ so the image can include shared/
docker buildx build --platform linux/arm64 -f 02-runtime/Dockerfile -t onex-agent:local --load .
docker run --rm -p 8080:8080 -e SSM_ENABLED=false -e REGION=ap-southeast-1 \
  -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_SESSION_TOKEN onex-agent:local
```

Pass credentials as environment variables (for example from `aws configure export-credentials --format env`); never bake them into the image.

## Step 2 — Demo script

Story: Viet Tran liked the terminal agent from module 01, but it only runs on his laptop. Now the same OneX Agent moves to AgentCore Runtime, and Viet chats with it from the OneX UI. Every act below is done by hand, one command or console click at a time, so the audience sees each AWS resource being created.

| Act | What Viet Tran does | What it proves |
|---|---|---|
| 1. Same agent, new home | Create ECR, push the image, create the role, SSM parameter and Runtime; ask "TK-000002 đang ở trạng thái nào?" in the console Test tab | The module 01 agent runs unchanged on managed hosting |
| 2. Chat from the OneX UI | Paste the Runtime ARN, **Kiểm tra kết nối**, ask "Tóm tắt hàng đợi ticket hôm nay" | The local UI reaches the cloud agent; the usage bar shows the cold start in Latency |
| 3. Session isolation | "Chi tiết TK-000003", then "Ai đang xử lý ticket đó?"; **Phiên mới** and repeat the follow-up | One microVM per session; a new session starts with an empty conversation |
| 4. Change the model without a rebuild | Change `/onex-agent/model_id` in SSM, open a new session, ping again | Configuration lives outside the image; Cost per prompt changes |
| 5. Observability | Follow one session in GenAI Observability: model call, tool call, tokens | Traces come from `opentelemetry-instrument`, no extra agent code |

> **Creates AWS resources** in `ap-southeast-1`: ECR repository `onex-agent`, IAM role `OneXAgentRuntimeRole`, SSM parameters under `/onex-agent/`, and AgentCore Runtime `onex_agent`. The Runtime has **no inbound authentication yet**, but invoking it still requires IAM permission `bedrock-agentcore:InvokeAgentRuntime`, so it is not public. Costs: Runtime is billed per active session CPU/memory, plus Bedrock tokens and ECR storage. See [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/). The **Cost** in the OneX UI covers model tokens only.

### Before the demo

- AWS CLI v2, `jq`, Docker Desktop running (with `buildx`), and an identity allowed to manage ECR, IAM roles, SSM parameters and AgentCore Runtime.
- Step 1 passes (tests green, local agent answers).
- **CloudWatch Transaction Search is enabled** (one-time per account and Region, needed for act 5). Check with `aws xray get-trace-segment-destination --region ap-southeast-1`; `Destination` must be `CloudWatchLogs` and `Status` `ACTIVE`. To enable it: CloudWatch console → **Application Signals (APM)** → **Transaction search** → **Enable Transaction Search**, select **ingest spans as structured logs**, **Save** ([Enabling CloudWatch Transaction Search](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability-configure.html#observability-configure-builtin-cw)). Do it well before the demo; spans need some time to show up after the first enable.
- Optional, to save time on stage: do act 1.3 (image build and push) before the audience arrives.

Run every command from `bedrock-agentcore/02-runtime` in **one terminal**; later steps reuse the shell variables from earlier steps.

### Act 1 — Same agent, new home

**1.1 Set the variables**

```bash
cd bedrock-agentcore/02-runtime
export REGION=ap-southeast-1
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
REGISTRY=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
IMAGE_URI=$REGISTRY/onex-agent:$(date -u +%Y%m%d%H%M%S)
echo "$ACCOUNT_ID $IMAGE_URI"
```

**1.2 Create the ECR repository** (scan on push, AES256 encryption)

```bash
aws ecr create-repository --repository-name onex-agent \
  --image-scanning-configuration scanOnPush=true \
  --encryption-configuration encryptionType=AES256
```

**1.3 Build and push the `linux/arm64` image.** AgentCore Runtime runs arm64 containers. The build context is `bedrock-agentcore/` (`..`) so the image also gets `shared/onex_usage.py` and `shared/models.json`; `Dockerfile.dockerignore` allow-lists the files.

```bash
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/arm64 --provenance=false \
  -f Dockerfile -t "$IMAGE_URI" --push ..
```

**1.4 Create the execution role `OneXAgentRuntimeRole`.** The templates in `iam/` contain `${ACCOUNT_ID}`, `${REGION}` and `${MODEL_ARNS}`. Fill them in; the model ARNs come from the `iamModelPattern` values in `shared/models.json`, so the role can call only the supported model families.

```bash
MODEL_ARNS=$(jq -c '[.models[].iamModelPattern] | unique
  | map("arn:aws:bedrock:*::foundation-model/" + .)' ../shared/models.json)
fill() { sed -e 's/${ACCOUNT_ID}/'"$ACCOUNT_ID"'/g' -e 's/${REGION}/'"$REGION"'/g' "$1"; }
TRUST_POLICY=$(fill iam/trust-policy.json | jq -c .)
EXEC_POLICY=$(fill iam/execution-policy.json | jq -c --argjson models "$MODEL_ARNS" \
  '(.Statement[] | select(.Sid == "BedrockModelInvocation") | .Resource)
     |= (map(select(. != "${MODEL_ARNS}")) + $models)')
echo "$EXEC_POLICY" | jq '.Statement[] | {Sid, Resource}'   # show what the agent may touch

aws iam create-role --role-name OneXAgentRuntimeRole \
  --description "OneX Agent - AgentCore Runtime execution role" \
  --assume-role-policy-document "$TRUST_POLICY"
aws iam put-role-policy --role-name OneXAgentRuntimeRole \
  --policy-name OneXAgentRuntimeAccess --policy-document "$EXEC_POLICY"
ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentRuntimeRole
```

The trust policy lets only `bedrock-agentcore.amazonaws.com` in this account assume the role. The execution policy is based on [Runtime execution role](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-permissions.html#runtime-permissions-execution-role) and is scoped to the `onex-agent` repository, the listed model families and `/onex-agent/*` parameters.

**1.5 Store the model in SSM.** The agent reads `/onex-agent/model_id` when a microVM starts. Use the catalog default:

```bash
aws ssm put-parameter --name /onex-agent/model_id --type String \
  --value "$(jq -r .defaultModelId ../shared/models.json)"

aws ssm get-parameter --name /onex-agent/model_id
```

**1.6 Create the Runtime `onex_agent`.** Wait about 30 seconds after 1.4 so the new role has propagated; if you get a role validation error, retry.

Console (good for the audience): **Amazon Bedrock AgentCore → Runtime → Host agent**, name `onex_agent`, choose **ECR container** and the image URI from `echo $IMAGE_URI`, **Use an existing service role** `OneXAgentRuntimeRole`, add environment variable `REGION=ap-southeast-1`. Then set `RUNTIME_ID` from the Runtime details page.

```bash
RUNTIME_ID=$(aws bedrock-agentcore-control create-agent-runtime \
  --agent-runtime-name onex_agent \
  --description "OneX Agent - module 02 (Runtime)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_URI\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' \
  --role-arn "$ROLE_ARN" \
  --environment-variables REGION=$REGION \
  --query agentRuntimeId --output text)

echo "$RUNTIME_ID"

RUNTIME_ID=agris-j5umK6F4eO
```

**1.7 Wait for Active and save the ARN.** Repeat the first command until it prints `Active` (usually under a minute):

```bash
aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --query '[status, failureReason]' --output text

# Return: READY None

RUNTIME_ARN=$(aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --query agentRuntimeArn --output text)

aws ssm put-parameter --name /onex-agent/runtime_arn --type String --value "$RUNTIME_ARN" --overwrite

aws ssm get-parameter --name /onex-agent/runtime_arn

echo "$RUNTIME_ARN"
```

**1.8 Smoke test with ping** (no model call). The session ID must be at least 33 characters.

```bash
aws bedrock-agentcore invoke-agent-runtime \
  --agent-runtime-arn "$RUNTIME_ARN" \
  --runtime-session-id "onex-cli-$(uuidgen)" \
  --content-type application/json \
  --payload '{"action":"ping"}' \
  --cli-binary-format raw-in-base64-out \
  out.json && cat out.json && rm out.json

```

Expected: `{"result": "pong", "agent": "OneX Agent", "module": "02-runtime", "modelId": "…", …}`.

**1.9 Ask a real question in the console.** Amazon Bedrock AgentCore → Runtime → `onex_agent` → **Test**, payload:

```json
{"prompt": "TK-000002 đang ở trạng thái nào?"}
```

Point out: same tickets, same Vietnamese answer as module 01, and a `usage` object in the response.

### Act 2 — Chat from the OneX UI

In a second terminal (the UI stays local):

```bash
cd bedrock-agentcore/00-onex-ui
python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt
python dev_server.py            # http://localhost:8000
```

1. Open <http://localhost:8000/#config>. Region `ap-southeast-1`; Runtime ARN from act 1.7 (`aws ssm get-parameter --name /onex-agent/runtime_arn --query Parameter.Value --output text`).
2. **Lưu**, then **Kiểm tra kết nối**: "Kết nối thành công: OneX Agent (02-runtime), model …".
3. **Trò chuyện** → "Tóm tắt hàng đợi ticket hôm nay". The "OneX đang suy nghĩ" bubble counts the seconds.
4. Ask "Có ticket nào quá hạn không?" in the same session. Compare **Latency** on the usage bar: the first answer includes the microVM cold start, the second runs on a warm microVM. Hover Latency to see the agent's own processing time.

### Act 3 — Session isolation

1. In the OneX UI: "Chi tiết TK-000003", then "Ai đang xử lý ticket đó?". The agent knows which ticket "ticket đó" is.
2. Click **Phiên mới** and ask "Ai đang xử lý ticket đó?" again. The agent does not know: a new `runtimeSessionId` gets a new microVM with an empty conversation.

The same with the CLI, reusing one session ID for both prompts:

```bash
SESSION_ID="onex-cli-$(uuidgen)"
for PROMPT in "Chi tiết TK-000003" "Ai đang xử lý ticket đó?"; do
  aws bedrock-agentcore invoke-agent-runtime --agent-runtime-arn "$RUNTIME_ARN" \
    --runtime-session-id "$SESSION_ID" --content-type application/json \
    --payload "$(jq -nc --arg p "$PROMPT" '{prompt: $p}')" \
    --cli-binary-format raw-in-base64-out out.json >/dev/null && jq -r .result out.json && rm out.json
done
```

### Act 4 — Change the model without a rebuild

```bash
aws ssm get-parameter --name /onex-agent/model_id --query Parameter.Value --output text
aws ssm put-parameter --name /onex-agent/model_id --type String --overwrite \
  --value global.anthropic.claude-sonnet-5-5
```

1. In the OneX UI click **Phiên mới**, then **Kiểm tra kết nối** on the config page: the model is now Claude Sonnet 5.5.
2. Ask "Tóm tắt hàng đợi ticket hôm nay" again and compare **Cost** with act 2.
3. Put the default back:

```bash
aws ssm put-parameter --name /onex-agent/model_id --type String --overwrite \
  --value "$(jq -r .defaultModelId ../shared/models.json)"
```

Configuration is read when a microVM starts, so only **new** sessions use the new model. Use a model listed in `shared/models.json`: the IAM policy allows only those model families, and prices come from there (an unlisted model shows Cost `N/A`).

### Act 5 — Observability

1. **Logs.** CloudWatch → Log groups → `/aws/bedrock-agentcore/runtimes/<runtime-id>-DEFAULT` (`echo $RUNTIME_ID`). On start the agent logs `Starting OneX Agent 02-runtime: region=… model_id=… source={'model_id': 'ssm'}`; every tool call is logged with 🔧 and every answer with `Usage session=…`.
2. **GenAI Observability.** CloudWatch → **GenAI Observability** → **Bedrock AgentCore** → `onex_agent`: pick the session from act 3 and open a trace. Show the model call, the tool call (for example `get_ticket`) and the token counts, which match the usage bar in the UI. Traces come from `opentelemetry-instrument` in the Dockerfile ([ADOT](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability-configure.html)).

## Deploy a code change

Build a new tag (act 1.1 and 1.3), then point the Runtime at it. This creates a new Runtime version; new sessions use it.

```bash
aws bedrock-agentcore-control update-agent-runtime \
  --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 02 (Runtime)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_URI\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' \
  --role-arn "$ROLE_ARN" \
  --environment-variables REGION=$REGION
```

In a new terminal, recover the variables with:

```bash
export REGION=ap-southeast-1
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentRuntimeRole
RUNTIME_ID=$(aws bedrock-agentcore-control list-agent-runtimes \
  --query "agentRuntimes[?agentRuntimeName=='onex_agent'].agentRuntimeId | [0]" --output text)
RUNTIME_ARN=$(aws ssm get-parameter --name /onex-agent/runtime_arn --query Parameter.Value --output text)
```

If you add a model to `shared/models.json` with a new `iamModelPattern`, rerun act 1.4's `MODEL_ARNS`/`EXEC_POLICY` lines and `put-role-policy`.

## Troubleshooting

| Symptom | Check |
|---|---|
| `docker buildx`: cannot connect to the Docker daemon | Start Docker Desktop |
| `create-agent-runtime`: role validation error right after 1.4 | IAM propagation; wait 10–15 seconds and retry |
| Runtime `CREATE_FAILED` | `aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" --query failureReason` |
| `AccessDeniedException` calling Bedrock in logs | The model in SSM must match an `iamModelPattern` in `shared/models.json`; add it there and reapply the execution policy (see "Deploy a code change") |
| `source={'model_id': 'default'}` in logs | The role cannot read `/onex-agent/*`, or the parameter is missing |
| Invocation times out | First call in a session includes microVM cold start; retry, then check logs |
| No traces in GenAI Observability | Transaction Search not `ACTIVE` (see "Before the demo"), or spans have not arrived yet |

## Teardown (resources from this module)

These commands delete resources; run them only when you are done with modules 02–05.

```bash
export REGION=ap-southeast-1
RUNTIME_ID=$(aws bedrock-agentcore-control list-agent-runtimes \
  --query "agentRuntimes[?agentRuntimeName=='onex_agent'].agentRuntimeId | [0]" --output text)
aws bedrock-agentcore-control delete-agent-runtime --agent-runtime-id "$RUNTIME_ID"
aws ecr delete-repository --repository-name onex-agent --force
aws iam delete-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentRuntimeAccess
aws iam delete-role --role-name OneXAgentRuntimeRole
aws ssm delete-parameters --names /onex-agent/model_id /onex-agent/runtime_arn

deactivate 2>/dev/null || true        # leave the virtual environment if it is active
rm -rf .venv                          # the virtual environment and all installed packages
```

Next: [Module 03 — Knowledge Base](../03-kb/README.md): the rules leave the prompt and come from Vietnamese documents.
