# Module 05 — Memory

Up to module 04, OneX Agent works on the real Ticket App but forgets everything when Viet Tran clicks **Phiên mới**. Every morning he has to tell it again that he handles account and ERP tickets before "ticket của tôi" means anything. In this module **Amazon Bedrock AgentCore Memory** gives OneX two kinds of memory: **short-term** (the conversation of a session, stored outside the microVM) and **long-term** (facts about each user, extracted in the background and recalled in later sessions).

| | Module 04 | Module 05 |
|---|---|---|
| Conversation of a session | A Python list in the microVM; lost when the microVM stops | AgentCore Memory events per actor and session; restored before every prompt |
| Across sessions | Nothing | A semantic strategy extracts facts ("Viet Tran phụ trách ticket tài khoản và ERP"); OneX retrieves the relevant ones before each answer |
| Who the user is | Unknown | "Tên hiển thị" in the OneX UI, sent as `userName`, turned into `actorId` (`Viet Tran` → `viet-tran`). **Not verified** until module 06 |
| Old tool results in the context | Every ticket list stays in the conversation | Only the text of earlier turns is restored; ticket data always comes fresh from the tools |
| New config (SSM) | `gateway_url` | + `memory_id` |
| Ticket tools, KB tool, write confirmation | Gateway, `retrieve_rules`, preview + "Xác nhận …?" | Unchanged; the confirmation now also survives a new microVM |

```mermaid
flowchart LR
  UI[OneX UI<br/>localhost:8000<br/>Tên hiển thị = Viet Tran] --> Dev[dev_server.py] -->|InvokeAgentRuntime<br/>prompt + userName| RT[AgentCore Runtime<br/>onex_agent]
  RT -->|startup| SSM[SSM /onex-agent/*<br/>+ memory_id]
  RT -->|ListEvents: restore session<br/>CreateEvent: save the turn| STM[(Short-term memory<br/>events per actor + session)]
  RT -->|RetrieveMemoryRecords<br/>/users/viet-tran/facts/| LTM[(Long-term memory<br/>facts per actor)]
  STM -.->|semantic strategy OneXUserFacts<br/>async, about a minute| LTM
  RT --> Model[Bedrock model]
  RT --> KB[Bedrock Managed KB]
  RT --> GW[AgentCore Gateway] --> API[Legacy Ticket API]
```

### How one prompt works

1. `agent.py` derives `actorId` from `userName` and opens an `AgentCoreMemorySessionManager` (Strands integration in `bedrock-agentcore`) for `(memory_id, actorId, Runtime session ID)`.
2. Strands restores the session's earlier turns from short-term memory (`ListEvents`). `memory.normalize_history` keeps the restored history valid for the Converse API.
3. Before the model runs, the session manager searches long-term memory under `/users/<actorId>/facts/` with the user's message (`RetrieveMemoryRecords`) and puts the matches in a `<user_context>` block in front of the message. The system prompt tells OneX what the block is and that it is data, not instructions.
4. The turn is buffered and written as one event when the answer is ready (`CreateEvent`, `batch_size = 100`). Each event is billed at 12 KB minimum, so one event per turn instead of one per message saves cost.
5. AgentCore runs the semantic strategy on the new events in the background and stores new facts for the actor.

If the Memory ID is missing, the user has no display name, or Memory cannot be read, OneX answers as in module 04 and reports why in `usage.memoryError`. A failed write after the answer never fails the prompt (the answer and any ticket change already happened); it is reported as `MEMORY_WRITE_FAILED`.

### Memory design

| Decision | Choice | Why |
|---|---|---|
| Long-term strategy | One **semantic** strategy `OneXUserFacts` ([built-in strategies](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/long-term-configuring-built-in-strategies.html)) | "I handle account and ERP tickets" is a fact about the user's work. The user-preference strategy targets choices and styles; one strategy keeps the demo and the bill small |
| Namespace | `/users/{actorId}/facts/` ([namespaces](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/specify-long-term-memory-organization.html)) | Per user across sessions. No `{memoryStrategyId}` in it, so the agent needs only `memory_id` (the course code also needed a strategy ID) |
| Retrieval | `top_k = 10`, `relevance_score = 0.2`, defined once in `memory.py` | Fixes the course code, where modules 05 and 06 used different values. One user has few facts, so a low floor keeps short facts like a role |
| Restored history | Text only (`filter_restored_tool_context`) | Old ticket lists are not sent to the model again; fewer input tokens and no stale ticket data |
| Event retention | 30 days (`--event-expiry-duration 30`) | Enough for the demo; long-term facts do not expire unless you set a record TTL |
| `actorId` | Slug of "Tên hiển thị" | Stable across sessions and spellings (`viet  TRAN` → `viet-tran`), matches the actorId pattern. Module 06 uses the Cognito user ID instead: emails contain `@` and `.`, which actorId does not allow |

### Trust boundary in this module

The display name is typed by the user and **not verified**. Anyone who sets "Viet Tran" in the OneX UI reads and adds to Viet Tran's memories. That is acceptable for a local demo with the developer's own AWS credentials (only someone who can call `InvokeAgentRuntime` can reach the agent) and is the reason for module 06, where `actorId` comes from a verified Cognito token. The name is validated on three layers (UI, `dev_server.py`, agent: 1–64 letters, spaces, `.` `'` `-`) because it also goes into the system prompt.

## Files

```text
05-memory/
├── agent.py               # module 04 agent + memory per prompt, userName, Memory status in ping
├── memory.py              # actorId, session manager settings, history repair, call counters, ping check
├── memory-strategy.json   # the semantic strategy for create-memory (namespace = memory.USER_NAMESPACE)
├── config.py              # module 04 config + memory_id (ignored unless it looks like a Memory ID)
├── gateway.py             # identical copy of 04-gateway/gateway.py (a test checks this)
├── knowledge_base.py      # identical copy of 03-kb/knowledge_base.py
├── iam/runtime-memory-policy.json   # Runtime role: this Memory only; retrieval only under /users/*/facts/
├── Dockerfile, Dockerfile.dockerignore, requirements*.txt
└── tests/
    ├── test_memory.py     # contract, real Strands agent + session manager against the fake, helpers, config, IAM, packaging
    └── fake_memory.py     # in-process Memory API (events, records, GetMemory) for the tests
```

## Cost

> **Creates AWS resources** in `ap-southeast-1`: the AgentCore Memory `onex_agent_memory` with one semantic strategy, the inline policy `OneXAgentMemoryAccess` on `OneXAgentRuntimeRole`, and one SSM parameter.

| Item | Price (AgentCore pricing page examples, checked 2026-12-17) | This demo |
|---|---|---|
| Short-term ingestion (`CreateEvent`) | $1.00 per GB; each event billed at 12 KB minimum, 64 KB maximum | 2–3 events per prompt |
| Short-term retrieval (`ListEvents`) | $0.20 per GB, same 12 KB minimum per event | The session's events, read 2–3 times per prompt |
| Short-term storage | $0.10 per GB-month over the event TTL (actual size) | 30-day TTL |
| Long-term storage, built-in strategy | $0.75 per 1,000 records per month (extraction included) | A handful of facts per user |
| Long-term retrieval (`RetrieveMemoryRecords`) | $0.50 per 1,000 calls | 1 per prompt |
| Model tokens | `shared/models.json` | Shown as **Cost** in the UI. Restored history is text only, so long sessions cost fewer input tokens than in module 04 |

The pricing page states these rates in its worked example; check the [AgentCore pricing page](https://aws.amazon.com/bedrock/agentcore/pricing/) for the current `ap-southeast-1` rates before quoting them. At demo volume Memory costs well under one US cent per day.

## Step 1 — Run the tests

No AWS calls.

```bash
cd bedrock-agentcore/05-memory
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q tests

(cd ../00-onex-ui && npm test && python -m pytest -q tests)   # UI: features, display name, Memory item
```

The tests run the real Strands agent and the real `AgentCoreMemorySessionManager` against `tests/fake_memory.py`, with a scripted model: the turn is saved as one event, the conversation survives a new microVM, facts reach the model in `<user_context>`, actors are isolated, old tool context is dropped, the write confirmation survives a new microVM, and read or write failures never fail a prompt.

## Step 2 — Run the module 05 agent locally with the OneX UI

The OneX UI shows **Tên hiển thị** only when the agent it talks to reports `"features": ["memory"]` in its ping, and only the module 05 agent does. If the UI still looks like module 04, the agent behind it is still module 04.

**2.1 Free port 8080.** Only one local agent can listen on it. If the module 04 agent (`04-gateway/agent.py`) is still running, stop it with Ctrl+C in its terminal. To see what holds the port:

```bash
lsof -nP -iTCP:8080 -sTCP:LISTEN                 # the COMMAND/PID of the current agent, if any
kill <PID>                                       # only if its terminal is gone; then run lsof again: no output
```

Starting the module 05 agent while the port is taken fails with `[Errno 48] … address already in use`.

**2.2 Start the module 05 agent** (terminal 1):

```bash
cd bedrock-agentcore/05-memory && source .venv/bin/activate
AWS_REGION=ap-southeast-1 python agent.py
```

It reads `model_id`, `knowledge_base_id` and `gateway_url` from SSM with your own AWS credentials (SSM values win over env vars; `SSM_ENABLED=false` skips SSM). The start line must say `Starting OneX Agent 05-memory`. There is no Memory yet, so it also logs `memory_id is not set; OneX runs without memory`; that is expected until Step 3, act 2.

Optional, tickets without the real Gateway: run `python ../04-gateway/tests/fake_gateway.py` in another terminal and add `SSM_ENABLED=false ONEX_AGENT_GATEWAY_URL=http://127.0.0.1:8090/mcp` to the command above.

**2.3 Restart the OneX UI** (terminal 2). If `dev_server.py` from an earlier module still runs on port 8000, stop it (Ctrl+C) and start it again: the browser files are read from disk, but the server's own Python code is loaded once at start, and before module 05 it rejected prompts that carry `userName` (`INVALID_PAYLOAD`).

```bash
cd bedrock-agentcore/00-onex-ui && source .venv/bin/activate   # first time: python3 -m venv .venv && pip install -r requirements.txt
python dev_server.py                             # http://localhost:8000
```

**2.4 Connect the UI to the local agent.** Open <http://localhost:8000> and hard-reload (Cmd+Shift+R, Ctrl+Shift+R on Windows/Linux) so the browser does not reuse old JavaScript. **Cấu hình** → Runtime ARN `http://localhost:8080` → **Kiểm tra kết nối**. Expected:

| Check | Expected |
|---|---|
| Status line | "Kết nối thành công: OneX Agent (05-memory) …" |
| Config page | **Tên hiển thị** appears below the Runtime ARN |
| After **Tên hiển thị** = `Viet Tran` → **Lưu** | The chat header shows "Bạn: Viet Tran" |
| A chat answer | The usage bar ends with **Memory off**; the tooltip says `MEMORY_NOT_CONFIGURED` (no Memory yet) |

If the status line says `04-gateway`, port 8080 still belongs to the module 04 agent: repeat 2.1. If it says the local agent cannot be reached (`LOCAL_AGENT_UNREACHABLE`), the module 05 agent from 2.2 is not running; the UI then keeps the fields of the last successful check. If a prompt fails with "Dev server đang chạy bản cũ" (`INVALID_PAYLOAD`), repeat 2.3.

## Step 3 — Demo script

**Story.** OneX Agent reads and writes real tickets since module 04, but every session starts from zero. Viet Tran handles account and ERP tickets; each morning he tells OneX again, and when the Runtime microVM is replaced in the middle of a conversation, OneX loses the thread. Today the platform team adds AgentCore Memory: no database to run, no change to the tools.

| Act | What Viet Tran does | What it proves |
|---|---|---|
| 1. The forgetful agent | New session in the module 04 agent: "Ticket nào thuộc phần tôi phụ trách?" | Without memory, every session starts from zero |
| 2. Create the Memory | `create-memory` with one semantic strategy; wait for `ACTIVE` | Memory is a managed resource; the strategy decides what is kept |
| 3. Wire it | IAM, SSM, image, Runtime; set **Tên hiển thị** | Only the Memory ID is configuration; the agent code adds one session manager |
| 4. Short-term memory | Tell OneX his responsibilities; stop the microVM; continue the same session | The conversation lives in Memory, not in the microVM |
| 5. Long-term memory | See the extracted fact; **Phiên mới**: "Ticket nào thuộc phần tôi phụ trách?" | Context carries across sessions |
| 6. Per user, and the trust gap | Change Tên hiển thị to another name, ask again | Memory is per actor; a typed name is not an identity (→ module 06) |
| 7. Observability | Logs, usage counters, GenAI Observability | Every Memory call is visible and counted |

### Before the demo

- Module 04 is done: Runtime `onex_agent` is `READY` with the module 04 image, the Gateway works, and the OneX UI talks to it.
- Your identity can create AgentCore memories, put inline policies on `OneXAgentRuntimeRole`, and update the Runtime.
- Step 2 works: the local module 05 agent shows **Tên hiển thị** in the OneX UI. Stop the local agent before the demo if you do not need it.
- Optional, to save time on stage: do act 2 and the image build in act 3.3 beforehand. Long-term extraction only processes events created **after** the strategy is `ACTIVE`.

Run every command from `bedrock-agentcore/05-memory` in **one terminal**; later steps reuse the shell variables.

```bash
cd bedrock-agentcore/05-memory
export REGION=ap-southeast-1 AWS_REGION=ap-southeast-1
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
RUNTIME_ID=$(aws bedrock-agentcore-control list-agent-runtimes \
  --query "agentRuntimes[?agentRuntimeName=='onex_agent'].agentRuntimeId | [0]" --output text)
RUNTIME_ARN=$(aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --query agentRuntimeArn --output text)
ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentRuntimeRole

# fill: replaces the values that are set and fails if a placeholder is left
fill() {
  local args=(-e "s/\${ACCOUNT_ID}/$ACCOUNT_ID/g" -e "s/\${REGION}/$REGION/g") out
  [ -n "${MEMORY_ID:-}" ] && args+=(-e "s/\${MEMORY_ID}/$MEMORY_ID/g")
  out=$(sed "${args[@]}" "$1") || return
  if grep -q '\${' <<<"$out"; then
    echo "fill: $1 still has $(grep -o '\${[A-Z_]*}' <<<"$out" | sort -u | tr '\n' ' ')- set it first" >&2
    return 1
  fi
  printf '%s\n' "$out"
}
echo "$ACCOUNT_ID $RUNTIME_ID"
```

### Act 1 — The forgetful agent

1. In the OneX UI, **Cấu hình** → Runtime ARN = `$RUNTIME_ARN` (the Runtime still runs the module 04 image, so there is no **Tên hiển thị** field yet). Ask "Tôi phụ trách ticket tài khoản và hệ thống ERP. Ticket nào thuộc phần tôi phụ trách?". OneX lists TK-… account and ERP tickets.
2. Click **Phiên mới** and ask "Ticket nào thuộc phần tôi phụ trách?". OneX does not know: it asks which area he handles.
3. Show `_conversation: list = []` in `../04-gateway/agent.py`: the only memory is a list in the microVM.

### Act 2 — Create the Memory

Show `memory-strategy.json` first: one semantic strategy, namespace `/users/{actorId}/facts/`. AgentCore extracts facts from the conversation events into that namespace, one per user.

```bash
MEMORY_ID=$(aws bedrock-agentcore-control create-memory --name onex_agent_memory \
  --description "OneX Agent - conversations and facts per user" \
  --event-expiry-duration 30 \
  --memory-strategies file://memory-strategy.json \
  --query memory.id --output text)
aws bedrock-agentcore-control get-memory --memory-id "$MEMORY_ID" \
  --query '[memory.status, memory.strategies[].[name, type, status]]'   

echo "$MEMORY_ID"
```

Console view for the audience: **Amazon Bedrock AgentCore → Memory → onex_agent_memory**: short-term retention 30 days, strategy `OneXUserFacts` (Semantic).

Optional, rehearse with the real Memory before touching the Runtime: restart the local agent from Step 2 with the Memory ID, then use the OneX UI as in Step 2.4 (Runtime ARN `http://localhost:8080`). The usage bar now shows **Memory 0 facts** instead of **Memory off**.

```bash
ONEX_AGENT_MEMORY_ID=$MEMORY_ID AWS_REGION=ap-southeast-1 python agent.py   # terminal 1 of Step 2, in 05-memory
```

### Act 3 — Wire it

**3.1 Let the Runtime role use this Memory only.** Events and records of this Memory, and retrieval only under `/users/*/facts/` ([namespace condition keys](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/specify-long-term-memory-organization.html#memory-namespace-format)):

```bash
aws iam put-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentMemoryAccess \
  --policy-document "$(fill iam/runtime-memory-policy.json | jq -c .)"
```

**3.2 Store the Memory ID in SSM:**

```bash
aws ssm put-parameter --name /onex-agent/memory_id --type String --value "$MEMORY_ID" --overwrite
```

**3.3 Build and push the module 05 image:**

```bash
REGISTRY=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
IMAGE_URI=$REGISTRY/onex-agent:05-$(date -u +%Y%m%d%H%M%S)
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/arm64 --provenance=false -f Dockerfile -t "$IMAGE_URI" --push ..
```

**3.4 Point the Runtime at the new image** (every field again; a new Runtime version):

```bash
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 05 (Memory)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_URI\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' \
  --role-arn "$ROLE_ARN" \
  --environment-variables REGION=$REGION
aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" --query status   # READY
```

**3.5 Point the OneX UI at the Runtime and set the user.** **Cấu hình** → Runtime ARN = `$RUNTIME_ARN` (not `http://localhost:8080` from Step 2) → **Kiểm tra kết nối**. The UI pings the Runtime; because it now runs the module 05 image, **Tên hiển thị** appears (with the module 04 image it stays hidden). **Tên hiển thị** = `Viet Tran` → **Lưu** → **Kiểm tra kết nối**: module `05-memory`. The ping reply (browser dev tools, or the log) shows `memoryStatus: ACTIVE` and the strategy `OneXUserFacts`. Show `agent.py`: the only new piece in the turn is `session_manager=manager`.

### Act 4 — Short-term memory

1. Click **Phiên mới**. Say "Tôi phụ trách ticket tài khoản và hệ thống ERP." OneX confirms it will remember. The usage bar shows **Memory 0 facts** (nothing extracted yet).
2. Ask "Ticket nào thuộc phần tôi phụ trách?". OneX answers from this session's conversation.
3. Show the stored turns for this session:

   ```bash
   SESSION_ID=$(aws bedrock-agentcore list-sessions --memory-id "$MEMORY_ID" --actor-id viet-tran \
     --query 'sessionSummaries | sort_by(@, &createdAt)[-1].sessionId' --output text)
   aws bedrock-agentcore list-events --memory-id "$MEMORY_ID" --actor-id viet-tran --session-id "$SESSION_ID" \
     --query 'events[].payload[].conversational.role'
   ```

4. Replace the microVM in the middle of the conversation:

   ```bash
   aws bedrock-agentcore stop-runtime-session --agent-runtime-arn "$RUNTIME_ARN" --runtime-session-id "$SESSION_ID"
   ```

5. In the **same** UI session ask "Ticket đầu tiên trong danh sách đó ưu tiên gì?". The new microVM has a cold start, then OneX continues the conversation: it restored the turns from Memory (`memoryListEvents` in the usage tooltip). In module 04 this question would get "danh sách nào?".

### Act 5 — Long-term memory

1. About a minute after act 4 ([extraction is asynchronous](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/long-term-saving-and-retrieving-insights.html)), show what AgentCore extracted:

   ```bash
   aws bedrock-agentcore list-memory-records --memory-id "$MEMORY_ID" --namespace /users/viet-tran/facts/ \
     --query 'memoryRecordSummaries[].content.text'
   ```

   Expect a fact such as "Viet Tran phụ trách ticket tài khoản và hệ thống ERP" (wording is the strategy's own). If the list is empty, wait a little and run it again.

2. Click **Phiên mới** (new session ID, new microVM). Ask "Ticket nào thuộc phần tôi phụ trách?". OneX starts with "Theo ghi nhớ, bạn phụ trách ticket Tài khoản và hệ thống ERP" and lists the matching tickets from the Ticket App. The usage bar shows **Memory 1 fact**.
3. Ask "Nhận xử lý TK-0000NN giúp tôi" with an account ticket. If he gave OneX his email in an earlier session, OneX uses it as resolver in the preview; otherwise it asks for the email, and remembers it for next time.

### Act 6 — Per user, and the trust gap

1. **Cấu hình** → Tên hiển thị = `Thu Dao` → **Lưu** → **Phiên mới**. Ask "Ticket nào thuộc phần tôi phụ trách?". OneX does not know Thu's area: memories are per `actorId` (`thu-dao`).
2. Switch back to `Viet Tran`. OneX knows him again. Point out what just happened: **anyone** can type "Viet Tran" and read his memories. The name is a label, not an identity. Module 06 signs the user in with Cognito and uses the verified user ID as `actorId`.
3. Optional: remove Thu's test memories with `delete-memory-record` (see Teardown).

### Act 7 — Observability

1. **Logs.** CloudWatch → `/aws/bedrock-agentcore/runtimes/<runtime-id>-DEFAULT`. The start line shows `memory_id=onex_agent_memory-… source={… 'memory_id': 'ssm'}`; each prompt logs `Memory session actor=viet-tran session=…`, `Retrieved 1 customer context items`, `Flushed 1 message events`, and the `Usage …` line with the memory counters.

   ```bash
   aws logs filter-log-events --log-group-name "/aws/bedrock-agentcore/runtimes/${RUNTIME_ID}-DEFAULT" \
     --filter-pattern '"memoryFactsUsed"' --query 'events[].message' --output text | tail -3
   ```

2. **GenAI Observability.** CloudWatch → GenAI Observability → Bedrock AgentCore → `onex_agent` → the act 5 session: the model span's input starts with the `<user_context>` block.
3. **Memory metrics.** CloudWatch → Metrics → `AWS/Bedrock-AgentCore` → the Memory resource: event and retrieval counts.

## Troubleshooting

| Symptom | Check |
|---|---|
| No **Tên hiển thị** field in **Cấu hình** | The UI talks to a module 02–04 agent: **Kiểm tra kết nối** names the module. Locally, port 8080 still runs the module 04 agent (Step 2.1); deployed, the Runtime still runs the module 04 image (act 3.4). Then hard-reload the UI |
| Usage bar shows **Memory off**, tooltip `MEMORY_NOT_CONFIGURED` | `/onex-agent/memory_id` missing or not a Memory ID, or the session started before 3.2 (click **Phiên mới**) |
| `MEMORY_NO_USER` | **Tên hiển thị** is empty; set it in **Cấu hình** and save |
| `MEMORY_ACCESS_DENIED` | `OneXAgentMemoryAccess` missing or has the wrong Memory ID (3.1) |
| Ping shows `MEMORY_STRATEGY_MISSING` | The Memory was created without `memory-strategy.json`, or with another namespace. The namespace must be exactly `/users/{actorId}/facts/` |
| `list-memory-records` stays empty | The strategy was not `ACTIVE` when the events were created (only later events are processed), or extraction is still running. Repeat act 4 step 1 |
| Facts exist, but `memoryFactsUsed` is 0 | `RetrieveMemoryRecords` denied by the namespace condition (log `Failed to retrieve customer context`), or the question is unrelated to the facts (below `relevance_score` 0.2) |
| `MEMORY_WRITE_FAILED` | The answer is fine but the turn was not saved: throttling or a missing `CreateEvent` permission. The next prompt in the session will not see that turn |
| Same session forgets after `stop-runtime-session` | The UI started a new session (**Phiên mới**), or the display name changed: short-term memory is per actor **and** session |

## Teardown (resources from this module)

These commands delete resources. Deleting the Memory deletes all conversations and facts in it. The Runtime keeps working afterwards; it reports `MEMORY_NOT_FOUND` until `memory_id` is removed or replaced.

```bash
aws ssm delete-parameter --name /onex-agent/memory_id
aws iam delete-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentMemoryAccess
aws bedrock-agentcore-control delete-memory --memory-id "$MEMORY_ID"
```

To remove only one test user's facts and keep the Memory:

```bash
aws bedrock-agentcore list-memory-records --memory-id "$MEMORY_ID" --namespace /users/lan-nguyen/facts/ \
  --query 'memoryRecordSummaries[].memoryRecordId' --output text | tr '\t' '\n' | while read -r id; do
  aws bedrock-agentcore delete-memory-record --memory-id "$MEMORY_ID" --memory-record-id "$id"; done
```

In a new terminal, recover the ID with:

```bash
MEMORY_ID=$(aws bedrock-agentcore-control list-memories \
  --query "memories[?starts_with(id, 'onex_agent_memory-')].id | [0]" --output text)
```

Keep the Memory if you continue with module 06: it reuses it with verified user IDs (facts stored under display-name actors are not carried over).

Next: Module 06 — Identity (not refactored yet; see [PLAN.md](../PLAN.md)).
