import dataclasses
import filecmp
import json
import os
import re
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import cedarpy
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "tests"))
os.environ["SSM_ENABLED"] = "false"
os.environ.setdefault("AWS_REGION", "ap-southeast-1")
for name in ("ONEX_AGENT_KB_ID", "ONEX_AGENT_USER_GATEWAY_URL", "ONEX_AGENT_MEMORY_ID",
             "ONEX_AGENT_COGNITO_USER_POOL_ID", "ONEX_AGENT_COGNITO_CLIENT_ID", "ONEX_AGENT_CONNECT_RETURN_URLS"):
    os.environ.pop(name, None)

import agent  # noqa: E402
import gateway  # noqa: E402
import identity  # noqa: E402
import memory  # noqa: E402
from fake_memory import MEMORY_ID, FakeBotoSession, FakeMemoryService  # noqa: E402
from strands import tool  # noqa: E402
from strands.models import Model  # noqa: E402

POLICIES = HERE / "policies"
SPEC = json.loads((ROOT / "04-gateway" / "ticket-api.openapi.json").read_text(encoding="utf-8"))
GATEWAY_ARN = "arn:aws:bedrock-agentcore:ap-southeast-1:123456789012:gateway/onex-agent-gateway-user-abcdefghij"
POOL_ID = "ap-southeast-1_TestPool1"
ISSUER = f"https://cognito-idp.ap-southeast-1.amazonaws.com/{POOL_ID}"
CLIENT_ID = "1234567890abcdefghijklmnop"
VIET_SUB = "d93a453c-9041-708f-b0d0-e839d14fe55e"
AWS_SUB = "699ab52c-6091-709b-5144-ea6cc31bb9db"   # aws@cloud.vn, the read-only demo user
VIET_EMAIL = "hello@viet.vn"
SESSION_1 = "onex-11111111-1111-4111-8111-111111111111"
DEFAULT_DENY = ("AuthorizeActionException - Tool Execution Denied: Tool call not allowed due to policy "
                "enforcement [No policy applies to the request (denied by default).]")
NOTE_DENY = ("AuthorizeActionException - Tool Execution Denied: Tool call not allowed due to policy "
             "enforcement [Denied by policy onex_done_needs_note-a1b2c3d4e5]")

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


# ════════════════════════════════════════════════════════════════════════════
# Part 1 - the Cedar policies, evaluated locally with the Cedar engine
# ════════════════════════════════════════════════════════════════════════════
# AgentCore generates the real Cedar schema from the Gateway's tools when a
# policy is created. This local schema follows the documented shape
# (policy-schema-constraints.html): principal AgentCore::OAuthUser with string
# tags, resource AgentCore::Gateway, one action per tool in CallTool, and
# context.input = the tool's arguments. The arguments are taken from
# ticket-api.openapi.json as top-level fields (path, query and body fields
# side by side), the same shape the agent sends. README Step 2.2 checks this
# shape on the real Gateway before the policies are created.

JSON_TO_CEDAR = {"string": "String", "integer": "Long", "boolean": "Boolean"}


def tool_inputs() -> dict:
    inputs = {}
    for operations in SPEC["paths"].values():
        for operation in operations.values():
            fields = {}
            for parameter in operation.get("parameters", []):
                fields[parameter["name"]] = {"type": JSON_TO_CEDAR[parameter["schema"]["type"]],
                                             "required": bool(parameter.get("required"))}
            body = (operation.get("requestBody", {}).get("content", {})
                    .get("application/json", {}).get("schema"))
            for field, schema in (body or {}).get("properties", {}).items():
                fields[field] = {"type": JSON_TO_CEDAR[schema["type"]], "required": field in body.get("required", [])}
            inputs[f"TicketApi___{operation['operationId']}"] = fields
    return inputs


def agentcore_schema() -> str:
    actions = {"Mcp": {}, "CallTool": {"memberOf": [{"id": "Mcp"}]}}
    common = {}
    for name, fields in tool_inputs().items():
        common[f"{name}Input"] = {"type": "Record", "attributes": fields}
        actions[name] = {"memberOf": [{"id": "CallTool"}], "appliesTo": {
            "principalTypes": ["OAuthUser"], "resourceTypes": ["Gateway"],
            "context": {"type": "Record", "attributes": {"input": {"type": f"{name}Input", "required": True}}}}}
    return json.dumps({"AgentCore": {
        "commonTypes": common,
        "entityTypes": {"OAuthUser": {"shape": {"type": "Record", "attributes": {"id": {"type": "String"}}},
                                      "tags": {"type": "String"}},
                        "Gateway": {}},
        "actions": actions}})


SCHEMA = agentcore_schema()


def policy_files() -> dict[str, str]:
    return {path.stem: path.read_text(encoding="utf-8") for path in sorted(POLICIES.glob("*.cedar"))}


def filled(text: str, read_only_sub: str = AWS_SUB) -> str:
    return text.replace("${GATEWAY_ARN}", GATEWAY_ARN).replace("${READ_ONLY_SUB}", read_only_sub)


POLICY_SET = "\n".join(filled(text) for text in policy_files().values())


def decide(sub: str, tool_name: str, arguments: dict, policies: str = POLICY_SET) -> str:
    request = {"principal": f'AgentCore::OAuthUser::"{sub}"',
               "action": f'AgentCore::Action::"TicketApi___{tool_name}"',
               "resource": f'AgentCore::Gateway::"{GATEWAY_ARN}"',
               "context": {"input": arguments}}
    entities = [{"uid": {"type": "AgentCore::OAuthUser", "id": sub}, "attrs": {"id": sub}, "parents": [],
                 "tags": {"client_id": CLIENT_ID, "token_use": "access", "username": sub}},
                {"uid": {"type": "AgentCore::Gateway", "id": GATEWAY_ARN}, "attrs": {}, "parents": []}]
    result = cedarpy.is_authorized(request, policies, entities, schema=SCHEMA)
    assert not result.diagnostics.errors, result.diagnostics.errors
    return result.decision.value


def test_the_four_policies_exist_and_are_named_like_the_files():
    files = policy_files()
    assert set(files) == {"onex_read_tickets", "onex_write_tickets", "onex_done_needs_note", "onex_read_only_user"}
    for name, text in files.items():
        assert re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,47}", name), name   # CreatePolicy name pattern
        assert text.startswith(f"// {name}:"), name
        assert name in gateway.POLICY_MESSAGES or name in ("onex_read_tickets", "onex_write_tickets")


def test_each_file_is_one_statement_with_known_placeholders_only():
    for name, text in policy_files().items():
        code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("//"))
        assert len(re.findall(r"^\s*(permit|forbid)\s*\(", code, re.M)) == 1, name
        assert set(re.findall(r"\$\{([A-Z_]+)\}", code)) <= {"GATEWAY_ARN", "READ_ONLY_SUB"}, name
        assert 'resource == AgentCore::Gateway::"${GATEWAY_ARN}"' in code, name   # specific ARN required


def test_policies_validate_against_the_tool_schema():
    result = cedarpy.validate_policies(POLICY_SET, SCHEMA)
    assert result.validation_passed, [str(error) for error in result.errors]


def test_policies_name_only_tools_of_the_target():
    tools = set(tool_inputs())
    for name, text in policy_files().items():
        for action in re.findall(r'AgentCore::Action::"([^"]+)"', text):
            assert action in tools, (name, action)


@pytest.mark.parametrize("label,sub,tool_name,arguments,decision", [
    ("list tickets", VIET_SUB, "listTickets", {"limit": 100}, "Allow"),
    ("get a ticket", VIET_SUB, "getTicket", {"id": "TK-000003"}, "Allow"),
    ("create a ticket", VIET_SUB, "createTicket",
     {"title": "Cảm biến kho lạnh", "description": "Vượt ngưỡng", "category": "technical", "priority": "high"}, "Allow"),
    ("take a ticket", VIET_SUB, "updateTicket", {"id": "TK-000003", "status": "in-progress", "resolver": VIET_EMAIL}, "Allow"),
    ("note only", VIET_SUB, "updateTicket", {"id": "TK-000003", "resolverNote": "Đã kiểm tra"}, "Allow"),
    ("close with a note", VIET_SUB, "updateTicket",
     {"id": "TK-000003", "status": "done", "resolverNote": "Đã thay cảm biến, nhiệt độ ổn định."}, "Allow"),
    ("close without a note", VIET_SUB, "updateTicket", {"id": "TK-000003", "status": "done"}, "Deny"),
    ("close with an empty note", VIET_SUB, "updateTicket", {"id": "TK-000003", "status": "done", "resolverNote": ""}, "Deny"),
    ("read-only user reads", AWS_SUB, "listTickets", {}, "Allow"),
    ("read-only user creates", AWS_SUB, "createTicket",
     {"title": "x", "description": "y", "category": "device", "priority": "low"}, "Deny"),
    ("read-only user updates", AWS_SUB, "updateTicket", {"id": "TK-000003", "resolverNote": "x"}, "Deny"),
])
def test_policy_decisions(label, sub, tool_name, arguments, decision):
    assert decide(sub, tool_name, arguments) == decision, label


def test_without_the_permits_everything_is_denied_by_default():
    forbids_only = "\n".join(filled(text) for name, text in policy_files().items() if "forbid" in text)
    assert decide(VIET_SUB, "listTickets", {}, forbids_only) == "Deny"


def test_whitespace_note_is_a_known_limit_of_the_rule():
    # Cedar has no trim or regex: "   " is not "", so the policy allows it.
    # The Ticket App and the knowledge base rules still expect a real note.
    assert decide(VIET_SUB, "updateTicket", {"id": "TK-000003", "status": "done", "resolverNote": "   "}) == "Allow"


def test_priority_is_not_a_parameter_cedar_can_see():
    # updateTicket has no priority field, so Cedar cannot address it; the
    # Ticket API refuses it (UNKNOWN_FIELD) and the tool does not offer it.
    assert "priority" not in tool_inputs()["TicketApi___updateTicket"]
    rule = ('forbid (principal, action == AgentCore::Action::"TicketApi___updateTicket", '
            f'resource == AgentCore::Gateway::"{GATEWAY_ARN}") when {{ context.input.priority == "high" }};')
    assert not cedarpy.validate_policies(rule, SCHEMA).validation_passed
    for text in policy_files().values():
        assert "priority" not in text.split("resource")[-1]


# ════════════════════════════════════════════════════════════════════════════
# Part 2 - PolicyTracker: what the model and the UI get from a denial
# ════════════════════════════════════════════════════════════════════════════

def error_result(text):
    return {"status": "error", "toolUseId": "t1", "content": [{"text": text}]}


def test_default_deny_is_recognised_and_explained():
    tracker = gateway.PolicyTracker()
    denial = tracker.scan_tool_result("TicketApi___createTicket", {"title": "x"}, error_result(DEFAULT_DENY))
    assert denial == {"tool": "TicketApi___createTicket", "message": gateway.DEFAULT_DENY_MESSAGE,
                      "reason": "No policy applies to the request (denied by default)."}
    assert tracker.count == 1 and tracker.already_denied("TicketApi___createTicket", {"title": "x"})
    assert not tracker.already_denied("TicketApi___createTicket", {"title": "y"})


def test_a_named_policy_gets_its_vietnamese_message():
    denial = gateway.PolicyTracker().scan_tool_result("TicketApi___updateTicket", {}, error_result(NOTE_DENY))
    assert denial["message"] == gateway.POLICY_MESSAGES["onex_done_needs_note"]
    other = gateway.PolicyTracker().scan_tool_result(
        "TicketApi___updateTicket", {}, error_result("Tool Execution Denied: Tool call not allowed due to policy enforcement [x]"))
    assert other["message"] == gateway.GENERIC_POLICY_MESSAGE and other["reason"] == "x"


@pytest.mark.parametrize("result", [
    {"status": "success", "content": [{"text": DEFAULT_DENY}]},
    error_result('{"error": "UNKNOWN_FIELD", "field": "priority"}'),
    error_result("Authentication error - Invalid credentials"),
    None,
])
def test_other_results_are_not_policy_denials(result):
    assert gateway.PolicyTracker().scan_tool_result("TicketApi___updateTicket", {}, result) is None


def test_reason_has_no_links_or_control_characters_and_is_short():
    text = ("AuthorizeActionException - Tool Execution Denied: x [see https://evil.example.com/a\nnow"
            + "y" * 500 + "]")
    reason = gateway.policy_reason(text)
    assert "https" not in reason and "\n" not in reason and len(reason) <= gateway.MAX_POLICY_REASON


def test_response_lists_at_most_five_denials():
    tracker = gateway.PolicyTracker()
    for n in range(7):
        tracker.scan_tool_result("TicketApi___getTicket", {"id": f"TK-00000{n}"}, error_result(DEFAULT_DENY))
    assert len(tracker.to_response()["denied"]) == gateway.MAX_POLICY_DENIALS
    assert gateway.PolicyTracker().to_response() is None


def test_policy_denied_text_never_contains_the_raw_gateway_error():
    text = gateway.policy_denied_text({"tool": "t", "message": gateway.DEFAULT_DENY_MESSAGE, "reason": "r"})
    assert text.startswith("POLICY_DENIED:") and gateway.DEFAULT_DENY_MESSAGE in text
    assert not gateway.is_policy_denial(text), "a rewritten result must not be counted twice"
    assert not gateway.is_policy_denial(gateway.POLICY_DENIED_AGAIN)


# ════════════════════════════════════════════════════════════════════════════
# Part 3 - the real Strands loop: the model tries, the Gateway refuses
# ════════════════════════════════════════════════════════════════════════════

class FakeJWKS:
    def get_signing_key_from_jwt(self, token):
        return SimpleNamespace(key=KEY.public_key())


def token(kind, sub=VIET_SUB, email=VIET_EMAIL):
    now = int(time.time())
    claims = {"sub": sub, "iss": ISSUER, "iat": now, "exp": now + 3600, "token_use": kind}
    if kind == "access":
        claims.update({"client_id": CLIENT_ID, "username": sub})
    else:
        claims.update({"aud": CLIENT_ID, "email": email, "email_verified": True})
    return jwt.encode(claims, KEY, algorithm="RS256", headers={"kid": "k1"})


def headers(sub=VIET_SUB, email=VIET_EMAIL):
    return {"Authorization": f"Bearer {token('access', sub)}", identity.ID_TOKEN_HEADER: token("id", sub, email)}


def ctx(session_id=SESSION_1, request_headers=None):
    return SimpleNamespace(session_id=session_id, request_headers=request_headers)


class ScriptedModel(Model):
    """A Strands model that plays scripted steps and records what it was sent."""

    def __init__(self):
        self.steps, self.requests = [], []

    def say(self, *steps):
        self.steps.extend(steps)

    def update_config(self, **kwargs):
        pass

    def get_config(self):
        return {"model_id": "global.amazon.ergo-1.0"}

    def structured_output(self, *args, **kwargs):  # pragma: no cover
        raise NotImplementedError

    async def stream(self, messages, tool_specs=None, system_prompt=None, **kwargs):
        self.requests.append({"messages": json.loads(json.dumps(messages, default=str)),
                              "system": system_prompt, "tools": [t["name"] for t in tool_specs or []]})
        step = self.steps.pop(0)
        yield {"messageStart": {"role": "assistant"}}
        text = step if isinstance(step, str) else step.get("text")
        if text:
            yield {"contentBlockDelta": {"delta": {"text": text}}}
            yield {"contentBlockStop": {}}
        if isinstance(step, dict) and "tool" in step:
            yield {"contentBlockStart": {"start": {"toolUse": {"name": step["tool"], "toolUseId": f"t{len(self.requests)}"}}}}
            yield {"contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(step.get("input", {}))}}}}
            yield {"contentBlockStop": {}}
            yield {"messageStop": {"stopReason": "tool_use"}}
        else:
            yield {"messageStop": {"stopReason": "end_turn"}}
        yield {"metadata": {"usage": {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15},
                            "metrics": {"latencyMs": 1}}}


CALLS = []


@tool(name="TicketApi___updateTicket")
def fake_update_ticket(id: str, status: str = "", resolverNote: str = "") -> dict:  # noqa: A002, N803
    """Update a ticket. Test stand-in for the Gateway tool with onex_done_needs_note enforced."""
    CALLS.append({"id": id, "status": status, "resolverNote": resolverNote})
    if status == "done" and not resolverNote:
        raise RuntimeError(NOTE_DENY)   # what the Gateway returns instead of calling the Ticket API
    return {"ticketId": id, "status": status or "in-progress", "resolverNote": resolverNote, "updatedBy": VIET_EMAIL}


@tool(name="TicketApi___listTickets")
def fake_list_tickets(limit: int = 100) -> dict:
    """List tickets (test stand-in)."""
    return {"items": [{"ticketId": "TK-000003"}]}


@pytest.fixture
def live(monkeypatch):
    """Real agent.invoke and Strands Agent; fake JWKS, Gateway session and Memory."""
    service, model = FakeMemoryService(), ScriptedModel()
    CALLS.clear()
    state = SimpleNamespace(service=service, model=model, gateway_tools=[fake_list_tickets, fake_update_ticket])

    @contextmanager
    def fake_gateway(url, access_token, tracker=None, return_url="", **kwargs):
        yield list(state.gateway_tools)

    cfg = dataclasses.replace(agent.cfg, cognito_user_pool_id=POOL_ID, cognito_client_id=CLIENT_ID,
                              user_gateway_url="https://gw.example.com/mcp", memory_id=MEMORY_ID)
    monkeypatch.setattr(agent, "cfg", cfg)
    monkeypatch.setattr(agent, "verifier", identity.TokenVerifier(ISSUER, CLIENT_ID, jwks_client=FakeJWKS()))
    monkeypatch.setattr(agent, "_conversation", [])
    monkeypatch.setattr(agent, "_session_owner", None)
    monkeypatch.setattr(agent, "model", model)
    monkeypatch.setattr(agent.gateway, "gateway_tools", fake_gateway)
    monkeypatch.setattr(memory, "_session", lambda region: FakeBotoSession(service))
    return state


def preview_and_confirm(live, *after_confirm):
    live.model.say("TK-000003: Đang xử lý → Hoàn thành. Xác nhận cập nhật ticket này?", *after_confirm)
    agent.invoke({"prompt": "Đóng TK-000003"}, ctx(request_headers=headers()))
    return agent.invoke({"prompt": "Có"}, ctx(request_headers=headers()))


def all_text(request) -> str:
    return json.dumps(request["messages"], ensure_ascii=False)


def test_policy_blocks_a_confirmed_close_without_a_note(live):
    response = preview_and_confirm(
        live,
        {"tool": "TicketApi___updateTicket", "input": {"id": "TK-000003", "status": "done"}},
        {"tool": "TicketApi___updateTicket", "input": {"id": "TK-000003", "status": "done"}},
        "Chính sách công ty chặn: cần ghi chú xử lý. Bạn cho mình nội dung ghi chú nhé?")
    assert CALLS == [{"id": "TK-000003", "status": "done", "resolverNote": ""}], "the repeat is not sent again"
    assert response["policy"] == {"denied": [{"tool": "TicketApi___updateTicket",
                                              "message": gateway.POLICY_MESSAGES["onex_done_needs_note"],
                                              "reason": "Denied by policy onex_done_needs_note-a1b2c3d4e5"}]}
    assert response["usage"]["policyDenials"] == 1 and response["usage"]["gatewayToolCalls"] == 1
    seen = all_text(live.model.requests[-1])
    assert "POLICY_DENIED" in seen and gateway.POLICY_MESSAGES["onex_done_needs_note"] in seen
    assert "AuthorizeActionException" not in seen, "the model gets the explanation, not the raw error"


def test_with_a_note_the_same_close_is_allowed(live):
    live.model.say("Ghi chú: Đã thay cảm biến. Xác nhận cập nhật ticket này?")
    agent.invoke({"prompt": "Đóng TK-000003, ghi chú: Đã thay cảm biến"}, ctx(request_headers=headers()))
    live.model.say({"tool": "TicketApi___updateTicket",
                    "input": {"id": "TK-000003", "status": "done", "resolverNote": "Đã thay cảm biến"}},
                   "Đã cập nhật TK-000003 sang Hoàn thành.")
    response = agent.invoke({"prompt": "Có"}, ctx(request_headers=headers()))
    assert CALLS[-1]["resolverNote"] == "Đã thay cảm biến"
    assert "policy" not in response and response["usage"]["policyDenials"] == 0


def test_the_confirmation_guard_still_runs_before_the_policy(live):
    live.model.say({"tool": "TicketApi___updateTicket", "input": {"id": "TK-000003", "status": "done"}},
                   "Cần xác nhận trước.")
    response = agent.invoke({"prompt": "Đóng TK-000003 luôn"}, ctx(request_headers=headers()))
    assert CALLS == [] and "policy" not in response and response["usage"]["gatewayToolCalls"] == 0


def test_read_only_user_gets_the_read_tools_only(live):
    live.gateway_tools = [fake_list_tickets]      # the Gateway hides the writes from this user
    live.model.say("Tài khoản của bạn chỉ được xem ticket qua OneX.")
    agent.invoke({"prompt": "Tạo ticket: máy in kẹt giấy"}, ctx(request_headers=headers(AWS_SUB, "aws@cloud.vn")))
    request = live.model.requests[-1]
    assert "TicketApi___createTicket" not in request["tools"] and "TicketApi___listTickets" in request["tools"]
    assert "read-only access through OneX" in request["system"]


# ════════════════════════════════════════════════════════════════════════════
# Part 4 - contract, prompt, packaging, IAM
# ════════════════════════════════════════════════════════════════════════════

def test_ping_reports_module_07_and_the_policy_feature(monkeypatch):
    monkeypatch.setattr(memory, "describe_memory", lambda memory_id, region: {})
    reply = agent.invoke({"action": "ping"}, ctx())
    assert reply["module"] == "07-policy" and reply["features"] == ["memory", "signIn", "policy"]


def test_prompt_explains_denials_but_does_not_contain_the_rules():
    prompt = agent.SYSTEM_PROMPT
    assert "POLICY_DENIED" in prompt and "do not retry the same call" in prompt
    assert "must not guess them" in prompt and "read-only access through OneX" in prompt
    # The rules are enforced by the policy engine; the model is not told them.
    assert "onex_done_needs_note" not in prompt and "aws@cloud.vn" not in prompt
    assert not re.search(r"resolverNote (is )?required|without a (resolution )?note", prompt, re.I)
    # Module 06 rules are still there.
    assert "CONNECTION_REQUIRED" in prompt and "Xác nhận cập nhật ticket này?" in prompt and "<user_context>" in prompt


def test_shared_modules_are_copies_of_earlier_modules():
    for name, module in (("config.py", "06-identity"), ("identity.py", "06-identity"),
                         ("memory.py", "05-memory"), ("knowledge_base.py", "03-kb"),
                         ("tests/fake_memory.py", "06-identity")):
        assert filecmp.cmp(HERE / name, ROOT / module / name, shallow=False), name


def test_module_06_gateway_code_is_unchanged():
    import importlib.util
    import inspect

    spec = importlib.util.spec_from_file_location("gateway06", ROOT / "06-identity" / "gateway.py")
    old = importlib.util.module_from_spec(spec)
    sys.modules["gateway06"] = old          # inspect.getsource looks classes up here
    spec.loader.exec_module(old)
    for name in ("valid_connect_url", "ConnectionTracker", "return_url_meta", "_mcp_client", "_list_ticket_tools",
                 "gateway_tools", "_error_detail", "is_confirmation", "asked_for_confirmation"):
        assert inspect.getsource(getattr(old, name)) == inspect.getsource(getattr(gateway, name)), name
    for name in ("CONFIRMATION_REQUIRED", "CONNECTION_REQUIRED", "WRITE_TOOLS", "CONNECT_HOST_SUFFIXES"):
        assert getattr(old, name) == getattr(gateway, name), name
    assert old._AFFIRMATIVE.pattern == gateway._AFFIRMATIVE.pattern
    assert old._NEGATIVE.pattern == gateway._NEGATIVE.pattern


def test_course_code_is_gone():
    assert not (HERE / "app.py").exists() and not (HERE / "aria-agent").exists()
    for path in [*HERE.glob("*.py"), *POLICIES.glob("*.cedar"), HERE / "README.md"]:
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"ShopSmart|shopsmart|Aria\b|us-east-1|refund", text), path


def test_dockerignore_ships_only_needed_files():
    allowed = {line[1:] for line in (HERE / "Dockerfile.dockerignore").read_text().splitlines() if line.startswith("!")}
    names = ("requirements.txt", "agent.py", "config.py", "gateway.py", "identity.py", "knowledge_base.py", "memory.py")
    assert allowed == {f"07-policy/{n}" for n in names} | {"shared/onex_usage.py", "shared/models.json"}
    dockerfile = (HERE / "Dockerfile").read_text()
    for name in names[1:]:
        assert f"07-policy/{name}" in dockerfile
    assert "USER onex" in dockerfile and "python:3.13-slim" in dockerfile and "policies" not in dockerfile


def test_requirements_are_the_module_06_pins_and_cedarpy_is_dev_only():
    def pins(path):
        return [l for l in path.read_text().splitlines() if l and not l.startswith(("#", "-r"))]

    assert pins(HERE / "requirements.txt") == pins(ROOT / "06-identity" / "requirements.txt")
    dev = pins(HERE / "requirements-dev.txt")
    assert "cedarpy==4.12.2" in dev and all(re.fullmatch(r"[A-Za-z0-9-]+==[0-9.]+", line) for line in dev)


def test_gateway_policy_engine_permissions_are_scoped():
    policy = json.loads((HERE / "iam" / "gateway-policy-engine-policy.json").read_text())
    by_action = {}
    for statement in policy["Statement"]:
        actions = statement["Action"] if isinstance(statement["Action"], list) else [statement["Action"]]
        for action in actions:
            by_action[action] = statement["Resource"]
    assert set(by_action) == {"bedrock-agentcore:GetPolicyEngine", "bedrock-agentcore:AuthorizeAction",
                              "bedrock-agentcore:PartiallyAuthorizeActions"}
    engine = "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:policy-engine/${POLICY_ENGINE_ID}"
    user_gateway = "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:gateway/${USER_GATEWAY_ID}"
    assert by_action["bedrock-agentcore:GetPolicyEngine"] == engine
    for action in ("bedrock-agentcore:AuthorizeAction", "bedrock-agentcore:PartiallyAuthorizeActions"):
        assert by_action[action] == [engine, user_gateway], "both resources are required"
    assert "*" not in json.dumps(policy)
