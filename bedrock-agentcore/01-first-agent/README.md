# Module 01 — Your first agent

Viet Tran, a Junior Cloud Engineer, wants to ask about tickets in Vietnamese instead of clicking through the legacy Ticket App. In this module you build the first version of **OneX Agent** and run it on your laptop. Nothing is deployed; the only network call is to Amazon Bedrock for the model.

An agent is three things wired together in a loop:

1. **A model**: Amazon Ergo 1.0 on Amazon Bedrock by default, the reasoning engine.
2. **A system prompt**: OneX Agent's role, language rules and ticket rules.
3. **Tools**: Python functions the model can call to read ticket data.

The [Strands Agents](https://strandsagents.com/) SDK runs the loop: the model decides whether to call a tool, Strands runs it and feeds the result back, until the model has a final answer.

## What is in this folder

```text
01-first-agent/
├── agent.py           # tools + system prompt + Agent + CLI chat loop
├── tickets.py         # 8 hardcoded tickets and read-only queries
├── requirements.txt   # strands-agents, boto3
├── requirements-dev.txt
└── tests/             # pytest: SLA/overdue rules, filters, tool registration, CLI indicator
```

The model ID and its token prices come from [`../shared/models.json`](../shared/models.json), the one catalog every module uses (see [PLAN.md §4](../PLAN.md#4-conventions)).

`tickets.py` uses the same field names and rules as the legacy Ticket API (`backend/src/domain.mjs`):

| Rule | Value |
|---|---|
| Ticket ID | `TK-000001` |
| Categories | `technical`, `business`, `account`, `leave`, `device` |
| Statuses | `open`, `in-progress`, `done` |
| SLA (`dueAt = createdAt + SLA`) | `high` 4 h, `medium` 24 h, `low` 72 h |
| Overdue | status is not `done` and now > `dueAt` |

Timestamps are relative to when the program starts, so the same tickets are overdue in every run:

| Ticket | Title (short) | Priority | Status | Overdue |
|---|---|---|---|---|
| TK-000001 | Kho lạnh Bình Dương mất nhiệt độ | high | in-progress | yes |
| TK-000002 | Cấp quyền ERP cho nhân viên mới | medium | open | no |
| TK-000003 | Truy xuất nguồn gốc chậm | medium | in-progress | yes |
| TK-000004 | So sánh báo giá bao bì | low | open | no |
| TK-000005 | Nghỉ phép năm phòng QA/QC | low | done | no |
| TK-000006 | Bảo trì máy in nhãn Cần Thơ | medium | open | yes |
| TK-000007 | Khóa tài khoản WMS | high | done | no (done is never overdue) |
| TK-000008 | Tưới nhỏ giọt Tiền Giang mất áp | low | in-progress | no |

## Step 1 — Read the agent

Open [`agent.py`](agent.py). Notice three parts:

- **Tools.** `list_tickets`, `get_ticket` and `get_queue_summary` are decorated with `@tool`. Their docstrings are sent to the model and decide when it calls each tool, so they are part of the prompt.
- **System prompt.** Instructions are in English, the business rules are in Vietnamese, and the agent must always answer in Vietnamese. The rules are just text here; module 03 moves them to a Knowledge Base and module 07 enforces the critical ones with Policy.
- **The agent.** A model, a prompt and a list of tools:

  ```python
  Agent(model=BedrockModel(model_id=MODEL_ID, region_name=REGION),
        system_prompt=SYSTEM_PROMPT,
        tools=[list_tickets, get_ticket, get_queue_summary])
  ```

The agent is **read-only**. Asked to create or close a ticket, it explains that this isn't available yet; module 04 adds write tools through Gateway.

## Step 2 — Run it

Prerequisites: Python 3.10+, AWS credentials (for example `AWS_PROFILE`) allowed to call `bedrock:InvokeModel` in `ap-southeast-1`.

```bash
cd bedrock-agentcore/01-first-agent
python3 -m venv .venv && source .venv/bin/activate
python -m pip install --upgrade pip
pip install --no-cache-dir -r requirements-dev.txt

export AWS_REGION=ap-southeast-1
python agent.py
```

Type a question and press Enter; type `exit` to stop.

## Step 3 — Watch the tools fire

```text
Tóm tắt hàng đợi ticket hôm nay
Có ticket nào quá hạn không?
Chi tiết TK-000003
Các ticket thiết bị đang mở
Ticket ưu tiên cao có SLA bao lâu?
Hãy đóng ticket TK-000003
```

While the model works, the CLI shows an animated status line, and each tool call is logged before the answer. After the answer, one line reports what the prompt cost:

```text
⠹ OneX đang suy nghĩ… 1.4s
INFO  onex - 🔧 list_tickets(status=None, category=None, priority=None, overdue_only=True, limit=20)
⠼ OneX đang xử lý kết quả… 0.8s
OneX › Có **3 ticket quá hạn**: …

📊 Token IN 3.134 (cache read 2.224, cache write 902) · Token OUT 813 · Latency 6.3s · Cost $0.0036
```

| Field | Meaning |
|---|---|
| Token IN | All input tokens of this prompt, across every model call in the agent loop (a tool call means at least two calls). Includes prompt-cache reads and writes (see below) |
| Token OUT | Output tokens, including the model's reasoning and tool-call requests |
| Latency | Wall-clock time of the whole turn: model calls plus tool execution |
| Cost | Estimate from `shared/models.json`: uncached input, output, cache read and cache write tokens, each at its own on-demand Global price in USD |

**Cache read / cache write** come from Amazon Bedrock **prompt caching**, at the model level, not from the agent. The cache holds the repeated start of the *prompt* (system prompt, tool definitions, earlier turns), never the answer; every answer is generated fresh.

- *Cache write*: prompt text Bedrock stored for reuse (Ergo: $1.25 per 1M tokens, kept 30 minutes).
- *Cache read*: prompt text reused from that cache instead of processed again (Ergo: $0.03 per 1M, versus $1.00 for normal input).
- Amazon Ergo 1.0 supports **implicit** caching: Bedrock does it automatically, and this app adds nothing. Claude 5.5 models cache only with **explicit** cache points in the request, which this agent doesn't add yet, so their cache counts are 0. See [Prompt caching](https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html) and the [Ergo model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html).

Counts come from Strands' metrics for the latest invocation only (`result.metrics.latest_agent_invocation.usage`), not the running conversation total. The status line and spinner are implemented by `ThinkingIndicator` and `ConsoleCallback` in `agent.py`, a Strands callback handler that reacts to `start_event_loop`, `current_tool_use` and streamed `data` events.

The SLA question is answered from the prompt without a tool call. The "đóng ticket" request is refused because the agent has no write tools.

## Step 4 — Experiment

- Change an SLA in the prompt (for example `Cao = 2 giờ`) and ask again. The answer changes, but `isOverdue` from the tool does not: the prompt and the data now disagree. Module 03 fixes this by keeping rules in one place.
- Ask about `TK-999999` to see how the agent handles a `NOT_FOUND` tool result.
- Try another model without editing code. `shared/models.json` lists the supported models with their prices:

  | Model ID | Model | Input / Output (USD per 1M tokens) |
  |---|---|---|
  | `global.amazon.ergo-1.0` (default) | Amazon Ergo 1.0 | 1.00 / 3.00 |
  | `global.anthropic.claude-haiku-5-5` | Claude Haiku 5.5 | 0.10 / 0.50 |
  | `global.anthropic.claude-sonnet-5-5` | Claude Sonnet 5.5 | 2.00 / 10.00 |
  | `global.anthropic.claude-opus-5-5` | Claude Opus 5.5 | 4.00 / 20.00 |

  ```bash
  export ONEX_AGENT_MODEL_ID=global.anthropic.claude-haiku-5-5
  python agent.py
  ```

  Compare the 📊 line for the same question across models. A model ID that is not in `shared/models.json` still runs, but "Cost" shows `N/A`. To add a model or a new version, add an entry to `shared/models.json` by hand with its prices from the [Amazon Bedrock pricing page](https://aws.amazon.com/bedrock/pricing/) for `ap-southeast-1`, Global, standard tier.

  The default `global.amazon.ergo-1.0` is a global cross-Region inference profile, so requests may be processed outside Singapore. Check [inference profile support](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html) if you have data-residency requirements.

## Tests

```bash
python -m pytest -q tests
```

## Clean up the environment

When you finish, remove everything the steps above created, so the next run starts from a clean install. Run from `bedrock-agentcore/01-first-agent`:

```bash
deactivate 2>/dev/null || true        # leave the virtual environment if it is active
rm -rf .venv                          # the virtual environment and all installed packages
find . ../shared -type d \( -name __pycache__ -o -name .pytest_cache \) -prune -exec rm -rf {} +
unset ONEX_AGENT_MODEL_ID             # back to the default model in shared/models.json
```

This module creates no AWS resources, so there is nothing to delete in your account.

Next time, start from scratch with the same commands as [Step 2](#step-2--run-it):

```bash
cd bedrock-agentcore/01-first-agent
python3 -m venv .venv && source .venv/bin/activate
python -m pip install --upgrade pip
pip install --no-cache-dir -r requirements-dev.txt   # fresh download of the pinned versions
python -m pytest -q tests                            # check the install before chatting
AWS_REGION=ap-southeast-1 python agent.py
```

`--no-cache-dir` makes pip download the pinned packages again instead of reusing its local cache. To also clear pip's cache for every project on your machine, run `pip cache purge` (optional).

## What is simulated, and which module makes it real

| In this module | Becomes | Module |
|---|---|---|
| Agent runs on your laptop | AgentCore **Runtime** | 02 |
| Rules written in the prompt | Bedrock **Knowledge Base** | 03 |
| Hardcoded, read-only tickets | AgentCore **Gateway** to the legacy Ticket API | 04 |
| Forgets everything between runs | AgentCore **Memory** | 05 |
| Anonymous user | AgentCore **Identity** (Viet Tran signs in) | 06 |
| "Never do X" rules the model may ignore | AgentCore **Policy** | 07 |
| API access only | AgentCore **Browser** operating the legacy web UI | 08 |

Next: [Module 02 — Runtime](../02-runtime/README.md). The full roadmap is in [PLAN.md](../PLAN.md).
