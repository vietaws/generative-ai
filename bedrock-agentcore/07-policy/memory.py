"""
OneX Agent - Module 05: AgentCore Memory.

One Memory resource holds two kinds of memory for OneX
(https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/memory-types.html):

  Short-term  Every turn is stored as an event under (actorId, sessionId).
              The Agent is rebuilt for every prompt and restores the
              conversation of this session from these events, so the
              conversation survives a new microVM for the same session ID.
  Long-term   A semantic strategy extracts facts from the events in the
              background ("Viet Tran phụ trách ticket tài khoản và ERP") and
              stores them under USER_NAMESPACE for this actor. Before each
              prompt the most relevant facts are retrieved and added to the
              user's message in a <user_context> block.

  actorId     Derived from the "Tên hiển thị" the user typed in the OneX UI
              (actor_id_for). It is NOT verified in this module: anyone who
              types the same name reads the same memories. Module 06 replaces
              it with the Cognito user ID from a verified token.
  sessionId   The AgentCore Runtime session ID (one per "Phiên mới" in the UI).

The Strands integration (AgentCoreMemorySessionManager from bedrock-agentcore)
does the reads and writes. This module only configures it and keeps the
retrieval settings in one place, so modules 05 and 06 cannot drift apart again.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from dataclasses import dataclass, field

logger = logging.getLogger("onex.memory")

# ── Settings shared by the README (create-memory) and the agent ─────────────
# The namespace has no {memoryStrategyId}, so the agent needs only memory_id.
USER_NAMESPACE = "/users/{actorId}/facts/"
STRATEGY_NAME = "OneXUserFacts"
TOP_K = 10               # facts per prompt; one user has few facts, so 10 is plenty
RELEVANCE_SCORE = 0.2    # SDK default; low so short facts like a role are kept
BATCH_SIZE = 100         # buffer the turn and write it once at the end (fewer billed events)
CONTEXT_TAG = "user_context"

MAX_USER_NAME = 64
MAX_ACTOR_ID = 64
_ACTOR_ID_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")
_SESSION_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9-_]{0,99}$")
_MEMORY_OPERATIONS = ("CreateEvent", "ListEvents", "RetrieveMemoryRecords")


class MemoryUnavailable(Exception):
    """Memory could not be opened; the prompt runs without memory."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


# ── who is the actor ─────────────────────────────────────────────────────────

def valid_user_name(raw) -> str | None:
    """Return the trimmed display name, '' when absent, or None when invalid.

    Allowed: 1-64 letters (any language, with diacritics), spaces, . ' -
    Anything else is rejected rather than cleaned, because the name is also
    shown to the model.
    """
    if raw is None:
        return ""
    if not isinstance(raw, str):
        return None
    name = " ".join(raw.split())
    if not name:
        return ""
    if len(name) > MAX_USER_NAME:
        return None
    for char in name:
        if not (char.isalpha() or unicodedata.category(char).startswith("M") or char in " .'-"):
            return None
    return name


def actor_id_for(user_name: str) -> str:
    """'Viet Tran' -> 'viet-tran', 'Trần Việt' -> 'tran-viet'.

    The result matches the AgentCore Memory actorId pattern and is the same
    for every spelling that differs only in case, spaces or diacritics.
    """
    text = (user_name or "").replace("đ", "d").replace("Đ", "D")
    text = unicodedata.normalize("NFKD", text)
    text = "".join(char for char in text if not unicodedata.combining(char)).lower()
    slug = re.sub(r"[^a-z0-9]+", "-", text).strip("-")[:MAX_ACTOR_ID].strip("-")
    return slug if _ACTOR_ID_RE.match(slug) else ""


def valid_session_id(session_id) -> bool:
    return isinstance(session_id, str) and bool(_SESSION_ID_RE.match(session_id))


# ── per-prompt counters ──────────────────────────────────────────────────────

@dataclass
class MemoryCalls:
    """Counts the Memory API calls of one prompt (for the usage report)."""

    counts: dict = field(default_factory=lambda: dict.fromkeys(_MEMORY_OPERATIONS, 0))

    def __call__(self, model=None, **kwargs) -> None:
        name = getattr(model, "name", None)
        if name in self.counts:
            self.counts[name] += 1

    def attach(self, client) -> None:
        # botocore emits before-call.<service>.<Operation> for every API call.
        client.meta.events.register("before-call", self)


# ── short-term + long-term session for one prompt ────────────────────────────

def open_session(memory_id: str, session_id: str, actor_id: str, region: str,
                 boto_session=None):
    """Return (session_manager, calls) for one prompt.

    The caller passes the session manager to Agent(session_manager=...) and
    must close() it after the turn; close() writes the buffered turn.
    Raises MemoryUnavailable if Memory cannot be read (wrong ID, no
    permission), before anything was written, so the prompt can run without
    memory instead.
    """
    if not memory_id:
        raise MemoryUnavailable("MEMORY_NOT_CONFIGURED")
    if not actor_id:
        raise MemoryUnavailable("MEMORY_NO_USER")
    if not valid_session_id(session_id):
        raise MemoryUnavailable("MEMORY_NO_SESSION")

    from bedrock_agentcore.memory.integrations.strands.config import (
        AgentCoreMemoryConfig,
        RetrievalConfig,
    )

    config = AgentCoreMemoryConfig(
        memory_id=memory_id,
        session_id=session_id,
        actor_id=actor_id,
        retrieval_config={USER_NAMESPACE: RetrievalConfig(top_k=TOP_K, relevance_score=RELEVANCE_SCORE)},
        batch_size=BATCH_SIZE,
        context_tag=CONTEXT_TAG,
        # Restore only the text of earlier turns. Old tool calls and results
        # (ticket lists) are not sent to the model again: fewer tokens, and
        # ticket data always comes fresh from the Ticket App tools.
        filter_restored_tool_context=True,
    )
    calls = MemoryCalls()
    try:
        # The constructor already reads the session (ListEvents) and, for a
        # new session, writes the session event (CreateEvent).
        manager = _manager_class()(config, region_name=region,
                                   boto_session=_CountingSession(boto_session or _session(region), calls))
    except Exception as error:  # noqa: BLE001 - any failure here means "no memory for this prompt"
        code = _error_code(error)
        logger.error("Memory unavailable (%s): %s", code, type(error).__name__)
        raise MemoryUnavailable(code) from error
    logger.info("Memory session actor=%s session=%s", actor_id, session_id)
    return manager, calls


_SESSIONS: dict = {}


def _session(region: str):
    # One boto3 session per Region: creating clients from it every prompt reuses its loaded models.
    import boto3

    if region not in _SESSIONS:
        _SESSIONS[region] = boto3.Session(region_name=region)
    return _SESSIONS[region]


_MANAGER_CLASS = None


def _manager_class():
    """AgentCoreMemorySessionManager whose buffered writes never fail the turn.

    With batch_size > 1 the SDK writes the turn when the invocation ends
    (AfterInvocationEvent) and on close(). If that write fails, the answer
    and any ticket change already happened, so failing the prompt would only
    invite the user to repeat a write. The error is kept in write_error and
    reported in usage instead; the SDK keeps the messages in its buffer.
    """
    global _MANAGER_CLASS
    if _MANAGER_CLASS is None:
        from bedrock_agentcore.memory.integrations.strands.session_manager import (
            AgentCoreMemorySessionManager,
        )

        class OneXMemorySessionManager(AgentCoreMemorySessionManager):
            write_error: str | None = None

            def _flush_messages(self, *args, **kwargs):
                try:
                    return super()._flush_messages(*args, **kwargs)
                except Exception as error:  # noqa: BLE001
                    self.write_error = "MEMORY_WRITE_FAILED"
                    logger.error("Memory write failed (%s): %s", _error_code(error), type(error).__name__)
                    return []

        _MANAGER_CLASS = OneXMemorySessionManager
    return _MANAGER_CLASS


class _CountingSession:
    """boto3.Session stand-in that attaches MemoryCalls to every client it creates."""

    def __init__(self, session, calls: MemoryCalls):
        self._session, self._calls = session, calls

    def client(self, *args, **kwargs):
        client = self._session.client(*args, **kwargs)
        self._calls.attach(client)
        return client

    def __getattr__(self, name):
        return getattr(self._session, name)


def _error_code(error: Exception) -> str:
    text = f"{type(error).__name__} {error}"
    if "AccessDenied" in text:
        return "MEMORY_ACCESS_DENIED"
    if "ResourceNotFound" in text:
        return "MEMORY_NOT_FOUND"
    if "Validation" in text:
        return "MEMORY_INVALID_REQUEST"
    return "MEMORY_UNAVAILABLE"


def close_session(manager) -> str | None:
    """Write what is still buffered. Returns an error code, or None on success."""
    try:
        manager.close()
    except Exception as error:  # noqa: BLE001 - the answer is already computed; report, don't fail
        logger.error("Memory close failed (%s): %s", _error_code(error), type(error).__name__)
        return "MEMORY_WRITE_FAILED"
    return getattr(manager, "write_error", None)


# ── restored history ─────────────────────────────────────────────────────────

def normalize_history(messages: list) -> list:
    """Make a restored conversation valid for the Bedrock Converse API.

    Removing old tool calls can leave two assistant messages in a row (text
    before a tool call, then the final answer), and a turn that failed can
    leave a user message without an answer. Merge same-role neighbours, and
    drop a leading assistant message and a trailing user message.
    """
    result: list = []
    for message in messages:
        content = [block for block in message.get("content", []) if block]
        if not content or message.get("role") not in ("user", "assistant"):
            continue
        if result and result[-1]["role"] == message["role"]:
            result[-1] = {"role": message["role"], "content": [*result[-1]["content"], *content]}
        else:
            result.append({"role": message["role"], "content": content})
    while result and result[0]["role"] != "user":
        result.pop(0)
    while result and result[-1]["role"] != "assistant":
        result.pop()
    return result


def remembered_facts(messages: list, start: int) -> int:
    """Number of long-term facts added to the user's message of this turn."""
    prefix = f"<{CONTEXT_TAG}>"
    for message in messages[start:]:
        if message.get("role") != "user":
            continue
        for block in message.get("content", []):
            text = block.get("text", "") if isinstance(block, dict) else ""
            if text.startswith(prefix):
                body = text[len(prefix):].removesuffix(f"</{CONTEXT_TAG}>")
                return len([line for line in body.splitlines() if line.strip()])
    return 0


# ── ping: is the Memory resource ready? ──────────────────────────────────────

def describe_memory(memory_id: str, region: str, client=None) -> dict:
    """Status of the Memory resource and of the strategy that writes USER_NAMESPACE."""
    if not memory_id:
        return {"memoryError": "MEMORY_NOT_CONFIGURED"}
    try:
        if client is None:
            import boto3

            client = boto3.client("bedrock-agentcore-control", region_name=region)
        memory = client.get_memory(memoryId=memory_id)["memory"]
    except Exception as error:  # noqa: BLE001
        return {"memoryError": _error_code(error)}

    reply = {"memoryStatus": memory.get("status")}
    for strategy in memory.get("strategies", []):
        templates = strategy.get("namespaceTemplates") or strategy.get("namespaces") or []
        if USER_NAMESPACE in templates:
            reply["memoryStrategy"] = {"name": strategy.get("name"), "type": strategy.get("type"),
                                       "status": strategy.get("status")}
            return reply
    reply["memoryError"] = "MEMORY_STRATEGY_MISSING"
    return reply
