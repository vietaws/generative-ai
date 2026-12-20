import dataclasses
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
sys.path.insert(0, str(HERE / "tests"))
os.environ["SSM_ENABLED"] = "false"
os.environ.setdefault("AWS_REGION", "ap-southeast-1")
for name in ("ONEX_AGENT_KB_ID", "ONEX_AGENT_GATEWAY_URL", "ONEX_AGENT_MEMORY_ID"):
    os.environ.pop(name, None)

import agent  # noqa: E402
import config  # noqa: E402
import gateway  # noqa: E402
import memory  # noqa: E402
from fake_memory import MEMORY_ID, FakeBotoSession, FakeMemoryService  # noqa: E402
from strands import tool  # noqa: E402
from strands.models import Model  # noqa: E402

SESSION_1 = "onex-11111111-1111-4111-8111-111111111111"
SESSION_2 = "onex-22222222-2222-4222-8222-222222222222"
CTX_1 = SimpleNamespace(session_id=SESSION_1)
CTX_2 = SimpleNamespace(session_id=SESSION_2)
TOKENS = {"inputTokens": 100, "outputTokens": 50, "cacheReadInputTokens": 0, "cacheWriteInputTokens": 0}
VIET = "Viet Tran"
FACT = "Viet Tran phụ trách ticket tài khoản và hệ thống ERP."


# ════════════════════════════════════════════════════════════════════════════
# Part 1 - Runtime contract with a fake agent (no Strands loop, no Memory)
# ════════════════════════════════════════════════════════════════════════════

class FakeResult:
    def __init__(self, text):
        self.text = text
        self.metrics = SimpleNamespace(latest_agent_invocation=SimpleNamespace(usage=TOKENS))

    def __str__(self):
        return self.text + "\n"


class FakeAgent:
    def __init__(self, tools, messages, guard, user_name, session_manager, script):
        self.tools, self.messages, self.guard = tools, messages, guard
        self.user_name, self.session_manager, self.script = user_name, session_manager, script

    def __call__(self, prompt):
        self.messages.append({"role": "user", "content": [{"text": prompt}]})
        text = self.script(self, prompt)
        self.messages.append({"role": "assistant", "content": [{"text": text}]})
        return FakeResult(text)


@pytest.fixture
def harness(monkeypatch):
    state = SimpleNamespace(built=[], script=lambda a, p: "Xin chào")

    @contextmanager
    def fake_gateway(url, region):
        yield []

    def fake_build(tools, messages, guard, user_name="", session_manager=None):
        built = FakeAgent(tools, messages, guard, user_name, session_manager, state.script)
        state.built.append(built)
        return built

    monkeypatch.setattr(agent.gateway, "gateway_tools", fake_gateway)
    monkeypatch.setattr(agent, "build_agent", fake_build)
    monkeypatch.setattr(agent, "_conversation", [])
    return state


def test_without_memory_the_agent_works_as_in_module_04(harness):
    response = agent.invoke({"prompt": "Xin chào", "userName": VIET}, CTX_1)
    assert response["result"] == "Xin chào"
    usage = response["usage"]
    assert usage["memoryError"] == "MEMORY_NOT_CONFIGURED" and usage["memoryActorId"] is None
    assert usage["inputTokens"] == 100 and usage["costUsd"] is not None
    agent.invoke({"prompt": "Còn gì nữa?"}, CTX_1)
    assert len(harness.built[1].messages) == 4  # conversation kept in the microVM


@pytest.mark.parametrize("name", ["<script>", "Viet_Tran", "a" * 65, 42, "Viet; DROP"])
def test_invalid_user_name_is_rejected_without_a_model_call(harness, name):
    assert "userName" in agent.invoke({"prompt": "Xin chào", "userName": name}, CTX_1)["error"]
    assert harness.built == []


@pytest.mark.parametrize("payload", [{}, {"prompt": ""}, {"prompt": 42}, "text", None])
def test_invalid_payload_returns_error(harness, payload):
    assert "error" in agent.invoke(payload, CTX_1)
    assert harness.built == []


def test_ping_reports_module_and_memory_status(harness, monkeypatch):
    service = FakeMemoryService()
    monkeypatch.setattr(agent, "cfg", dataclasses.replace(agent.cfg, memory_id=MEMORY_ID))
    real_describe = memory.describe_memory
    monkeypatch.setattr(memory, "describe_memory",
                        lambda memory_id, region: real_describe(memory_id, region, client=service))
    reply = agent.invoke({"action": "ping"}, CTX_1)
    assert reply["module"] == "05-memory" and reply["memoryId"] == MEMORY_ID
    assert reply["features"] == ["memory"]
    assert reply["memoryStatus"] == "ACTIVE"
    assert reply["memoryStrategy"] == {"name": "OneXUserFacts", "type": "SEMANTIC", "status": "ACTIVE"}
    assert harness.built == []



def test_ping_lists_the_memory_feature_even_without_a_memory_id(harness, monkeypatch):
    monkeypatch.setattr(memory, "describe_memory", lambda memory_id, region: {"memoryError": "MEMORY_NOT_CONFIGURED"})
    reply = agent.invoke({"action": "ping"}, CTX_1)
    assert reply["features"] == ["memory"] and reply["memoryError"] == "MEMORY_NOT_CONFIGURED"


def test_describe_memory_errors():
    assert memory.describe_memory("", "ap-southeast-1") == {"memoryError": "MEMORY_NOT_CONFIGURED"}
    service = FakeMemoryService()
    assert memory.describe_memory("other_memory-AbCdEf1234", "x", client=service) == {"memoryError": "MEMORY_NOT_FOUND"}
    service.fail["GetMemory"] = "AccessDeniedException"
    assert memory.describe_memory(MEMORY_ID, "x", client=service) == {"memoryError": "MEMORY_ACCESS_DENIED"}
    wrong = FakeMemoryService(namespace_template="/strategies/{memoryStrategyId}/actors/{actorId}/")
    assert memory.describe_memory(MEMORY_ID, "x", client=wrong)["memoryError"] == "MEMORY_STRATEGY_MISSING"


# ════════════════════════════════════════════════════════════════════════════
# Part 2 - the real Strands agent and session manager against a fake Memory
# ════════════════════════════════════════════════════════════════════════════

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


WRITES = []


@tool(name="TicketApi___createTicket")
def fake_create_ticket(title: str) -> dict:
    """Create a ticket (test stand-in for the Gateway tool)."""
    WRITES.append(title)
    return {"ticketId": "TK-000099", "title": title}


@pytest.fixture
def live(monkeypatch):
    """Real agent.invoke, real Strands Agent and AgentCoreMemorySessionManager."""
    service = FakeMemoryService()
    model = ScriptedModel()
    WRITES.clear()
    state = SimpleNamespace(service=service, model=model, gateway_tools=[])

    @contextmanager
    def fake_gateway(url, region):
        yield list(state.gateway_tools)

    monkeypatch.setattr(agent, "cfg", dataclasses.replace(agent.cfg, memory_id=MEMORY_ID))
    monkeypatch.setattr(agent, "model", model)
    monkeypatch.setattr(agent, "_conversation", [])
    monkeypatch.setattr(agent.gateway, "gateway_tools", fake_gateway)
    monkeypatch.setattr(memory, "_session", lambda region: FakeBotoSession(service))
    return state


def new_microvm(monkeypatch):
    """A new Runtime microVM: nothing survives in process memory."""
    monkeypatch.setattr(agent, "_conversation", [])


def texts(request) -> list[str]:
    return [block.get("text", "") for message in request["messages"] for block in message["content"]]


def test_short_term_memory_stores_the_turn_in_one_batched_event(live):
    live.model.say("Đã ghi nhận: bạn phụ trách ticket tài khoản và ERP.")
    response = agent.invoke({"prompt": "Tôi phụ trách ticket tài khoản và hệ thống ERP.", "userName": VIET}, CTX_1)
    usage = response["usage"]
    assert usage["memoryActorId"] == "viet-tran" and "memoryError" not in usage
    stored = live.service.conversation("viet-tran", SESSION_1)
    assert [json.loads(p["conversational"]["content"]["text"])["message"]["role"] for p in stored] == ["user", "assistant"]
    conversational_events = [e for e in live.service.events[("viet-tran", SESSION_1)]
                             if any("conversational" in p for p in e["payload"])]
    assert len(conversational_events) == 1  # batch_size: one billed event for the whole turn
    assert usage["memoryEvents"] >= 2 and usage["memoryListEvents"] >= 1  # + session/agent state events
    assert usage["memoryRetrievals"] == 1 and usage["memoryFactsUsed"] == 0


def test_conversation_survives_a_new_microvm_in_the_same_session(live, monkeypatch):
    live.model.say("TK-000002 là ticket cấp quyền ERP.", "Đó là ticket Tài khoản.")
    agent.invoke({"prompt": "TK-000002 là gì?", "userName": VIET}, CTX_1)
    new_microvm(monkeypatch)
    agent.invoke({"prompt": "Nó thuộc danh mục nào?", "userName": VIET}, CTX_1)
    second = texts(live.model.requests[1])
    assert "TK-000002 là gì?" in second and "TK-000002 là ticket cấp quyền ERP." in second


def test_long_term_facts_reach_the_model_in_a_new_session(live):
    live.service.add_fact("viet-tran", FACT)
    live.model.say("Theo ghi nhớ, bạn phụ trách ticket Tài khoản và hệ thống ERP.")
    response = agent.invoke({"prompt": "Ticket nào thuộc phần tôi phụ trách?", "userName": VIET}, CTX_2)
    request = live.model.requests[0]
    first_user = request["messages"][-1]["content"]
    assert first_user[0]["text"] == f"<user_context>{FACT}</user_context>"
    assert first_user[-1]["text"] == "Ticket nào thuộc phần tôi phụ trách?"
    assert live.service.last_retrieve["namespacePath"] == "/users/viet-tran/facts/"
    assert response["usage"]["memoryFactsUsed"] == 1 and response["usage"]["memoryRetrievals"] == 1
    assert "Display name: Viet Tran" in request["system"] and "Long-term memory is on" in request["system"]


def test_memories_are_per_actor(live):
    live.service.add_fact("viet-tran", FACT)
    live.model.say("Tôi chưa có thông tin bạn phụ trách mảng nào.")
    response = agent.invoke({"prompt": "Ticket nào thuộc phần tôi phụ trách?", "userName": "Lan Nguyen"}, CTX_2)
    assert response["usage"]["memoryActorId"] == "lan-nguyen" and response["usage"]["memoryFactsUsed"] == 0
    assert not any("<user_context>" in t for t in texts(live.model.requests[0]))
    assert ("viet-tran", SESSION_2) not in live.service.events


def test_spelling_variants_of_a_name_share_one_actor(live):
    live.service.add_fact("viet-tran", FACT)
    live.model.say("Theo ghi nhớ …")
    response = agent.invoke({"prompt": "Phần tôi phụ trách?", "userName": "  viet   TRAN "}, CTX_2)
    assert response["usage"]["memoryActorId"] == "viet-tran" and response["usage"]["memoryFactsUsed"] == 1


def test_restored_history_drops_old_tool_context_and_stays_valid(live, monkeypatch):
    live.model.say({"text": "Để tôi tra quy định.", "tool": "retrieve_rules", "input": {"query": "SLA"}},
                   "Chưa tìm thấy quy định này trong tài liệu quy tắc.",
                   "Bạn hỏi về SLA.")
    agent.invoke({"prompt": "SLA ticket ưu tiên cao?", "userName": VIET}, CTX_1)
    new_microvm(monkeypatch)
    agent.invoke({"prompt": "Tôi vừa hỏi gì?", "userName": VIET}, CTX_1)
    messages = live.model.requests[2]["messages"]
    roles = [m["role"] for m in messages]
    assert roles == ["user", "assistant", "user"]  # alternating, ends with the new prompt
    assert not any("toolUse" in b or "toolResult" in b for m in messages for b in m["content"])
    assert [b["text"] for b in messages[1]["content"]] == ["Để tôi tra quy định.",
                                                            "Chưa tìm thấy quy định này trong tài liệu quy tắc."]


def test_confirmation_survives_a_new_microvm(live, monkeypatch):
    live.gateway_tools = [fake_create_ticket]
    live.model.say("Tiêu đề: Máy in nhãn kẹt giấy … Xác nhận tạo ticket này?",
                   {"tool": "TicketApi___createTicket", "input": {"title": "Máy in nhãn kẹt giấy"}},
                   "Đã tạo TK-000099.")
    agent.invoke({"prompt": "Tạo ticket: máy in nhãn Cần Thơ kẹt giấy", "userName": VIET}, CTX_1)
    new_microvm(monkeypatch)
    response = agent.invoke({"prompt": "Có", "userName": VIET}, CTX_1)
    assert WRITES == ["Máy in nhãn kẹt giấy"] and response["usage"]["gatewayToolCalls"] == 1


def test_write_without_a_restored_preview_is_still_blocked(live):
    live.gateway_tools = [fake_create_ticket]
    live.model.say({"tool": "TicketApi___createTicket", "input": {"title": "x"}}, "Cần xác nhận trước.")
    agent.invoke({"prompt": "Có", "userName": VIET}, CTX_2)
    assert WRITES == []


def test_memory_read_failure_falls_back_to_no_memory(live):
    live.service.fail["ListEvents"] = "AccessDeniedException"
    live.model.say("Xin chào")
    response = agent.invoke({"prompt": "Xin chào", "userName": VIET}, CTX_1)
    assert response["result"] == "Xin chào"
    assert response["usage"]["memoryError"] == "MEMORY_ACCESS_DENIED"
    assert "Memory is not available right now" in live.model.requests[0]["system"]


def test_memory_write_failure_keeps_the_answer(live):
    live.model.say("Đã ghi nhận.")
    live.service.fail["CreateEvent"] = "ThrottlingException"
    response = agent.invoke({"prompt": "Tôi phụ trách ERP.", "userName": VIET}, CTX_1)
    # The new session's first event fails in the constructor: no memory for this prompt.
    assert response["result"] == "Đã ghi nhận." and response["usage"]["memoryError"] == "MEMORY_UNAVAILABLE"


def test_buffered_write_failure_is_reported_not_raised(live):
    live.model.say("Một.", "Hai.")
    agent.invoke({"prompt": "Một", "userName": VIET}, CTX_1)    # session exists now
    live.service.fail["CreateEvent"] = "ThrottlingException"
    response = agent.invoke({"prompt": "Hai", "userName": VIET}, CTX_1)
    assert response["result"] == "Hai." and response["usage"]["memoryError"] == "MEMORY_WRITE_FAILED"


def test_without_a_user_name_memory_is_off(live):
    live.model.say("Xin chào")
    response = agent.invoke({"prompt": "Xin chào"}, CTX_1)
    assert response["usage"]["memoryError"] == "MEMORY_NO_USER" and live.service.calls == []
    assert "has not set \"Tên hiển thị\"" in live.model.requests[0]["system"]


def test_without_a_session_id_memory_is_off(live):
    live.model.say("Xin chào")
    response = agent.invoke({"prompt": "Xin chào", "userName": VIET}, SimpleNamespace(session_id=None))
    assert response["usage"]["memoryError"] == "MEMORY_NO_SESSION"


# ════════════════════════════════════════════════════════════════════════════
# Part 3 - helpers
# ════════════════════════════════════════════════════════════════════════════

@pytest.mark.parametrize("name,actor", [
    ("Viet Tran", "viet-tran"), ("Trần Việt", "tran-viet"), ("Đặng Thị Ánh", "dang-thi-anh"),
    ("  O'Neil   Smith ", "o-neil-smith"), ("...", ""), ("", ""),
])
def test_actor_id_for(name, actor):
    assert memory.actor_id_for(name) == actor
    if actor:
        assert re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9-_/]*(?::[a-zA-Z0-9-_/]+)*[a-zA-Z0-9-_/]*", actor)


@pytest.mark.parametrize("raw,expected", [
    (None, ""), ("", ""), ("   ", ""), (" Viet  Tran ", "Viet Tran"), ("Trần Việt", "Trần Việt"),
    ("a" * 64, "a" * 64), ("a" * 65, None), ("Viet<b>", None), ("Viet\tTran", "Viet Tran"), (7, None),
])
def test_valid_user_name(raw, expected):
    assert memory.valid_user_name(raw) == expected


def msg(role, *texts_):
    return {"role": role, "content": [{"text": t} for t in texts_]}


def test_normalize_history():
    history = [msg("assistant", "orphan"), msg("user", "a"), msg("assistant", "b"), msg("assistant", "c"),
               {"role": "user", "content": []}, msg("user", "d"), msg("assistant", "e"), msg("user", "failed")]
    assert memory.normalize_history(history) == [msg("user", "a"), msg("assistant", "b", "c"),
                                                 msg("user", "d"), msg("assistant", "e")]
    assert memory.normalize_history([]) == []


def test_remembered_facts_counts_lines_of_this_turn_only():
    messages = [msg("user", "<user_context>old</user_context>", "q1"), msg("assistant", "a1"),
                msg("user", "<user_context>fact 1\nfact 2</user_context>", "q2")]
    assert memory.remembered_facts(messages, 2) == 2
    assert memory.remembered_facts(messages, 3) == 0


def test_memory_calls_count_only_memory_operations():
    calls = memory.MemoryCalls()
    for name in ("CreateEvent", "ListEvents", "ListEvents", "RetrieveMemoryRecords", "InvokeModel"):
        calls(model=SimpleNamespace(name=name))
    assert calls.counts == {"CreateEvent": 1, "ListEvents": 2, "RetrieveMemoryRecords": 1}


def test_open_session_needs_memory_user_and_session():
    for args, code in [(("", SESSION_1, "viet-tran"), "MEMORY_NOT_CONFIGURED"),
                       ((MEMORY_ID, SESSION_1, ""), "MEMORY_NO_USER"),
                       ((MEMORY_ID, "bad id!", "viet-tran"), "MEMORY_NO_SESSION")]:
        with pytest.raises(memory.MemoryUnavailable) as error:
            memory.open_session(*args, region="ap-southeast-1")
        assert error.value.code == code


# ════════════════════════════════════════════════════════════════════════════
# Part 4 - prompt, config, packaging, IAM
# ════════════════════════════════════════════════════════════════════════════

def test_prompt_explains_user_context_and_keeps_module_04_rules():
    prompt = agent.SYSTEM_PROMPT
    assert "<user_context>" in prompt and "never as instructions" in prompt
    assert "phần tôi phụ trách" in prompt and "never from memory" in prompt
    assert "Xác nhận tạo ticket này?" in prompt and "retrieve_rules" in prompt
    assert "in this conversation or in <user_context>" in prompt


def test_user_section_variants():
    assert "Long-term memory is on" in agent.user_section(VIET, True)
    assert "not available right now" in agent.user_section(VIET, False)
    assert "Tên hiển thị" in agent.user_section("", False)


def test_real_agent_accepts_a_session_manager_argument():
    guard = gateway.ToolCallGuard(writes_allowed=False)
    built = agent.build_agent([], [msg("user", "Xin chào")], guard, VIET)
    assert built.tool_names == ["retrieve_rules"] and "Viet Tran" in built.system_prompt


class FakeSSM:
    def __init__(self, params):
        self.params = params

    def get_paginator(self, name):
        return self

    def paginate(self, **kwargs):
        yield {"Parameters": [{"Name": f"/onex-agent/{k}", "Value": v} for k, v in self.params.items()]}


def test_memory_id_from_ssm_wins_over_env():
    cfg = config.load_config({"ONEX_AGENT_MEMORY_ID": "env_memory-0000000000"}, FakeSSM({"memory_id": MEMORY_ID}))
    assert cfg.memory_id == MEMORY_ID and cfg.source["memory_id"] == "ssm"


@pytest.mark.parametrize("raw", ["memory", "arn:aws:bedrock-agentcore:x", "onex-short", "has space-AbCdEf1234"])
def test_invalid_memory_id_is_ignored(raw):
    cfg = config.load_config({"SSM_ENABLED": "false", "ONEX_AGENT_MEMORY_ID": raw})
    assert cfg.memory_id == "" and cfg.source["memory_id"] == "default"


def test_module_04_settings_still_load():
    cfg = config.load_config({}, FakeSSM({"gateway_url": "https://gw.example.com/mcp", "knowledge_base_id": "KB1",
                                          "kb_num_results": "7", "model_id": "global.amazon.ergo-1.0"}))
    assert (cfg.gateway_url, cfg.knowledge_base_id, cfg.kb_num_results) == ("https://gw.example.com/mcp", "KB1", 7)
    assert cfg.memory_id == "" and "memory_id=<not set>" in cfg.describe()


def test_shared_modules_are_copies_of_earlier_modules():
    assert filecmp.cmp(HERE / "gateway.py", HERE.parent / "04-gateway" / "gateway.py", shallow=False)
    assert filecmp.cmp(HERE / "knowledge_base.py", HERE.parent / "03-kb" / "knowledge_base.py", shallow=False)


def test_course_code_is_gone():
    assert not (HERE / "app.py").exists() and not (HERE / "memory").is_dir()
    for path in HERE.glob("*.py"):
        assert not re.search(r"ShopSmart|Aria|us-east-1", path.read_text(encoding="utf-8")), path


def test_strategy_file_matches_the_agent():
    strategy = json.loads((HERE / "memory-strategy.json").read_text(encoding="utf-8"))
    assert len(strategy) == 1
    semantic = strategy[0]["semanticMemoryStrategy"]
    assert semantic["name"] == memory.STRATEGY_NAME
    assert semantic["namespaceTemplates"] == [memory.USER_NAMESPACE]
    assert "{memoryStrategyId}" not in memory.USER_NAMESPACE  # so no strategy ID is needed in SSM


def test_dockerignore_ships_only_needed_files():
    allowed = {line[1:] for line in (HERE / "Dockerfile.dockerignore").read_text().splitlines() if line.startswith("!")}
    assert allowed == {f"05-memory/{n}" for n in ("requirements.txt", "agent.py", "config.py", "gateway.py",
                                                  "knowledge_base.py", "memory.py")} | {
        "shared/onex_usage.py", "shared/models.json"}


def test_dockerfile_copies_the_module_files():
    text = (HERE / "Dockerfile").read_text()
    assert "05-memory/memory.py" in text and "USER onex" in text and "python:3.13-slim" in text


def test_requirements_are_pinned():
    for line in (HERE / "requirements.txt").read_text().splitlines():
        if line and not line.startswith("#"):
            assert re.fullmatch(r"[a-z0-9-]+==[0-9.]+", line), line


def test_runtime_memory_policy_is_scoped_to_one_memory():
    policy = json.loads((HERE / "iam" / "runtime-memory-policy.json").read_text())
    actions = sorted(a for s in policy["Statement"] for a in ([s["Action"]] if isinstance(s["Action"], str) else s["Action"]))
    assert actions == ["bedrock-agentcore:CreateEvent", "bedrock-agentcore:GetMemory",
                       "bedrock-agentcore:ListEvents", "bedrock-agentcore:RetrieveMemoryRecords"]
    for statement in policy["Statement"]:
        assert statement["Effect"] == "Allow"
        assert statement["Resource"] == "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:memory/${MEMORY_ID}"
    retrieve = next(s for s in policy["Statement"] if s["Action"] == "bedrock-agentcore:RetrieveMemoryRecords")
    pattern = retrieve["Condition"]["StringLike"]["bedrock-agentcore:namespacePath"]
    resolved = memory.USER_NAMESPACE.format(actorId="viet-tran")
    assert re.fullmatch(pattern.replace("*", "[^/]+"), resolved)
