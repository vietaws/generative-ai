#!/usr/bin/env python3
"""
Local stand-in for AgentCore Gateway, for rehearsing module 04 without AWS
resources for the Gateway and without touching the real Ticket App.

It serves the same four MCP tool names as the real Gateway target
(TicketApi___listTickets, ___getTicket, ___createTicket, ___updateTicket) on
http://127.0.0.1:8090/mcp, starting from the 8 demo tickets of module 01 and
applying the Ticket API rules of backend/src/domain.mjs (SLA hours, allowed
fields, priority not patchable, newest first). Writes are kept in memory and
recorded as OneX Agent (createdBy/updatedBy = onex-agent, source = agent,
channel = onex), like the real backend does for the onex-connector token.

It is an approximation for rehearsals: the real Gateway builds the tool input
schemas from ticket-api.openapi.json, so names and descriptions can differ
slightly. Run the real demo against the real Gateway.

    ./tests/fake_gateway.py                           # terminal 1 (venv active)
    SSM_ENABLED=false ONEX_AGENT_GATEWAY_URL=http://127.0.0.1:8090/mcp \\
        .venv/bin/python agent.py                     # terminal 2

The agent signs requests with SigV4 (the server ignores the signature), so
the second terminal still needs AWS credentials for Bedrock.
"""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastmcp import FastMCP
from fastmcp.exceptions import ToolError

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "01-first-agent"))
import tickets as demo  # noqa: E402  (module 01 demo data, read-only)

CATEGORIES = ("technical", "business", "account", "leave", "device")
PRIORITIES = ("low", "medium", "high")
STATUSES = ("open", "in-progress", "done")
SLA_HOURS = {"high": 4, "medium": 24, "low": 72}
PATCH_FIELDS = ("status", "resolver", "resolverNote", "category", "aiSuggestion")
EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
AGENT = "onex-agent"

mcp = FastMCP("fake-onex-gateway")
_tickets: dict[str, dict] = {t["ticketId"]: dict(t) for t in demo.list_tickets(limit=100)["items"]}
for _ticket in _tickets.values():
    _ticket.pop("isOverdue", None)
    _ticket.setdefault("source", "seed")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _computed(ticket: dict) -> dict:
    due = datetime.fromisoformat(ticket["dueAt"].replace("Z", "+00:00"))
    return {**ticket, "isOverdue": ticket["status"] != "done" and datetime.now(timezone.utc) > due}


def _fail(error: str, field: str | None = None):
    raise ToolError(json.dumps({"error": error, **({"field": field} if field else {})}))


@mcp.tool(name="TicketApi___listTickets")
def list_tickets(status: str | None = None, limit: int | None = None) -> dict:
    """List tickets, newest first. Optional status (open, in-progress, done) and limit (1-100)."""
    if status is not None and status not in STATUSES:
        _fail("INVALID_ENUM", "status")
    if limit is not None and not 1 <= limit <= 100:
        _fail("INVALID_LIMIT", "limit")
    items = sorted(_tickets.values(), key=lambda t: t["createdAt"], reverse=True)
    if status:
        items = [t for t in items if t["status"] == status]
    return {"items": [_computed(t) for t in items[:limit]]}


@mcp.tool(name="TicketApi___getTicket")
def get_ticket(id: str) -> dict:  # noqa: A002 - same parameter name as the API path
    """Get one ticket by ID, for example TK-000003."""
    ticket = _tickets.get(id)
    if ticket is None:
        _fail("NOT_FOUND")
    return _computed(ticket)


@mcp.tool(name="TicketApi___createTicket")
def create_ticket(title: str, description: str, category: str, priority: str) -> dict:
    """Create a ticket (status open). category: technical, business, account, leave, device. priority: low, medium, high."""
    for field, value, limit in (("title", title, 200), ("description", description, 5000)):
        if not value.strip():
            _fail("REQUIRED", field)
        if len(value.strip()) > limit:
            _fail("TOO_LONG", field)
    if category not in CATEGORIES:
        _fail("INVALID_ENUM", "category")
    if priority not in PRIORITIES:
        _fail("INVALID_ENUM", "priority")
    now = _now()
    due = datetime.fromisoformat(now.replace("Z", "+00:00")) + timedelta(hours=SLA_HOURS[priority])
    ticket_id = f"TK-{len(_tickets) + 1:06d}"
    _tickets[ticket_id] = {
        "ticketId": ticket_id, "title": title.strip(), "description": description.strip(),
        "category": category, "priority": priority, "status": "open",
        "createdAt": now, "updatedAt": now,
        "dueAt": due.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "createdBy": AGENT, "updatedBy": AGENT, "resolver": "", "resolverNote": "",
        "aiSuggestion": "", "source": "agent", "channel": "onex",
    }
    return _computed(_tickets[ticket_id])


@mcp.tool(name="TicketApi___updateTicket")
def update_ticket(id: str, status: str | None = None, resolver: str | None = None,  # noqa: A002
                  resolverNote: str | None = None, category: str | None = None,  # noqa: N803
                  aiSuggestion: str | None = None, priority: str | None = None) -> dict:  # noqa: N803
    """Update status, resolver, resolverNote, category or aiSuggestion. priority cannot be changed."""
    if priority is not None:
        _fail("UNKNOWN_FIELD", "priority")
    patch = {k: v for k, v in {"status": status, "resolver": resolver, "resolverNote": resolverNote,
                               "category": category, "aiSuggestion": aiSuggestion}.items() if v is not None}
    if not patch:
        _fail("EMPTY_PATCH")
    if "status" in patch and patch["status"] not in STATUSES:
        _fail("INVALID_ENUM", "status")
    if "category" in patch and patch["category"] not in CATEGORIES:
        _fail("INVALID_ENUM", "category")
    if patch.get("resolver") and not EMAIL.match(patch["resolver"]):
        _fail("INVALID_EMAIL", "resolver")
    ticket = _tickets.get(id)
    if ticket is None:
        _fail("NOT_FOUND")
    now = _now()
    was_done = ticket["status"] == "done"
    ticket.update(patch, updatedAt=now, updatedBy=AGENT, updatedChannel="onex")
    if ticket["status"] == "done" and not was_done:
        ticket["resolvedAt"] = now
    elif ticket["status"] != "done":
        ticket.pop("resolvedAt", None)
    return _computed(ticket)


if __name__ == "__main__":
    print(f"Fake Gateway with {len(_tickets)} tickets on http://127.0.0.1:8090/mcp")
    mcp.run(transport="http", host="127.0.0.1", port=8090, path="/mcp", show_banner=False)
