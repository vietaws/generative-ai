"""
OneX Agent - Module 04: Ticket App tools from AgentCore Gateway.

The legacy Ticket API is a Gateway target ("TicketApi") built from the OpenAPI
spec in ticket-api.openapi.json. The Gateway turns each operationId into an MCP
tool named <target>___<operationId>, for example TicketApi___createTicket
(https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-tool-naming.html).

  Runtime --SigV4 (Runtime role)--> Gateway --M2M OAuth token--> Ticket API

Inbound, the Gateway uses IAM: the Runtime role signs the MCP connection with
SigV4 (mcp-proxy-for-aws). Outbound, the Gateway gets a client credentials
token for the Cognito client onex-connector from AgentCore Identity and calls
the Ticket API with it. The agent never sees that token or the client secret.

This module also holds the write guard: createTicket and updateTicket run only
in the turn right after OneX showed a preview ending with "Xác nhận ...?" and
the user answered yes. The guard lives in the agent, so it is a safety net,
not a security boundary; module 07 adds Cedar policies on the Gateway.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterator
from contextlib import contextmanager

from strands.hooks import BeforeToolCallEvent, HookProvider, HookRegistry

logger = logging.getLogger("onex.gateway")

TARGET_NAME = "TicketApi"
TOOL_PREFIX = f"{TARGET_NAME}___"
WRITE_TOOLS = frozenset({f"{TOOL_PREFIX}createTicket", f"{TOOL_PREFIX}updateTicket"})
STARTUP_TIMEOUT_SECONDS = 30

CONFIRMATION_REQUIRED = (
    "CONFIRMATION_REQUIRED: nothing was written. Show the user a preview of the change "
    "and end with 'Xác nhận tạo ticket này?' or 'Xác nhận cập nhật ticket này?'. "
    "Call the write tool only after the user confirms in their next message."
)

_AFFIRMATIVE = re.compile(
    r"^\s*(có|co|ok|okay|oke|yes|đồng ý|dong y|xác nhận|xac nhan|đúng|được|duoc|"
    r"ừ|chắc chắn|chac chan|tạo đi|tao di|cập nhật đi|cap nhat di|làm đi|lam di)\b",
    re.IGNORECASE,
)
_NEGATIVE = re.compile(r"\b(không|khong|đừng|dung lai|dừng|hủy|huy|chưa|chua|no|cancel)\b",
                       re.IGNORECASE)
_ASKED = "xác nhận"


class GatewayUnavailable(Exception):
    """The Gateway is not configured or cannot be reached; ticket tools are missing."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _mcp_client(url: str, region: str):
    # Imported here so tests and the ping path without a Gateway need no network stack.
    from mcp_proxy_for_aws.client import aws_iam_streamablehttp_client
    from strands.tools.mcp import MCPClient

    return MCPClient(
        lambda: aws_iam_streamablehttp_client(
            endpoint=url, aws_service="bedrock-agentcore", aws_region=region,
        ),
        startup_timeout=STARTUP_TIMEOUT_SECONDS,
    )


def _list_ticket_tools(client) -> list:
    tools, token = [], None
    while True:
        page = client.list_tools_sync(token)
        tools.extend(tool for tool in page if tool.tool_name.startswith(TOOL_PREFIX))
        token = getattr(page, "pagination_token", None)
        if not token:
            return tools


@contextmanager
def gateway_tools(url: str, region: str, client_factory=_mcp_client) -> Iterator[list]:
    """Open one MCP session to the Gateway and yield its TicketApi___ tools.

    A new session per prompt keeps each call short and avoids reusing a
    session the Gateway has already closed. Only TicketApi___ tools are
    passed to the model, so tools from other targets never reach it.
    """
    if not url:
        raise GatewayUnavailable("GATEWAY_NOT_CONFIGURED")
    client = client_factory(url, region)
    try:
        client.start()
        tools = _list_ticket_tools(client)
    except Exception as error:  # noqa: BLE001 - any connection failure means "no ticket tools"
        logger.error("Gateway connection failed: %s", type(error).__name__)
        _stop(client)
        raise GatewayUnavailable("GATEWAY_UNAVAILABLE") from error
    logger.info("Gateway tools: %s", [tool.tool_name for tool in tools])
    try:
        yield tools
    finally:
        _stop(client)


def _stop(client) -> None:
    try:
        client.stop(None, None, None)
    except Exception as error:  # noqa: BLE001
        logger.warning("Gateway session close failed: %s", type(error).__name__)


# ── write confirmation ───────────────────────────────────────────────────────

def is_confirmation(prompt: str) -> bool:
    """'Có', 'Đồng ý, tạo đi', 'OK' -> True; 'Không', 'Có nhưng chưa tạo' -> False."""
    text = (prompt or "").strip()
    return bool(_AFFIRMATIVE.match(text)) and not _NEGATIVE.search(text)


def _text(message: dict) -> str:
    return " ".join(block.get("text", "") for block in message.get("content", [])
                    if isinstance(block, dict))


def asked_for_confirmation(messages: list) -> bool:
    """True when OneX's last answer asked the user to confirm a write."""
    for message in reversed(messages):
        if message.get("role") == "assistant":
            return _ASKED in _text(message).lower()
    return False


class ToolCallGuard(HookProvider):
    """Blocks unconfirmed writes and counts the Gateway tool calls of one prompt."""

    def __init__(self, writes_allowed: bool):
        self.writes_allowed = writes_allowed
        self.gateway_calls = 0
        self.blocked_writes = 0

    def register_hooks(self, registry: HookRegistry, **kwargs) -> None:
        registry.add_callback(BeforeToolCallEvent, self.before_tool_call)

    def before_tool_call(self, event: BeforeToolCallEvent) -> None:
        name = event.tool_use.get("name", "")
        if name in WRITE_TOOLS and not self.writes_allowed:
            event.cancel_tool = CONFIRMATION_REQUIRED
            self.blocked_writes += 1
            logger.info("🛑 %s blocked: no confirmation in this turn", name)
            return
        if name.startswith(TOOL_PREFIX):
            self.gateway_calls += 1
            logger.info("🔧 %s(%s)", name, sorted((event.tool_use.get("input") or {}).keys()))
