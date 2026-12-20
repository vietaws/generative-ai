"""
OneX Agent - Module 03: rules from a Bedrock Managed Knowledge Base

The module 02 agent (same Runtime entrypoint, ticket tools and hardcoded
tickets) with one change: the ticket rules are no longer written in the system
prompt. They live in Vietnamese Markdown documents in S3, indexed by a Bedrock
Managed Knowledge Base, and the agent looks them up with a new tool,
retrieve_rules. Every rule in an answer cites its source as file#section.

Because the rules are read on every call, editing a document and re-syncing the
knowledge base changes the next answer without rebuilding or redeploying.

Request payload:   {"prompt": "Ticket ưu tiên cao có SLA bao lâu, khi nào escalate?"}
                   {"action": "ping"}            (no model call; used by the UI)
Response payload:  {"result": "...", "usage": {inputTokens, outputTokens,
                    latencyMs, costUsd, modelId, kbRetrievals, ...}}  or  {"error": "..."}

costUsd covers model tokens only; kbRetrievals counts the Retrieve calls of
this prompt (billed separately by the knowledge base).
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
from knowledge_base import RulesRetriever  # noqa: E402
from onex_usage import model_info, run_with_usage  # noqa: E402

MODULE = "03-kb"
MAX_PROMPT_CHARS = 4000

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-7s  %(name)s - %(message)s",
)
logging.getLogger("strands").setLevel(logging.WARNING)
logging.getLogger("botocore").setLevel(logging.WARNING)
logger = logging.getLogger("onex")

cfg = load_config()
logger.info("Starting OneX Agent %s: %s", MODULE, cfg.describe())

rules = RulesRetriever(cfg.knowledge_base_id, cfg.kb_num_results, cfg.region)


# ── Knowledge base tool (new in module 03) ───────────────────────────────────

@tool
def retrieve_rules(query: str) -> dict:
    """
    Search the company's ticket rule documents (Vietnamese) and return the most
    relevant sections with their citations.

    The documents cover: ticket categories and how to classify a ticket;
    priority, SLA (dueAt) and the overdue rule; resolution playbooks per
    category and the status/note rules; escalation rules (food safety, cold
    chain, overdue high-priority tickets, account security, widespread
    incidents, repeated failures) and the escalation contacts.

    Use it before answering any question about rules, SLA, priority,
    escalation, who to contact, or how to classify or handle a ticket.

    Args:
        query: A short Vietnamese search phrase, for example
            "SLA ticket ưu tiên cao" or "đầu mối leo thang sự cố chuỗi lạnh".

    Returns:
        {"query", "results": [{"citation": "file.md#section", "text", "score"}], "count"}
        or {"error": "KB_NOT_CONFIGURED" | "KB_ACCESS_DENIED" | "KB_NOT_FOUND" | "KB_UNAVAILABLE" | ...}.
    """
    logger.info("🔧 retrieve_rules(query=%r)", query)
    return rules.retrieve(query)


# ── Ticket tools (same as modules 01 and 02) ─────────────────────────────────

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


TOOLS = [retrieve_rules, list_tickets, get_ticket, get_queue_summary]


# ── System prompt: the inline business rules are gone (they are in the KB) ───

SYSTEM_PROMPT = """You are OneX Agent, the AI ticket assistant for an agriculture and food \
manufacturing company in Vietnam. Staff ask you about tickets in the company's Ticket App \
and about the company's ticket rules.

## Language
- Always answer in Vietnamese, even if the question is in English.
- Use Vietnamese labels for values:
  - status: open = Mở, in-progress = Đang xử lý, done = Hoàn thành
  - priority: low = Thấp, medium = Trung bình, high = Cao
  - category: technical = Kỹ thuật, business = Kinh doanh, account = Tài khoản, \
leave = Nghỉ phép, device = Yêu cầu thiết bị
- Always show ticket IDs exactly as returned (e.g. TK-000003).
- Tool times are UTC. Show times in Vietnam time (UTC+7), format HH:mm dd/MM/yyyy.

## Ticket data tools
- Use get_queue_summary for an overview, list_tickets for filtered lists, get_ticket for one ticket.
- For "quá hạn" (overdue) questions, call list_tickets with overdue_only=true.
- Use dueAt and isOverdue exactly as the tools return them; never recalculate them.
- Never invent tickets, people, notes or times. Only report what the tools return.
- If a ticket is not found, say so and suggest checking the ID.
- You are read-only in this version. If asked to create, update, assign or close a ticket, \
explain that this is not available yet and that the user should use the Ticket App.

## Company rules (knowledge base)
- The company's rules are not in this prompt. They are in the rule documents that \
retrieve_rules searches: categories, priority and SLA, the overdue rule, resolution \
playbooks, escalation rules and escalation contacts.
- Call retrieve_rules before you state any rule, SLA, escalation step or contact person. \
Use a short Vietnamese query. If the first results do not answer the question, try one \
more specific query.
- When a question is about a specific ticket and a rule (for example "TK-000001 có cần \
escalate không?"), get the ticket with the ticket tools and the rule with retrieve_rules, \
then apply the rule to the ticket's actual fields.
- State only what the retrieved text says. Do not fill gaps with general knowledge, and \
do not guess names, phone numbers, emails or time limits.
- After each rule you state, cite its source in parentheses using the citation value \
exactly as returned, for example (Nguồn: 02-uu-tien-sla.md#sla-theo-do-uu-tien). \
Never write a citation that retrieve_rules did not return.
- If nothing relevant is returned, say "Chưa tìm thấy quy định này trong tài liệu quy tắc" \
and suggest asking the team lead.
- If retrieve_rules returns an error, say the rule documents are temporarily unavailable. \
Ticket data questions can still be answered.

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
                "modelId": cfg.model_id, "modelName": info.get("name"),
                "knowledgeBaseId": cfg.knowledge_base_id or None, "sessionId": session_id}

    prompt = payload.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        return {"error": "'prompt' must be a non-empty string"}
    if len(prompt) > MAX_PROMPT_CHARS:
        return {"error": f"'prompt' must be at most {MAX_PROMPT_CHARS} characters"}

    logger.info("Invocation session=%s prompt_chars=%d", session_id, len(prompt))
    rules.reset_calls()
    result, usage = run_with_usage(agent, prompt.strip(), cfg.model_id)
    report = {**usage.to_dict(), "kbRetrievals": rules.calls}
    logger.info("Usage session=%s %s", session_id, report)
    return {"result": str(result).strip(), "usage": report}


if __name__ == "__main__":
    app.run()
