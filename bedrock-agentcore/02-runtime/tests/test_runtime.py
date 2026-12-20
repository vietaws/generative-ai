import filecmp
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
os.environ["SSM_ENABLED"] = "false"
os.environ.setdefault("AWS_REGION", "ap-southeast-1")

import agent  # noqa: E402
import config  # noqa: E402


class FakeAgent:
    def __init__(self, text="Xin chào"):
        self.text, self.calls = text, []

    def __call__(self, prompt):
        self.calls.append(prompt)
        return _Result(self.text)


class _Result:
    def __init__(self, text):
        self.text = text

    def __str__(self):
        return self.text + "\n"


CTX = SimpleNamespace(session_id="s" * 40)


@pytest.fixture
def fake(monkeypatch):
    stub = FakeAgent()
    monkeypatch.setattr(agent, "agent", stub)
    return stub


def test_prompt_returns_result_text(fake):
    response = agent.invoke({"prompt": "  Tóm tắt hàng đợi  "}, CTX)
    assert response["result"] == "Xin chào" and set(response) == {"result", "usage"}
    assert fake.calls == ["Tóm tắt hàng đợi"]


@pytest.mark.parametrize("payload", [{}, {"prompt": ""}, {"prompt": "   "}, {"prompt": 42}, "text", None])
def test_invalid_payload_returns_error_without_model_call(fake, payload):
    assert "error" in agent.invoke(payload, CTX)
    assert fake.calls == []


def test_prompt_length_limit(fake):
    assert "error" in agent.invoke({"prompt": "a" * (agent.MAX_PROMPT_CHARS + 1)}, CTX)
    assert fake.calls == []


def test_ping_skips_the_model(fake):
    result = agent.invoke({"action": "ping"}, CTX)
    assert result["result"] == "pong" and result["module"] == "02-runtime"
    assert result["sessionId"] == CTX.session_id
    assert fake.calls == []


def test_entrypoint_is_registered():
    assert agent.app.handlers["main"] is agent.invoke


def test_real_agent_has_the_ticket_tools():
    assert set(agent.Agent(tools=agent.TOOLS, callback_handler=None).tool_names) == {
        "list_tickets", "get_ticket", "get_queue_summary"}


def test_ticket_data_matches_module_01():
    original = HERE.parent / "01-first-agent" / "tickets.py"
    if not original.exists():
        pytest.skip("module 01 not present")
    assert filecmp.cmp(original, HERE / "tickets.py", shallow=False)


# ── config precedence ────────────────────────────────────────────────────────

class FakeSSM:
    def __init__(self, params=None, error=None):
        self.params, self.error, self.paths = params or {}, error, []

    def get_paginator(self, name):
        assert name == "get_parameters_by_path"
        return self

    def paginate(self, Path, Recursive, WithDecryption):
        self.paths.append(Path)
        if self.error:
            raise self.error
        yield {"Parameters": [{"Name": f"{Path}/{k}", "Value": v} for k, v in self.params.items()]}


def test_ssm_wins_over_env_and_default():
    ssm = FakeSSM({"model_id": "from-ssm"})
    cfg = config.load_config({"ONEX_AGENT_MODEL_ID": "from-env", "AWS_REGION": "ap-southeast-1"}, ssm)
    assert (cfg.model_id, cfg.source["model_id"]) == ("from-ssm", "ssm")
    assert ssm.paths == ["/onex-agent"]


def test_env_used_when_ssm_has_no_value():
    cfg = config.load_config({"ONEX_AGENT_MODEL_ID": "from-env"}, FakeSSM({}))
    assert (cfg.model_id, cfg.source["model_id"]) == ("from-env", "env")


def test_default_when_ssm_fails():
    cfg = config.load_config({}, FakeSSM(error=RuntimeError("AccessDenied")))
    assert cfg.model_id == config.DEFAULTS["model_id"] and cfg.source["model_id"] == "default"
    assert cfg.region == "ap-southeast-1"


def test_ssm_disabled_never_calls_ssm():
    ssm = FakeSSM({"model_id": "from-ssm"})
    cfg = config.load_config({"SSM_ENABLED": "false"}, ssm)
    assert ssm.paths == [] and cfg.source["model_id"] == "default"


def test_custom_prefix_and_region():
    ssm = FakeSSM({"model_id": "x"})
    cfg = config.load_config({"SSM_PREFIX": "/demo/", "AWS_REGION": "us-west-2"}, ssm)
    assert ssm.paths == ["/demo"] and cfg.region == "us-west-2" and cfg.ssm_prefix == "/demo"


def test_prompt_response_includes_usage(monkeypatch):
    usage = {"inputTokens": 100, "outputTokens": 50, "cacheReadInputTokens": 900, "cacheWriteInputTokens": 0}

    class Result:
        metrics = SimpleNamespace(latest_agent_invocation=SimpleNamespace(usage=usage))

        def __str__(self):
            return "Có 3 ticket quá hạn"

    monkeypatch.setattr(agent, "agent", lambda prompt: Result())
    response = agent.invoke({"prompt": "Có ticket nào quá hạn không?"}, CTX)
    assert response["result"] == "Có 3 ticket quá hạn"
    report = response["usage"]
    assert report["modelId"] == agent.cfg.model_id
    assert report["inputTokens"] == 1000 and report["outputTokens"] == 50
    assert report["latencyMs"] >= 0 and report["costUsd"] is not None


def test_ping_reports_model_name(fake):
    assert agent.invoke({"action": "ping"}, CTX)["modelName"] == "Amazon Ergo 1.0"


def test_default_model_is_shared_catalog_default():
    from onex_usage import default_model_id
    assert config.DEFAULTS["model_id"] == default_model_id() == "global.amazon.ergo-1.0"


def test_dockerignore_ships_only_needed_files():
    allowed = [l for l in (HERE / "Dockerfile.dockerignore").read_text().splitlines() if l.startswith("!")]
    assert sorted(allowed) == sorted(["!02-runtime/requirements.txt", "!02-runtime/agent.py", "!02-runtime/config.py",
                                      "!02-runtime/tickets.py", "!shared/onex_usage.py", "!shared/models.json"])
