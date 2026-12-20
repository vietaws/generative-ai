"""
OneX Agent - Module 07: Ticket App tools from AgentCore Gateway, as the user,
behind AgentCore Policy.

Module 07 adds PolicyTracker (bottom of this file). The Gateway now has a
Cedar policy engine attached in ENFORCE mode: every tools/call is authorized
before it reaches the Ticket API, and a denied call comes back as an error
tool result ("AuthorizeActionException - Tool Execution Denied ..."). The
tracker recognises it, replaces it with a short POLICY_DENIED instruction
for the model (with a Vietnamese reason when the policy is a known one),
refuses to send the same denied call again in this prompt, and reports the
denials to the OneX UI. The decision itself is the Gateway's: this code
only explains it. Everything else is module 06, unchanged:

Module 06: Ticket App tools from AgentCore Gateway, as the user.

  Runtime --user's access token--> Gateway --user's own Ticket App token--> Ticket API
           (inbound JWT, onex-ui)          (AgentCore Identity token vault,
                                            authorization code grant, onex-user-connector)

Module 04 signed the MCP connection with SigV4 (Runtime role) and the Gateway
called the Ticket API with one M2M token, so every ticket was "OneX Agent".
Now the Gateway's inbound authorizer is a Cognito JWT authorizer: the agent
forwards the signed-in user's access token, and the Gateway looks up that
user's own Ticket App token in the AgentCore Identity token vault.

The first time a user's tool call reaches the Gateway there is no token in
the vault. The Gateway then answers with an authorization URL (MCP URL
elicitation) instead of calling the API. ConnectionTracker catches it, in
every form the MCP client can deliver it, keeps the URL out of the model's
context, and the Runtime response carries it as "connect" so the OneX UI can
show the "Kết nối Ticket App" button. After the user consents, AgentCore
Identity redirects to the OneX UI's /connect/callback, which completes the
session binding (see agent._complete_connection).

The write guard of module 04 is unchanged: createTicket and updateTicket run
only right after a preview ending with "Xác nhận ...?" and a yes. It is a
safety net in the agent, not a security boundary; the Cedar policies on the
Gateway (07-policy/policies/) are the boundary.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Iterator
from contextlib import contextmanager
from urllib.parse import urlparse

from strands.hooks import AfterToolCallEvent, BeforeToolCallEvent, HookProvider, HookRegistry

logger = logging.getLogger("onex.gateway")

TARGET_NAME = "TicketApi"
TOOL_PREFIX = f"{TARGET_NAME}___"
WRITE_TOOLS = frozenset({f"{TOOL_PREFIX}createTicket", f"{TOOL_PREFIX}updateTicket"})
STARTUP_TIMEOUT_SECONDS = 30
# _meta key of AgentCore Gateway for the 3LO return URL of one tool call
# https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-using-auth-ex-3lo.html
CREDENTIAL_META_KEY = "aws.bedrock-agentcore.gateway/credentialProviderConfiguration"
# Authorization URLs come from AgentCore Identity: the Cognito managed login
# of the Ticket App or an AgentCore endpoint. Anything else is not shown.
CONNECT_HOST_SUFFIXES = (".amazoncognito.com", ".amazonaws.com")
MAX_CONNECT_URL = 4096

CONFIRMATION_REQUIRED = (
    "CONFIRMATION_REQUIRED: nothing was written. Show the user a preview of the change "
    "and end with 'Xác nhận tạo ticket này?' or 'Xác nhận cập nhật ticket này?'. "
    "Call the write tool only after the user confirms in their next message."
)
CONNECTION_REQUIRED = (
    "CONNECTION_REQUIRED: OneX is not connected to this user's Ticket App account yet, so "
    "nothing was read or written. Tell the user (in Vietnamese) to click the "
    "'Kết nối Ticket App' button below your answer, sign in and allow access once, "
    "then ask again. Do not call TicketApi tools again in this answer. Do not write any URL."
)

_AFFIRMATIVE = re.compile(
    r"^\s*(có|co|ok|okay|oke|yes|đồng ý|dong y|xác nhận|xac nhan|đúng|được|duoc|"
    r"ừ|chắc chắn|chac chan|tạo đi|tao di|cập nhật đi|cap nhat di|làm đi|lam di)\b",
    re.IGNORECASE,
)
_NEGATIVE = re.compile(r"\b(không|khong|đừng|dung lai|dừng|hủy|huy|chưa|chua|no|cancel)\b",
                       re.IGNORECASE)
_ASKED = "xác nhận"
_URL_RE = re.compile(r"https://[^\s\"'<>\\]+")
_ELICITATION_MARKER = "MCP Elicitation required"

# ── AgentCore Policy (module 07) ─────────────────────────────────────────────
# A tools/call denied by the policy engine comes back as an error tool result:
#   "AuthorizeActionException - Tool Execution Denied: Tool call not allowed due to
#    policy enforcement [No policy applies to the request (denied by default).]"
# https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/use-gateway-with-policy.html
POLICY_DENIED_MARKERS = ("AuthorizeActionException", "Tool Execution Denied",
                         "not allowed due to policy enforcement")
# Vietnamese reasons for the policies in 07-policy/policies/. A policy ID is
# "<name>-<10 characters>", so a reason that names a policy starts with its name.
POLICY_MESSAGES = {
    "onex_done_needs_note": "Không thể chuyển ticket sang Hoàn thành khi chưa có ghi chú xử lý (resolverNote) "
                            "trong cùng lần cập nhật.",
    "onex_read_only_user": "Tài khoản này chỉ được xem ticket qua OneX, không được tạo hoặc cập nhật ticket.",
}
DEFAULT_DENY_MESSAGE = "Không có policy nào cho phép thao tác này (mặc định từ chối)."
GENERIC_POLICY_MESSAGE = "Chính sách của công ty (AgentCore Policy) không cho phép thao tác này."
MAX_POLICY_REASON = 300
MAX_POLICY_DENIALS = 5
_REASON_RE = re.compile(r"\[([^\[\]]{1,1000})\]\s*$")
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]+")


class GatewayUnavailable(Exception):
    """The Gateway is not configured or cannot be reached; ticket tools are missing."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


# ── connection (3LO) ─────────────────────────────────────────────────────────

def valid_connect_url(raw) -> str:
    """Return the URL if it is an https authorization URL from AWS, else ''."""
    url = (raw or "").strip() if isinstance(raw, str) else ""
    if not url or len(url) > MAX_CONNECT_URL:
        return ""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or parsed.username or parsed.password:
        return ""
    return url if host.endswith(CONNECT_HOST_SUFFIXES) else ""


class ConnectionTracker:
    """Collects the authorization URL of this prompt, if the Gateway asks for one."""

    def __init__(self):
        self.url = ""
        self.message = ""

    @property
    def required(self) -> bool:
        return bool(self.url)

    def record(self, url, message="") -> bool:
        clean = valid_connect_url(url)
        if not clean:
            return False
        if not self.url:
            self.url = clean
            self.message = message if isinstance(message, str) else ""
            logger.info("🔗 Ticket App connection required for this user (authorization URL received)")
        return True

    async def elicitation_callback(self, context, params):
        """MCP client callback for elicitation/create and 2026-07-28 input requests.

        URL mode: keep the URL for the OneX UI and answer "cancel", so the tool
        call ends now instead of waiting for a browser on the Runtime. Other
        modes are declined: OneX has no form UI.
        """
        from mcp import types

        if getattr(params, "mode", None) == "url":
            self.record(getattr(params, "url", ""), getattr(params, "message", ""))
            return types.ElicitResult(action="cancel")
        return types.ElicitResult(action="decline")

    def scan_tool_result(self, result: dict) -> bool:
        """Find an authorization URL in an error tool result (-32042 or plain text)."""
        if not isinstance(result, dict) or result.get("status") != "error":
            return False
        found = False
        for block in result.get("content") or []:
            text = block.get("text", "") if isinstance(block, dict) else ""
            if not text:
                continue
            # Strands turns a -32042 URLElicitationRequiredError into
            # "MCP Elicitation required: [...] with data [{"mode": "url", "url": ...}]".
            if _ELICITATION_MARKER in text and " with data " in text:
                try:
                    items = json.loads(text.split(" with data ", 1)[1])
                except (ValueError, IndexError):
                    items = []
                for item in items if isinstance(items, list) else []:
                    if isinstance(item, dict) and item.get("mode", "url") == "url":
                        found = self.record(item.get("url"), item.get("message", "")) or found
            if not found:
                for match in _URL_RE.findall(text):
                    if "authorize" in match or "request_uri" in match:
                        found = self.record(match) or found
        return found


def return_url_meta(return_url: str) -> dict | None:
    """_meta that sends the user back to the OneX UI they are using after consent."""
    if not return_url:
        return None
    return {CREDENTIAL_META_KEY: {"oauthCredentialProvider": {"returnUrl": return_url}}}


# ── MCP session to the Gateway ───────────────────────────────────────────────

def _mcp_client(url: str, access_token: str, tracker: ConnectionTracker, return_url: str):
    # Imported here so tests and the ping path without a Gateway need no network stack.
    from strands.tools.mcp import MCPClient

    return MCPClient(
        url=url,
        headers={"Authorization": f"Bearer {access_token}"},
        elicitation_callback=tracker.elicitation_callback,
        meta=return_url_meta(return_url),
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
def gateway_tools(url: str, access_token: str, tracker: ConnectionTracker | None = None,
                  return_url: str = "", client_factory=_mcp_client) -> Iterator[list]:
    """Open one MCP session to the Gateway as the user and yield its TicketApi___ tools.

    A new session per prompt keeps each call short and avoids reusing a
    session the Gateway has already closed. Only TicketApi___ tools are
    passed to the model, so tools from other targets never reach it.
    """
    if not url:
        raise GatewayUnavailable("GATEWAY_NOT_CONFIGURED")
    if not access_token:
        raise GatewayUnavailable("GATEWAY_NO_USER")
    client = client_factory(url, access_token, tracker or ConnectionTracker(), return_url)
    try:
        client.start()
        tools = _list_ticket_tools(client)
    except Exception as error:  # noqa: BLE001 - any connection failure means "no ticket tools"
        detail = _error_detail(error)
        auth = any(word in detail for word in ("401", "403", "Authentication", "Invalid Bearer", "insufficient_scope"))
        code = "GATEWAY_UNAUTHORIZED" if auth else "GATEWAY_UNAVAILABLE"
        # The Gateway's own messages contain no tokens; they say why it refused.
        logger.error("Gateway connection failed (%s): %s", code, detail[:500])
        _stop(client)
        raise GatewayUnavailable(code) from error
    logger.info("Gateway tools: %s", [tool.tool_name for tool in tools])
    try:
        yield tools
    finally:
        _stop(client)


def _error_detail(error: BaseException) -> str:
    """'Type: message' of the error and everything it wraps (causes, exception groups)."""
    parts, seen, stack = [], set(), [error]
    while stack:
        current = stack.pop()
        if current is None or id(current) in seen:
            continue
        seen.add(id(current))
        parts.append(f"{type(current).__name__}: {current}")
        stack.extend(getattr(current, "exceptions", ()) or ())
        stack.extend([current.__cause__, current.__context__])
    return " | ".join(dict.fromkeys(parts))


def _stop(client) -> None:
    try:
        client.stop(None, None, None)
    except Exception as error:  # noqa: BLE001
        logger.warning("Gateway session close failed: %s", type(error).__name__)


# ── write confirmation (module 04) ───────────────────────────────────────────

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
    """Blocks unconfirmed writes, handles "connect first" and policy denials, counts Gateway calls of one prompt."""

    def __init__(self, writes_allowed: bool, tracker: ConnectionTracker | None = None,
                 policy: PolicyTracker | None = None):
        self.writes_allowed = writes_allowed
        self.tracker = tracker or ConnectionTracker()
        self.policy = policy or PolicyTracker()
        self.gateway_calls = 0
        self.blocked_writes = 0

    def register_hooks(self, registry: HookRegistry, **kwargs) -> None:
        registry.add_callback(BeforeToolCallEvent, self.before_tool_call)
        registry.add_callback(AfterToolCallEvent, self.after_tool_call)

    def before_tool_call(self, event: BeforeToolCallEvent) -> None:
        name = event.tool_use.get("name", "")
        arguments = event.tool_use.get("input") or {}
        if name.startswith(TOOL_PREFIX) and self.tracker.required:
            # One authorization URL per prompt is enough; more calls would only repeat it.
            event.cancel_tool = CONNECTION_REQUIRED
            return
        if name in WRITE_TOOLS and not self.writes_allowed:
            event.cancel_tool = CONFIRMATION_REQUIRED
            self.blocked_writes += 1
            logger.info("🛑 %s blocked: no confirmation in this turn", name)
            return
        if name.startswith(TOOL_PREFIX) and self.policy.already_denied(name, arguments):
            # The policy decision would be the same; do not ask the Gateway again.
            event.cancel_tool = POLICY_DENIED_AGAIN
            return
        if name.startswith(TOOL_PREFIX):
            self.gateway_calls += 1
            logger.info("🔧 %s(%s)", name, sorted(arguments.keys()))

    def after_tool_call(self, event: AfterToolCallEvent) -> None:
        name = event.tool_use.get("name", "")
        if not name.startswith(TOOL_PREFIX) or not isinstance(event.result, dict):
            return
        if event.result.get("status") != "error":
            return
        # Order matters: scan first, so a URL in this result is recorded.
        if self.tracker.scan_tool_result(event.result) or self.tracker.required:
            # The model sees only the instruction, never the authorization URL.
            event.result = {**event.result, "content": [{"text": CONNECTION_REQUIRED}]}
            return
        denial = self.policy.scan_tool_result(name, event.tool_use.get("input") or {}, event.result)
        if denial:
            event.result = {**event.result, "content": [{"text": policy_denied_text(denial)}]}


# ── AgentCore Policy denials (module 07) ─────────────────────────────────────

POLICY_DENIED_AGAIN = (
    "POLICY_DENIED: AgentCore Policy already refused this exact call in this answer, so it "
    "was not sent again and nothing was written. Explain the refusal to the user in "
    "Vietnamese; do not retry it."
)


def policy_denied_text(denial: dict) -> str:
    """What the model sees instead of the Gateway's error (no raw policy text needed)."""
    return (
        "POLICY_DENIED: the company's policy engine (AgentCore Policy on the Gateway) refused "
        f"this call, so nothing was read or written. Rule (Vietnamese): {denial['message']} "
        "Tell the user in Vietnamese that the company policy blocked it and why. Never say "
        "the change was saved. Do not call this tool again with the same input in this answer. "
        "If the rule needs a missing value (for example a resolution note when closing a "
        "ticket), ask the user for it, then show a new preview."
    )


def _call_key(name: str, arguments: dict) -> str:
    return name + json.dumps(arguments, sort_keys=True, ensure_ascii=False, default=str)


def policy_reason(text: str) -> str:
    """The bracketed reason of a denial, without control characters or links."""
    match = _REASON_RE.search(text or "")
    reason = match.group(1) if match else ""
    reason = _URL_RE.sub("", _CONTROL_RE.sub(" ", reason)).strip()
    return reason[:MAX_POLICY_REASON]


def policy_message(text: str) -> str:
    """Vietnamese explanation of a denial: known policy, default deny, or generic."""
    for name, message in POLICY_MESSAGES.items():
        if name in (text or ""):
            return message
    if "denied by default" in (text or "") or "No policy applies" in (text or ""):
        return DEFAULT_DENY_MESSAGE
    return GENERIC_POLICY_MESSAGE


def is_policy_denial(text: str) -> bool:
    return any(marker in (text or "") for marker in POLICY_DENIED_MARKERS)


class PolicyTracker:
    """Collects the AgentCore Policy denials of one prompt for the response and the logs."""

    def __init__(self):
        self.denials: list[dict] = []
        self._denied_calls: set[str] = set()

    @property
    def count(self) -> int:
        return len(self.denials)

    def already_denied(self, name: str, arguments: dict) -> bool:
        return _call_key(name, arguments) in self._denied_calls

    def scan_tool_result(self, name: str, arguments: dict, result: dict) -> dict | None:
        """Record and return the denial if this error result is a policy decision."""
        if not isinstance(result, dict) or result.get("status") != "error":
            return None
        text = " ".join(block.get("text", "") for block in result.get("content") or []
                        if isinstance(block, dict))
        if not is_policy_denial(text):
            return None
        denial = {"tool": name, "message": policy_message(text), "reason": policy_reason(text)}
        self._denied_calls.add(_call_key(name, arguments))
        if len(self.denials) < MAX_POLICY_DENIALS:
            self.denials.append(denial)
        # Field names only: argument values may hold ticket text.
        logger.info("🛡️ %s(%s) denied by AgentCore Policy: %s", name, sorted(arguments.keys()),
                    denial["reason"] or "no reason given")
        return denial

    def to_response(self) -> dict | None:
        """{"denied": [{"tool", "message", "reason"}]} for the OneX UI, or None."""
        return {"denied": [dict(denial) for denial in self.denials]} if self.denials else None
