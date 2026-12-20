import filecmp
import json
import os
import re
import sys
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
os.environ["SSM_ENABLED"] = "false"
os.environ.setdefault("AWS_REGION", "ap-southeast-1")
for name in ("ONEX_AGENT_KB_ID", "ONEX_AGENT_GATEWAY_URL"):
    os.environ.pop(name, None)

import agent  # noqa: E402
import config  # noqa: E402
import gateway  # noqa: E402
from strands.hooks import BeforeToolCallEvent  # noqa: E402

CTX = SimpleNamespace(session_id="s" * 40)
SPEC = json.loads((HERE / "ticket-api.openapi.json").read_text(encoding="utf-8"))
DOMAIN = (HERE.parents[1] / "backend" / "src" / "domain.mjs")
KNOWLEDGE = HERE.parent / "03-kb" / "knowledge"
TOKENS = {"inputTokens": 100, "outputTokens": 50, "cacheReadInputTokens": 0, "cacheWriteInputTokens": 0}


# ── fakes ────────────────────────────────────────────────────────────────────

class FakeTool:
    def __init__(self, name):
        self.tool_name = name


GATEWAY_TOOLS = [FakeTool(f"TicketApi___{op}") for op in ("listTickets", "getTicket", "createTicket", "updateTicket")]


class FakeResult:
    def __init__(self, text):
        self.text = text
        self.metrics = SimpleNamespace(latest_agent_invocation=SimpleNamespace(usage=TOKENS))

    def __str__(self):
        return self.text + "\n"


class FakeAgent:
    """Stands in for strands.Agent; `script(agent, prompt)` plays the model's turn."""

    def __init__(self, tools, messages, guard, script):
        self.tools, self.messages, self.guard, self.script = tools, messages, guard, script

    def __call__(self, prompt):
        self.messages.append({"role": "user", "content": [{"text": prompt}]})
        text = self.script(self, prompt)
        self.messages.append({"role": "assistant", "content": [{"text": text}]})
        return FakeResult(text)

    def call_tool(self, name, **tool_input):
        """Simulate the event loop asking the guard before a tool runs."""
        event = SimpleNamespace(tool_use={"name": name, "input": tool_input, "toolUseId": "t1"},
                                cancel_tool=False)
        self.guard.before_tool_call(event)
        return event.cancel_tool


@pytest.fixture
def harness(monkeypatch):
    state = SimpleNamespace(built=[], script=lambda a, p: "Xin chào", gateway_error=None)

    @contextmanager
    def fake_gateway(url, region):
        if state.gateway_error:
            raise gateway.GatewayUnavailable(state.gateway_error)
        yield list(GATEWAY_TOOLS)

    def fake_build(tools, messages, guard):
        built = FakeAgent(tools, messages, guard, state.script)
        state.built.append(built)
        return built

    monkeypatch.setattr(agent.gateway, "gateway_tools", fake_gateway)
    monkeypatch.setattr(agent, "build_agent", fake_build)
    monkeypatch.setattr(agent, "_conversation", [])
    return state


# ── Runtime entrypoint contract ──────────────────────────────────────────────

def test_prompt_returns_result_and_usage_with_gateway_calls(harness):
    def script(a, prompt):
        a.call_tool("TicketApi___listTickets", limit=100)
        a.call_tool("TicketApi___getTicket", id="TK-000001")
        return "Có 3 ticket quá hạn"

    harness.script = script
    response = agent.invoke({"prompt": "  Có ticket nào quá hạn không?  "}, CTX)
    assert set(response) == {"result", "usage"} and response["result"] == "Có 3 ticket quá hạn"
    usage = response["usage"]
    assert usage["gatewayToolCalls"] == 2 and usage["kbRetrievals"] == 0
    assert usage["inputTokens"] == 100 and usage["costUsd"] is not None  # model tokens only
    assert [t.tool_name for t in harness.built[0].tools] == [t.tool_name for t in GATEWAY_TOOLS]


def test_real_agent_gets_the_kb_tool_the_gateway_tools_and_the_guard():
    guard = gateway.ToolCallGuard(writes_allowed=False)
    built = agent.build_agent([], [{"role": "user", "content": [{"text": "Xin chào"}]}], guard)
    assert built.tool_names == ["retrieve_rules"]
    assert built.messages[0]["content"][0]["text"] == "Xin chào"
    assert built.hooks.has_callbacks()


@pytest.mark.parametrize("payload", [{}, {"prompt": ""}, {"prompt": "   "}, {"prompt": 42}, "text", None])
def test_invalid_payload_returns_error_without_model_call(harness, payload):
    assert "error" in agent.invoke(payload, CTX)
    assert harness.built == []


def test_prompt_length_limit(harness):
    assert "error" in agent.invoke({"prompt": "a" * (agent.MAX_PROMPT_CHARS + 1)}, CTX)
    assert harness.built == []


def test_ping_lists_gateway_tools_without_a_model_call(harness):
    result = agent.invoke({"action": "ping"}, CTX)
    assert result["result"] == "pong" and result["module"] == "04-gateway"
    assert result["modelName"] == "Amazon Ergo 1.0"
    assert result["gatewayTools"] == [t.tool_name for t in GATEWAY_TOOLS]
    assert harness.built == []


def test_ping_reports_gateway_error(harness):
    harness.gateway_error = "GATEWAY_NOT_CONFIGURED"
    result = agent.invoke({"action": "ping"}, CTX)
    assert result["gatewayError"] == "GATEWAY_NOT_CONFIGURED" and "gatewayTools" not in result


def test_entrypoint_is_registered():
    assert agent.app.handlers["main"] is agent.invoke


def test_without_gateway_the_agent_still_answers_rule_questions(harness):
    harness.gateway_error = "GATEWAY_UNAVAILABLE"
    response = agent.invoke({"prompt": "SLA ticket ưu tiên cao?"}, CTX)
    assert response["result"] == "Xin chào" and response["usage"]["gatewayToolCalls"] == 0
    assert harness.built[0].tools == []  # only LOCAL_TOOLS are added inside build_agent


def test_conversation_carries_over_between_prompts(harness):
    agent.invoke({"prompt": "Xin chào"}, CTX)
    agent.invoke({"prompt": "Cảm ơn"}, CTX)
    second = harness.built[1].messages
    assert [m["content"][0]["text"] for m in second if m["role"] == "user"] == ["Xin chào", "Cảm ơn"]


def test_failed_turn_does_not_change_the_conversation(harness):
    agent.invoke({"prompt": "Xin chào"}, CTX)

    def boom(a, prompt):
        raise RuntimeError("model error")

    harness.script = boom
    with pytest.raises(RuntimeError):
        agent.invoke({"prompt": "Lỗi"}, CTX)
    assert [m["content"][0]["text"] for m in agent._conversation if m["role"] == "user"] == ["Xin chào"]


# ── write confirmation ───────────────────────────────────────────────────────

PREVIEW = ("Tiêu đề: Cảm biến kho lạnh Bình Dương vượt ngưỡng\nMức ưu tiên: Cao\n"
           "Xác nhận tạo ticket này?")


def test_create_needs_a_preview_then_a_yes(harness):
    attempts = []

    def script(a, prompt):
        attempts.append(a.call_tool("TicketApi___createTicket", title="x"))
        return PREVIEW if prompt.startswith("Tạo") else "Đã tạo TK-000009"

    harness.script = script
    first = agent.invoke({"prompt": "Tạo ticket: cảm biến kho lạnh Bình Dương vượt ngưỡng"}, CTX)
    assert attempts[0] == gateway.CONFIRMATION_REQUIRED  # same turn as the request: blocked
    assert first["usage"]["gatewayToolCalls"] == 0

    second = agent.invoke({"prompt": "Có, tạo đi"}, CTX)
    assert attempts[1] is False  # confirmed: the call goes to the Gateway
    assert second["usage"]["gatewayToolCalls"] == 1


def test_yes_without_a_preview_does_not_unlock_writes(harness):
    attempts = []

    def script(a, prompt):
        attempts.append(a.call_tool("TicketApi___updateTicket", id="TK-000003", status="done"))
        return "OK"

    harness.script = script
    agent.invoke({"prompt": "Có"}, CTX)
    assert attempts == [gateway.CONFIRMATION_REQUIRED]


def test_confirmation_is_good_for_one_turn_only(harness):
    attempts = []
    replies = iter([PREVIEW, "Đã tạo TK-000009", "Đã cập nhật"])

    def script(a, prompt):
        if prompt != "Tạo ticket":
            attempts.append(a.call_tool("TicketApi___createTicket", title="x"))
        return next(replies)

    harness.script = script
    agent.invoke({"prompt": "Tạo ticket"}, CTX)
    agent.invoke({"prompt": "Đồng ý"}, CTX)
    agent.invoke({"prompt": "Ok"}, CTX)  # last answer was not a preview
    assert attempts == [False, gateway.CONFIRMATION_REQUIRED]


def test_reads_are_never_blocked():
    guard = gateway.ToolCallGuard(writes_allowed=False)
    for name in ("TicketApi___listTickets", "TicketApi___getTicket"):
        event = SimpleNamespace(tool_use={"name": name, "input": {}}, cancel_tool=False)
        guard.before_tool_call(event)
        assert event.cancel_tool is False
    local = SimpleNamespace(tool_use={"name": "retrieve_rules", "input": {}}, cancel_tool=False)
    guard.before_tool_call(local)
    assert guard.gateway_calls == 2 and guard.blocked_writes == 0  # local tools are not Gateway calls


@pytest.mark.parametrize("prompt, expected", [
    ("Có", True), ("có, tạo đi", True), ("Đồng ý", True), ("Xác nhận", True), ("OK", True),
    ("ok luôn", True), ("Yes", True), ("Đúng rồi", True), ("Được", True), ("Tạo đi", True),
    ("Không", False), ("Có nhưng chưa tạo", False), ("Hủy", False), ("Đừng tạo", False),
    ("Không đồng ý", False), ("Ok không?", False), ("Tạo ticket mới", False), ("", False),
    ("Cô ấy nói vậy", False), ("Đổi ưu tiên thành thấp", False),
])
def test_is_confirmation(prompt, expected):
    assert gateway.is_confirmation(prompt) is expected


def test_asked_for_confirmation_reads_the_last_assistant_message():
    messages = [{"role": "assistant", "content": [{"text": PREVIEW}]},
                {"role": "user", "content": [{"text": "Có"}]}]
    assert gateway.asked_for_confirmation(messages)
    assert not gateway.asked_for_confirmation(messages + [{"role": "assistant", "content": [{"text": "Đã tạo"}]}])
    assert not gateway.asked_for_confirmation([])
    tool_only = [{"role": "assistant", "content": [{"toolUse": {"name": "x"}}]}]
    assert not gateway.asked_for_confirmation(tool_only)


def test_guard_uses_the_strands_hook_event():
    registry = SimpleNamespace(calls=[])
    registry.add_callback = lambda event, callback: registry.calls.append((event, callback))
    guard = gateway.ToolCallGuard(writes_allowed=True)
    guard.register_hooks(registry)
    assert registry.calls == [(BeforeToolCallEvent, guard.before_tool_call)]


# ── Gateway session ──────────────────────────────────────────────────────────

class FakeMCP:
    def __init__(self, pages=None, start_error=None):
        self.pages = pages or [list(GATEWAY_TOOLS)]
        self.start_error, self.started, self.stopped, self.tokens = start_error, False, False, []

    def start(self):
        if self.start_error:
            raise self.start_error
        self.started = True

    def list_tools_sync(self, token=None):
        self.tokens.append(token)
        index = 0 if token is None else int(token)
        page = list(self.pages[index])
        nxt = str(index + 1) if index + 1 < len(self.pages) else None
        return _Page(page, nxt)

    def stop(self, *args):
        self.stopped = True


class _Page(list):
    def __init__(self, items, token):
        super().__init__(items)
        self.pagination_token = token


def test_gateway_not_configured():
    with pytest.raises(gateway.GatewayUnavailable) as error:
        with gateway.gateway_tools("", "ap-southeast-1", client_factory=lambda u, r: FakeMCP()):
            pass
    assert error.value.code == "GATEWAY_NOT_CONFIGURED"


def test_gateway_connection_failure_is_reported_and_closed():
    client = FakeMCP(start_error=OSError("refused"))
    with pytest.raises(gateway.GatewayUnavailable) as error:
        with gateway.gateway_tools("https://gw.example.com/mcp", "ap-southeast-1", client_factory=lambda u, r: client):
            pass
    assert error.value.code == "GATEWAY_UNAVAILABLE" and client.stopped


def test_gateway_tools_are_filtered_paginated_and_closed():
    client = FakeMCP(pages=[[GATEWAY_TOOLS[0], FakeTool("x_amz_bedrock_agentcore_search")],
                            [GATEWAY_TOOLS[1], FakeTool("OtherTarget___deleteAll")]])
    seen = {}

    def factory(url, region):
        seen.update(url=url, region=region)
        return client

    with gateway.gateway_tools("https://gw.example.com/mcp", "ap-southeast-1", client_factory=factory) as tools:
        assert [t.tool_name for t in tools] == ["TicketApi___listTickets", "TicketApi___getTicket"]
        assert not client.stopped
    assert client.stopped and client.tokens == [None, "1"]
    assert seen == {"url": "https://gw.example.com/mcp", "region": "ap-southeast-1"}


def test_mcp_client_uses_sigv4_for_bedrock_agentcore(monkeypatch):
    captured = {}

    def fake_transport(**kwargs):
        captured.update(kwargs)
        return "transport"

    import mcp_proxy_for_aws.client as proxy
    monkeypatch.setattr(proxy, "aws_iam_streamablehttp_client", fake_transport)
    client = gateway._mcp_client("https://gw.example.com/mcp", "ap-southeast-1")
    assert client._transport_callable() == "transport"
    assert captured == {"endpoint": "https://gw.example.com/mcp", "aws_service": "bedrock-agentcore",
                        "aws_region": "ap-southeast-1"}


# ── prompt ───────────────────────────────────────────────────────────────────

def test_prompt_names_the_gateway_tools_and_the_write_rules():
    prompt = agent.SYSTEM_PROMPT
    for op in ("listTickets", "getTicket", "createTicket", "updateTicket"):
        assert f"TicketApi___{op}" in prompt
    assert "Xác nhận tạo ticket này?" in prompt and "Xác nhận cập nhật ticket này?" in prompt
    assert "CONFIRMATION_REQUIRED" in prompt and "OneX Agent" in prompt
    assert "read-only in this version" not in prompt
    assert "get_queue_summary" not in prompt and "list_tickets" not in prompt


def test_prompt_keeps_module_03_rules():
    prompt = agent.SYSTEM_PROMPT
    assert "retrieve_rules" in prompt and "Nguồn:" in prompt
    assert "4 giờ" not in prompt and "24 giờ" not in prompt and "72 giờ" not in prompt


def test_prompt_citation_example_points_to_a_real_section():
    if not KNOWLEDGE.exists():
        pytest.skip("module 03 not present")
    for citation in re.findall(r"\(Nguồn: ([\w.-]+#[\w-]+)\)", agent.SYSTEM_PROMPT):
        document, section = citation.split("#")
        assert (KNOWLEDGE / document.removesuffix(".md") / f"{section}.md").is_file(), citation


def test_hardcoded_tickets_are_gone():
    assert not (HERE / "tickets.py").exists()
    assert "import tickets" not in (HERE / "agent.py").read_text()


def test_knowledge_base_module_matches_module_03():
    original = HERE.parent / "03-kb" / "knowledge_base.py"
    if not original.exists():
        pytest.skip("module 03 not present")
    assert filecmp.cmp(original, HERE / "knowledge_base.py", shallow=False)


# ── config ───────────────────────────────────────────────────────────────────

class FakeSSM:
    def __init__(self, params=None):
        self.params, self.paths = params or {}, []

    def get_paginator(self, name):
        return self

    def paginate(self, Path, Recursive, WithDecryption):
        self.paths.append(Path)
        yield {"Parameters": [{"Name": f"{Path}/{k}", "Value": v} for k, v in self.params.items()]}


def test_gateway_url_from_ssm_wins_over_env():
    cfg = config.load_config({"ONEX_AGENT_GATEWAY_URL": "https://env.example.com/mcp"},
                             FakeSSM({"gateway_url": " https://gw.example.com/mcp "}))
    assert cfg.gateway_url == "https://gw.example.com/mcp" and cfg.source["gateway_url"] == "ssm"


def test_gateway_url_from_env_and_default():
    cfg = config.load_config({"SSM_ENABLED": "false", "ONEX_AGENT_GATEWAY_URL": "http://127.0.0.1:8090/mcp"})
    assert cfg.gateway_url == "http://127.0.0.1:8090/mcp" and cfg.source["gateway_url"] == "env"
    assert config.load_config({"SSM_ENABLED": "false"}).gateway_url == ""


@pytest.mark.parametrize("url", ["http://gw.example.com/mcp", "ftp://gw.example.com", "gw.example.com/mcp",
                                 "https://", "http://localhost.evil.com/mcp"])
def test_unsafe_gateway_url_is_ignored(url):
    cfg = config.load_config({"SSM_ENABLED": "false", "ONEX_AGENT_GATEWAY_URL": url})
    assert cfg.gateway_url == "" and cfg.source["gateway_url"] == "default"


def test_module_03_settings_still_load():
    cfg = config.load_config({}, FakeSSM({"model_id": "m", "knowledge_base_id": "KB1", "kb_num_results": "8"}))
    assert (cfg.model_id, cfg.knowledge_base_id, cfg.kb_num_results) == ("m", "KB1", 8)
    assert cfg.region == "ap-southeast-1"


# ── OpenAPI spec for the Gateway target ──────────────────────────────────────

def _domain_list(name):
    match = re.search(rf"export const {name} = Object\.freeze\(\[([^\]]*)\]\)", DOMAIN.read_text())
    return re.findall(r"'([^']+)'", match.group(1))


def _operations():
    return {op["operationId"]: (method, path, op) for path, item in SPEC["paths"].items()
            for method, op in item.items()}


def test_spec_is_valid_openapi():
    from openapi_spec_validator import validate
    document = json.loads(json.dumps(SPEC))
    document["servers"][0]["url"] = "https://abc123.execute-api.ap-southeast-1.amazonaws.com"
    validate(document)
    assert SPEC["servers"] == [{"url": "${TICKET_API_URL}"}]


def test_spec_exposes_exactly_four_tools():
    assert {k: v[:2] for k, v in _operations().items()} == {
        "listTickets": ("get", "/tickets"),
        "createTicket": ("post", "/tickets"),
        "getTicket": ("get", "/tickets/{id}"),
        "updateTicket": ("patch", "/tickets/{id}"),
    }


def test_spec_avoids_features_the_gateway_does_not_support():
    text = json.dumps(SPEC)
    for unsupported in ('"oneOf"', '"anyOf"', '"allOf"', '"$ref"', '"securitySchemes"', '"security"'):
        assert unsupported not in text, unsupported
    for _, _, op in _operations().values():
        for media in (op.get("requestBody") or {}).get("content", {}):
            assert media == "application/json"


def test_spec_matches_the_ticket_api_rules():
    ops = _operations()
    create = ops["createTicket"][2]["requestBody"]["content"]["application/json"]["schema"]
    assert sorted(create["required"]) == ["category", "description", "priority", "title"]
    assert create["additionalProperties"] is False
    assert create["properties"]["title"]["maxLength"] == 200
    assert create["properties"]["description"]["maxLength"] == 5000
    assert create["properties"]["category"]["enum"] == _domain_list("CATEGORIES")
    assert create["properties"]["priority"]["enum"] == _domain_list("PRIORITIES")

    update = ops["updateTicket"][2]["requestBody"]["content"]["application/json"]["schema"]
    assert sorted(update["properties"]) == sorted(re.findall(
        r"'(\w+)'", re.search(r"const PATCH_FIELDS = \[([^\]]*)\]", DOMAIN.read_text()).group(1)))
    assert "priority" not in update["properties"] and update["additionalProperties"] is False
    assert update["properties"]["status"]["enum"] == _domain_list("STATUSES")
    assert update["properties"]["resolverNote"]["maxLength"] == 2000

    params = {p["name"]: p for p in ops["listTickets"][2]["parameters"]}
    assert set(params) == {"status", "limit"} and params["limit"]["schema"]["maximum"] == 100


# ── packaging and IAM ────────────────────────────────────────────────────────

def test_dockerignore_ships_only_needed_files():
    allowed = [l for l in (HERE / "Dockerfile.dockerignore").read_text().splitlines() if l.startswith("!")]
    assert sorted(allowed) == sorted([
        "!04-gateway/requirements.txt", "!04-gateway/agent.py", "!04-gateway/config.py",
        "!04-gateway/gateway.py", "!04-gateway/knowledge_base.py",
        "!shared/onex_usage.py", "!shared/models.json"])


def test_dockerfile_copies_the_module_files():
    dockerfile = (HERE / "Dockerfile").read_text()
    assert "04-gateway/gateway.py" in dockerfile and "tickets.py" not in dockerfile
    assert "USER onex" in dockerfile and "python:3.13-slim" in dockerfile


def test_requirements_are_pinned():
    for line in (HERE / "requirements.txt").read_text().splitlines():
        if line and not line.startswith("#"):
            assert re.fullmatch(r"[a-z0-9-]+==[0-9.]+", line), line
    assert "mcp-proxy-for-aws==" in (HERE / "requirements.txt").read_text()


def _policy(name):
    return json.loads((HERE / "iam" / name).read_text())


def test_runtime_may_only_invoke_the_onex_gateway():
    (statement,) = _policy("runtime-gateway-policy.json")["Statement"]
    assert statement["Action"] == "bedrock-agentcore:InvokeGateway"
    assert statement["Resource"] == "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:gateway/${GATEWAY_ID}"


def test_gateway_role_is_trusted_by_agentcore_for_this_gateway_only():
    (statement,) = _policy("gateway-trust-policy.json")["Statement"]
    assert statement["Principal"] == {"Service": "bedrock-agentcore.amazonaws.com"}
    assert statement["Condition"]["StringEquals"] == {"aws:SourceAccount": "${ACCOUNT_ID}"}
    assert statement["Condition"]["ArnLike"]["aws:SourceArn"].endswith(":gateway/onex-agent-gateway-*")


def test_gateway_role_reads_only_the_connector_credentials():
    statements = _policy("gateway-outbound-oauth-policy.json")["Statement"]
    assert sorted(s["Action"] for s in statements) == [
        "bedrock-agentcore:GetResourceOauth2Token", "bedrock-agentcore:GetWorkloadAccessToken",
        "secretsmanager:GetSecretValue"]
    token = next(s for s in statements if s["Action"] == "bedrock-agentcore:GetResourceOauth2Token")
    assert token["Resource"][-1].endswith(":token-vault/default/oauth2credentialprovider/onex-connector")
    secret = next(s for s in statements if s["Action"] == "secretsmanager:GetSecretValue")
    assert secret["Resource"] == "${CONNECTOR_SECRET_ARN}"
    assert "*" not in json.dumps([s["Action"] for s in statements])
