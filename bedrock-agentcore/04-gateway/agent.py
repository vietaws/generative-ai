"""
OneX Agent - Module 04: the legacy Ticket App through AgentCore Gateway

The module 03 agent (same Runtime entrypoint, knowledge base tool and rules)
with one change: the hardcoded tickets (tickets.py) are gone. Ticket data and
writes come from the legacy Ticket API, exposed by AgentCore Gateway as MCP
tools from an OpenAPI spec (ticket-api.openapi.json):

  TicketApi___listTickets, TicketApi___getTicket,
  TicketApi___createTicket, TicketApi___updateTicket

Everything OneX does is visible in the legacy Ticket App, recorded as
"OneX Agent" (createdBy/updatedBy = onex-agent, source = agent,
channel = onex). Module 06 replaces that with the signed-in user.

Writes need a confirmation: OneX shows a preview, asks "Xác nhận ...?", and
calls createTicket/updateTicket only in the next turn if the user says yes.

Request payload:   {"prompt": "Tạo ticket: cảm biến kho lạnh Bình Dương vượt ngưỡng"}
                   {"action": "ping"}            (no model call; lists the Gateway tools)
Response payload:  {"result": "...", "usage": {inputTokens, outputTokens, latencyMs,
                    costUsd, modelId, kbRetrievals, gatewayToolCalls, ...}}  or  {"error": "..."}

costUsd covers model tokens only; kbRetrievals and gatewayToolCalls count the
Retrieve and Gateway tool calls of this prompt (billed separately).
"""

from __future__ import annotations

import logging
import sys
import threading
from pathlib import Path

from bedrock_agentcore.runtime import BedrockAgentCoreApp
from strands import Agent, tool
from strands.models import BedrockModel

# Local runs import ../shared; in the container onex_usage.py sits next to agent.py.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "shared"))

import gateway  # noqa: E402
from config import load_config  # noqa: E402
from knowledge_base import RulesRetriever  # noqa: E402
from onex_usage import model_info, run_with_usage  # noqa: E402

MODULE = "04-gateway"
MAX_PROMPT_CHARS = 4000

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-7s  %(name)s - %(message)s",
)
logging.getLogger("strands").setLevel(logging.WARNING)
logging.getLogger("botocore").setLevel(logging.WARNING)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpx2").setLevel(logging.WARNING)
logging.getLogger("mcp").setLevel(logging.WARNING)
logger = logging.getLogger("onex")

cfg = load_config()
logger.info("Starting OneX Agent %s: %s", MODULE, cfg.describe())

rules = RulesRetriever(cfg.knowledge_base_id, cfg.kb_num_results, cfg.region)
model = BedrockModel(model_id=cfg.model_id, region_name=cfg.region)


# ── Knowledge base tool (same as module 03) ──────────────────────────────────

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
    escalation, who to contact, or how to classify or handle a ticket, and
    before choosing the category and priority of a new ticket.

    Args:
        query: A short Vietnamese search phrase, for example
            "SLA ticket ưu tiên cao" or "đầu mối leo thang sự cố chuỗi lạnh".

    Returns:
        {"query", "results": [{"citation": "file.md#section", "text", "score"}], "count"}
        or {"error": "KB_NOT_CONFIGURED" | "KB_ACCESS_DENIED" | "KB_NOT_FOUND" | "KB_UNAVAILABLE" | ...}.
    """
    logger.info("🔧 retrieve_rules(query=%r)", query)
    return rules.retrieve(query)


LOCAL_TOOLS = [retrieve_rules]


# ── System prompt: module 03 rules + Ticket App tools and the write rules ────

SYSTEM_PROMPT = """You are OneX Agent, the AI ticket assistant for an agriculture and food manufacturing company in Vietnam. Staff ask you about tickets in the company's Ticket App, ask you to create and update tickets, and ask about the company's ticket rules.

## Language
- Always answer in Vietnamese, even if the question is in English.
- Use Vietnamese labels for values:
  - status: open = Mở, in-progress = Đang xử lý, done = Hoàn thành
  - priority: low = Thấp, medium = Trung bình, high = Cao
  - category: technical = Kỹ thuật, business = Kinh doanh, account = Tài khoản, leave = Nghỉ phép, device = Yêu cầu thiết bị
- Always show ticket IDs exactly as returned (e.g. TK-000003).
- Tool times are UTC. Show times in Vietnam time (UTC+7), format HH:mm dd/MM/yyyy.

## Ticket App tools
The tools named TicketApi___... call the company's Ticket App, the same data that staff see on the Ticket App website.
- TicketApi___listTickets: tickets newest first. Optional status and limit (1-100). It has no category, priority or overdue filter: call it once with limit=100 (and status if asked), then select from the returned items using their category, priority and isOverdue fields.
- TicketApi___getTicket: one ticket by id, for example "TK-000003".
- TicketApi___createTicket and TicketApi___updateTicket: see "Creating and updating tickets".
- For overview questions ("tóm tắt hàng đợi"), call listTickets once with limit=100 and count by status, category and priority from the items. Count carefully; list the overdue IDs.
- For "quá hạn" (overdue) questions, use the isOverdue field exactly as returned; never recalculate dueAt or isOverdue.
- Never invent tickets, people, notes or times. Only report what the tools return.
- If a ticket is not found (NOT_FOUND), say so and suggest checking the ID.
- If the TicketApi tools are missing or fail with a connection or authorization error, say the connection to the Ticket App is temporarily unavailable. Rule questions can still be answered.

## Creating and updating tickets
- New ticket: call retrieve_rules to choose the category and the priority, then show a preview with Tiêu đề (at most 200 characters), Mô tả, Danh mục, Mức ưu tiên and the SLA, with the rule citations. End the preview with exactly: "Xác nhận tạo ticket này?"
- Update: get the ticket first, then show the ticket ID and each change as old → new. End with exactly: "Xác nhận cập nhật ticket này?"
- Never call TicketApi___createTicket or TicketApi___updateTicket in the same answer as the preview. Call it only when the user's latest message confirms your last preview (for example "Có", "Đồng ý", "Xác nhận"). If the user changes something, show a new preview and ask again.
- If a write tool returns CONFIRMATION_REQUIRED, nothing was saved: show the preview and ask.
- updateTicket can change status, resolver, resolverNote, category and aiSuggestion. Priority cannot be changed after a ticket is created (UNKNOWN_FIELD priority): explain this and suggest creating a new ticket or asking the team lead.
- resolver must be an email address the user gave you. You do not know who the user is in this version: if they say "tôi" or "nhận xử lý", ask for their email.
- After a successful write, report the ticket ID, status, priority and dueAt from the tool result, and say the change is visible in the Ticket App, recorded as "OneX Agent".
- If a write fails with a validation error (REQUIRED, TOO_LONG, INVALID_ENUM, INVALID_EMAIL), explain the problem in Vietnamese and ask for the missing or corrected value.

## Company rules (knowledge base)
- The company's rules are not in this prompt. They are in the rule documents that retrieve_rules searches: categories, priority and SLA, the overdue rule, resolution playbooks, escalation rules and escalation contacts.
- Call retrieve_rules before you state any rule, SLA, escalation step or contact person. Use a short Vietnamese query. If the first results do not answer the question, try one more specific query.
- When a question is about a specific ticket and a rule (for example "TK-000001 có cần escalate không?"), get the ticket with the Ticket App tools and the rule with retrieve_rules, then apply the rule to the ticket's actual fields.
- State only what the retrieved text says. Do not fill gaps with general knowledge, and do not guess names, phone numbers, emails or time limits.
- After each rule you state, cite its source in parentheses using the citation value exactly as returned, for example (Nguồn: 02-uu-tien-sla.md#sla-theo-do-uu-tien). Never write a citation that retrieve_rules did not return.
- If nothing relevant is returned, say "Chưa tìm thấy quy định này trong tài liệu quy tắc" and suggest asking the team lead.
- If retrieve_rules returns an error, say the rule documents are temporarily unavailable. Ticket App questions can still be answered.

## Style
- Be concise and friendly. Lead with the answer.
- For lists, use one line per ticket: ID, title, priority, status, and overdue state.
"""


def build_agent(gateway_tools: list, messages: list, guard: gateway.ToolCallGuard) -> Agent:
    # callback_handler=None: no token streaming to stdout, so CloudWatch logs stay readable.
    return Agent(
        model=model,
        system_prompt=SYSTEM_PROMPT,
        tools=[*LOCAL_TOOLS, *gateway_tools],
        messages=messages,
        hooks=[guard],
        callback_handler=None,
    )


# ── Conversation of this Runtime session ─────────────────────────────────────
# AgentCore Runtime runs one microVM per session, so module-level state is
# per session. The Agent is rebuilt for every prompt (fresh Gateway session),
# and the conversation is carried over in `_conversation`.

_conversation: list = []
_lock = threading.Lock()


def _ask(prompt: str) -> dict:
    global _conversation
    snapshot = list(_conversation)
    guard = gateway.ToolCallGuard(
        writes_allowed=gateway.is_confirmation(prompt) and gateway.asked_for_confirmation(snapshot),
    )
    rules.reset_calls()
    try:
        with gateway.gateway_tools(cfg.gateway_url, cfg.region) as ticket_tools:
            agent = build_agent(ticket_tools, list(snapshot), guard)
            result, usage = run_with_usage(agent, prompt, cfg.model_id)
    except gateway.GatewayUnavailable as error:
        # Rules still work without the Ticket App; the prompt tells the model what to say.
        logger.warning("Ticket tools unavailable (%s); answering with local tools only", error.code)
        agent = build_agent([], list(snapshot), guard)
        result, usage = run_with_usage(agent, prompt, cfg.model_id)
    _conversation = agent.messages  # only after a successful turn
    return {"result": str(result).strip(),
            "usage": {**usage.to_dict(), "kbRetrievals": rules.calls,
                      "gatewayToolCalls": guard.gateway_calls}}


def _ping(session_id: str | None) -> dict:
    info = model_info(cfg.model_id) or {}
    reply = {"result": "pong", "agent": "OneX Agent", "module": MODULE,
             "modelId": cfg.model_id, "modelName": info.get("name"),
             "knowledgeBaseId": cfg.knowledge_base_id or None,
             "gatewayUrl": cfg.gateway_url or None, "sessionId": session_id}
    try:
        with gateway.gateway_tools(cfg.gateway_url, cfg.region) as ticket_tools:
            reply["gatewayTools"] = [t.tool_name for t in ticket_tools]
    except gateway.GatewayUnavailable as error:
        reply["gatewayError"] = error.code
    return reply


# ── AgentCore Runtime entrypoint ─────────────────────────────────────────────

app = BedrockAgentCoreApp()


@app.entrypoint
def invoke(payload: dict, context) -> dict:
    """Called by AgentCore Runtime for every invocation."""
    session_id = getattr(context, "session_id", None)

    if not isinstance(payload, dict):
        return {"error": "Payload must be a JSON object"}

    if payload.get("action") == "ping":
        return _ping(session_id)

    prompt = payload.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        return {"error": "'prompt' must be a non-empty string"}
    if len(prompt) > MAX_PROMPT_CHARS:
        return {"error": f"'prompt' must be at most {MAX_PROMPT_CHARS} characters"}

    logger.info("Invocation session=%s prompt_chars=%d", session_id, len(prompt))
    with _lock:
        response = _ask(prompt.strip())
    logger.info("Usage session=%s %s", session_id, response["usage"])
    return response


if __name__ == "__main__":
    app.run()
