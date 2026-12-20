"""
OneX Agent - Module 02: the same agent on Amazon Bedrock AgentCore Runtime

The tools, the hardcoded tickets and the system prompt are the same as in
module 01. Two things change:

  1. A BedrockAgentCoreApp entrypoint replaces the CLI loop. AgentCore Runtime
     calls it on POST /invocations (port 8080) for every request.
  2. Configuration (the model ID) comes from SSM Parameter Store under
     /onex-agent/ at container start (see config.py).

Each Runtime session runs in its own microVM, so the module-level agent keeps
the conversation of exactly one session. A new session ID starts a fresh
conversation in a fresh microVM.

Request payload:   {"prompt": "Có ticket nào quá hạn không?"}
                   {"action": "ping"}            (no model call; used by the UI)
Response payload:  {"result": "...", "usage": {inputTokens, outputTokens,
                    latencyMs, costUsd, modelId, ...}}  or  {"error": "..."}

Model IDs and token prices come from shared/models.json via onex_usage.py
(copied next to agent.py in the container image).
"""

from __future__ import annotations

import logging
import sys
from pathlib import Path

from bedrock_agentcore.runtime import BedrockAgentCoreApp
from strands import Agent, tool
from strands.models import BedrockModel

# Local runs import ../shared; in the container onex_usage.py sits next to agent.py.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "shared"))

import tickets as ticket_data  # noqa: E402
from config import load_config  # noqa: E402
from onex_usage import model_info, run_with_usage  # noqa: E402

MODULE = "02-runtime"
MAX_PROMPT_CHARS = 4000

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-7s  %(name)s - %(message)s",
)
logging.getLogger("strands").setLevel(logging.WARNING)
logging.getLogger("botocore").setLevel(logging.WARNING)
logger = logging.getLogger("onex")

cfg = load_config()
logger.info("Starting OneX Agent %s: region=%s model_id=%s source=%s",
            MODULE, cfg.region, cfg.model_id, cfg.source)


# ── Tools (same as module 01) ────────────────────────────────────────────────

@tool
def list_tickets(
    status: str | None = None,
    category: str | None = None,
    priority: str | None = None,
    overdue_only: bool = False,
    limit: int = 20,
) -> dict:
    """
    List tickets, newest first, with optional filters.

    Use this for questions such as "which tickets are open?", "any overdue
    tickets?", "show high-priority device tickets".

    Args:
        status: "open", "in-progress" or "done". Omit for all statuses.
        category: "technical", "business", "account", "leave" or "device".
        priority: "low", "medium" or "high".
        overdue_only: true to return only overdue tickets.
        limit: maximum number of tickets, 1-100 (default 20).

    Returns:
        {"now": ISO time, "items": [ticket...], "count": n} or {"error": ...}.
        Each ticket includes dueAt and the computed isOverdue flag.
    """
    logger.info(
        "🔧 list_tickets(status=%r, category=%r, priority=%r, overdue_only=%r, limit=%r)",
        status, category, priority, overdue_only, limit,
    )
    result = ticket_data.list_tickets(status, category, priority, overdue_only, limit)
    return {"now": ticket_data.queue_summary()["now"], **result}


@tool
def get_ticket(ticket_id: str) -> dict:
    """
    Get the full details of one ticket by its ID, for example "TK-000003".

    Use this when the user names a specific ticket and asks about its status,
    owner (resolver), notes, deadline (dueAt) or whether it is overdue.

    Args:
        ticket_id: The ticket ID, e.g. "TK-000003". "tk-3" is also accepted.

    Returns:
        The ticket with isOverdue, or {"error": "NOT_FOUND"}.
    """
    logger.info("🔧 get_ticket(ticket_id=%r)", ticket_id)
    return ticket_data.get_ticket(ticket_id)


@tool
def get_queue_summary() -> dict:
    """
    Summarize the whole ticket queue: counts by status, category and priority,
    and the IDs of overdue tickets.

    Use this for overview questions such as "how is the queue today?".

    Returns:
        {"now", "total", "byStatus", "byCategory", "byPriority",
         "overdueCount", "overdueTicketIds"}
    """
    logger.info("🔧 get_queue_summary()")
    return ticket_data.queue_summary()


TOOLS = [list_tickets, get_ticket, get_queue_summary]


# ── System prompt (same as module 01) ────────────────────────────────────────

SYSTEM_PROMPT = """You are OneX Agent, the AI ticket assistant for an agriculture and food \
manufacturing company in Vietnam. Staff ask you about tickets in the company's Ticket App.

## Language
- Always answer in Vietnamese, even if the question is in English.
- Use Vietnamese labels for values:
  - status: open = Mở, in-progress = Đang xử lý, done = Hoàn thành
  - priority: low = Thấp, medium = Trung bình, high = Cao
  - category: technical = Kỹ thuật, business = Kinh doanh, account = Tài khoản, \
leave = Nghỉ phép, device = Yêu cầu thiết bị
- Always show ticket IDs exactly as returned (e.g. TK-000003).
- Tool times are UTC. Show times in Vietnam time (UTC+7), format HH:mm dd/MM/yyyy.

## Tools
- Use get_queue_summary for an overview, list_tickets for filtered lists, get_ticket for one ticket.
- For "quá hạn" (overdue) questions, call list_tickets with overdue_only=true.
- Never invent tickets, people, notes or times. Only report what the tools return.
- If a ticket is not found, say so and suggest checking the ID.
- You are read-only in this version. If asked to create, update, assign or close a ticket, \
explain that this is not available yet and that the user should use the Ticket App.

## Quy tắc ticket (business rules)
- SLA theo độ ưu tiên: Cao = 4 giờ, Trung bình = 24 giờ, Thấp = 72 giờ, tính từ createdAt \
(giờ đồng hồ liên tục, kể cả đêm và cuối tuần). dueAt = createdAt + SLA.
- Ticket quá hạn khi trạng thái chưa phải Hoàn thành và thời điểm hiện tại đã vượt dueAt. \
Ticket Hoàn thành không bao giờ quá hạn. Dùng giá trị isOverdue từ công cụ, không tự tính lại.
- Độ ưu tiên không thể thay đổi qua API; chỉ được đề xuất, kèm lý do.
- Ưu tiên Cao: nguy cơ an toàn thực phẩm, sự cố chuỗi lạnh, rủi ro an toàn nghiêm trọng \
hoặc sự cố ảnh hưởng rộng. Ticket Cao đã quá hạn cần được báo cáo leo thang (escalate) ngay \
cho trưởng bộ phận phụ trách.
- Không đánh dấu Hoàn thành chỉ để ticket biến khỏi danh sách quá hạn.

## Style
- Be concise and friendly. Lead with the answer.
- For lists, use one line per ticket: ID, title, priority, status, and overdue state.
"""

# callback_handler=None: no token streaming to stdout, so CloudWatch logs stay readable.
agent = Agent(
    model=BedrockModel(model_id=cfg.model_id, region_name=cfg.region),
    system_prompt=SYSTEM_PROMPT,
    tools=TOOLS,
    callback_handler=None,
)


# ── AgentCore Runtime entrypoint ─────────────────────────────────────────────

app = BedrockAgentCoreApp()


@app.entrypoint
def invoke(payload: dict, context) -> dict:
    """Called by AgentCore Runtime for every invocation."""
    session_id = getattr(context, "session_id", None)

    if not isinstance(payload, dict):
        return {"error": "Payload must be a JSON object"}

    if payload.get("action") == "ping":
        info = model_info(cfg.model_id) or {}
        return {"result": "pong", "agent": "OneX Agent", "module": MODULE,
                "modelId": cfg.model_id, "modelName": info.get("name"), "sessionId": session_id}

    prompt = payload.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        return {"error": "'prompt' must be a non-empty string"}
    if len(prompt) > MAX_PROMPT_CHARS:
        return {"error": f"'prompt' must be at most {MAX_PROMPT_CHARS} characters"}

    logger.info("Invocation session=%s prompt_chars=%d", session_id, len(prompt))
    result, usage = run_with_usage(agent, prompt.strip(), cfg.model_id)
    logger.info("Usage session=%s %s", session_id, usage.to_dict())
    return {"result": str(result).strip(), "usage": usage.to_dict()}


if __name__ == "__main__":
    app.run()
