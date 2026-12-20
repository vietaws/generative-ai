import filecmp
import json
import os
import re
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from botocore.exceptions import ClientError, EndpointConnectionError

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
os.environ["SSM_ENABLED"] = "false"
os.environ.setdefault("AWS_REGION", "ap-southeast-1")
os.environ.pop("ONEX_AGENT_KB_ID", None)

import agent  # noqa: E402
import config  # noqa: E402
from knowledge_base import MAX_QUERY_CHARS, RulesRetriever, citation_from_uri  # noqa: E402

KNOWLEDGE = HERE / "knowledge"
CTX = SimpleNamespace(session_id="s" * 40)


# ── fakes ────────────────────────────────────────────────────────────────────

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


class FakeBedrock:
    def __init__(self, results=None, error=None):
        self.results, self.error, self.requests = results or [], error, []

    def retrieve(self, **request):
        self.requests.append(request)
        if self.error:
            raise self.error
        return {"retrievalResults": self.results}


def chunk(key, text, score=0.9):
    return {"content": {"text": text}, "score": score,
            "location": {"type": "S3", "s3Location": {"uri": f"s3://onex-agent-kb-123/{key}"}}}


def client_error(code):
    return ClientError({"Error": {"Code": code, "Message": "x"}}, "Retrieve")


@pytest.fixture
def fake(monkeypatch):
    stub = FakeAgent()
    monkeypatch.setattr(agent, "agent", stub)
    return stub


# ── Runtime entrypoint contract (unchanged from module 02) ───────────────────

def test_prompt_returns_result_text_and_usage(fake):
    response = agent.invoke({"prompt": "  Ticket ưu tiên cao có SLA bao lâu?  "}, CTX)
    assert response["result"] == "Xin chào" and set(response) == {"result", "usage"}
    assert fake.calls == ["Ticket ưu tiên cao có SLA bao lâu?"]
    assert response["usage"]["kbRetrievals"] == 0


@pytest.mark.parametrize("payload", [{}, {"prompt": ""}, {"prompt": "   "}, {"prompt": 42}, "text", None])
def test_invalid_payload_returns_error_without_model_call(fake, payload):
    assert "error" in agent.invoke(payload, CTX)
    assert fake.calls == []


def test_prompt_length_limit(fake):
    assert "error" in agent.invoke({"prompt": "a" * (agent.MAX_PROMPT_CHARS + 1)}, CTX)
    assert fake.calls == []


def test_ping_skips_the_model_and_reports_kb(fake):
    result = agent.invoke({"action": "ping"}, CTX)
    assert result["result"] == "pong" and result["module"] == "03-kb"
    assert result["modelName"] == "Amazon Ergo 1.0"
    assert result["knowledgeBaseId"] is None  # not configured in tests
    assert fake.calls == []


def test_entrypoint_is_registered():
    assert agent.app.handlers["main"] is agent.invoke


def test_usage_counts_kb_retrievals_per_prompt(monkeypatch):
    bedrock = FakeBedrock([chunk("02-uu-tien-sla/sla-theo-do-uu-tien.md", "Cao: 4 giờ")])
    retriever = RulesRetriever("KB123", 5, "ap-southeast-1", client=bedrock)
    monkeypatch.setattr(agent, "rules", retriever)
    tokens = {"inputTokens": 100, "outputTokens": 50, "cacheReadInputTokens": 0, "cacheWriteInputTokens": 0}

    class Result:
        metrics = SimpleNamespace(latest_agent_invocation=SimpleNamespace(usage=tokens))

        def __str__(self):
            return "SLA Cao là 4 giờ (Nguồn: 02-uu-tien-sla.md#sla-theo-do-uu-tien)"

    def two_lookups(prompt):
        retriever.retrieve("SLA ticket ưu tiên cao")
        retriever.retrieve("leo thang ticket cao quá hạn")
        return Result()

    monkeypatch.setattr(agent, "agent", two_lookups)
    first = agent.invoke({"prompt": "SLA?"}, CTX)["usage"]
    assert first["kbRetrievals"] == 2 and first["inputTokens"] == 100
    assert first["costUsd"] is not None  # model tokens only

    monkeypatch.setattr(agent, "agent", lambda prompt: Result())
    assert agent.invoke({"prompt": "Cảm ơn"}, CTX)["usage"]["kbRetrievals"] == 0  # reset per prompt


# ── tools and prompt ─────────────────────────────────────────────────────────

def test_agent_has_kb_tool_plus_ticket_tools():
    names = set(agent.Agent(tools=agent.TOOLS, callback_handler=None).tool_names)
    assert names == {"retrieve_rules", "list_tickets", "get_ticket", "get_queue_summary"}


def test_inline_rules_left_the_prompt():
    prompt = agent.SYSTEM_PROMPT
    assert "Quy tắc ticket" not in prompt
    assert "4 giờ" not in prompt and "24 giờ" not in prompt and "72 giờ" not in prompt
    assert "trưởng bộ phận" not in prompt.lower()
    assert "retrieve_rules" in prompt and "Nguồn:" in prompt


def test_prompt_citation_example_points_to_a_real_section():
    for citation in re.findall(r"\(Nguồn: ([\w.-]+#[\w-]+)\)", agent.SYSTEM_PROMPT):
        document, section = citation.split("#")
        assert (KNOWLEDGE / document.removesuffix(".md") / f"{section}.md").is_file(), citation


def test_ticket_data_matches_module_01():
    original = HERE.parent / "01-first-agent" / "tickets.py"
    if not original.exists():
        pytest.skip("module 01 not present")
    assert filecmp.cmp(original, HERE / "tickets.py", shallow=False)


# ── citations ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("uri, expected", [
    ("s3://onex-agent-kb-123/04-leo-thang/chuoi-lanh.md", "04-leo-thang.md#chuoi-lanh"),
    ("s3://bucket/rules/02-uu-tien-sla/sla-theo-do-uu-tien.md", "02-uu-tien-sla.md#sla-theo-do-uu-tien"),
    ("s3://bucket/ghi-chu.md", "ghi-chu.md"),
    ("s3://bucket/04-leo-thang/ch%C3%BAoi.md", "04-leo-thang.md#chúoi"),
    ("s3://bucket", "unknown"),
    ("", "unknown"),
    (None, "unknown"),
])
def test_citation_from_uri(uri, expected):
    assert citation_from_uri(uri) == expected


# ── retriever ────────────────────────────────────────────────────────────────

def test_retriever_not_configured_makes_no_call():
    bedrock = FakeBedrock()
    retriever = RulesRetriever("", 5, "ap-southeast-1", client=bedrock)
    assert retriever.retrieve("SLA") == {"error": "KB_NOT_CONFIGURED"}
    assert bedrock.requests == [] and retriever.calls == 0


@pytest.mark.parametrize("query", ["", "   ", None, 7])
def test_retriever_rejects_empty_query(query):
    retriever = RulesRetriever("KB123", 5, "ap-southeast-1", client=FakeBedrock())
    assert retriever.retrieve(query) == {"error": "INVALID_QUERY"} and retriever.calls == 0


def test_retriever_uses_managed_search_and_groups_by_section():
    bedrock = FakeBedrock([
        chunk("04-leo-thang/chuoi-lanh.md", "Leo thang ngay khi ...", 0.95),
        chunk("04-leo-thang/ticket-cao-qua-han.md", "SLA mức Cao là 4 giờ", 0.8),
        chunk("04-leo-thang/chuoi-lanh.md", "Đầu mối: Trần Thị Bình", 0.7),
        {"content": {"text": "  "}, "location": {}},
    ])
    retriever = RulesRetriever("KB123", 3, "ap-southeast-1", client=bedrock)
    result = retriever.retrieve("  leo thang chuỗi lạnh  ")

    assert bedrock.requests == [{
        "knowledgeBaseId": "KB123",
        "retrievalQuery": {"text": "leo thang chuỗi lạnh"},
        "retrievalConfiguration": {"managedSearchConfiguration": {"numberOfResults": 3}},
    }]
    assert [r["citation"] for r in result["results"]] == ["04-leo-thang.md#chuoi-lanh",
                                                          "04-leo-thang.md#ticket-cao-qua-han"]
    assert result["results"][0]["text"] == "Leo thang ngay khi ...\n\nĐầu mối: Trần Thị Bình"
    assert result["results"][0]["score"] == 0.95 and result["count"] == 2
    assert retriever.calls == 1


def test_retriever_truncates_long_queries():
    bedrock = FakeBedrock()
    RulesRetriever("KB123", 5, "ap-southeast-1", client=bedrock).retrieve("a" * (MAX_QUERY_CHARS + 50))
    assert len(bedrock.requests[0]["retrievalQuery"]["text"]) == MAX_QUERY_CHARS


def test_retriever_empty_result():
    result = RulesRetriever("KB123", 5, "ap-southeast-1", client=FakeBedrock()).retrieve("thưởng Tết")
    assert result == {"query": "thưởng Tết", "results": [], "count": 0}


@pytest.mark.parametrize("error, code", [
    (client_error("AccessDeniedException"), "KB_ACCESS_DENIED"),
    (client_error("ResourceNotFoundException"), "KB_NOT_FOUND"),
    (client_error("ThrottlingException"), "KB_THROTTLED"),
    (client_error("InternalServerException"), "KB_UNAVAILABLE"),
    (EndpointConnectionError(endpoint_url="https://bedrock-agent-runtime"), "KB_UNAVAILABLE"),
])
def test_retriever_maps_errors_without_leaking_details(error, code):
    retriever = RulesRetriever("KB123", 5, "ap-southeast-1", client=FakeBedrock(error=error))
    assert retriever.retrieve("SLA") == {"error": code}
    assert retriever.calls == 1  # a failed call is still a billed attempt


# ── config ───────────────────────────────────────────────────────────────────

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


def test_kb_settings_from_ssm():
    ssm = FakeSSM({"model_id": "m", "knowledge_base_id": "KBSSM", "kb_num_results": "8"})
    cfg = config.load_config({"ONEX_AGENT_KB_ID": "KBENV"}, ssm)
    assert (cfg.knowledge_base_id, cfg.kb_num_results) == ("KBSSM", 8)
    assert cfg.source == {"model_id": "ssm", "knowledge_base_id": "ssm", "kb_num_results": "ssm"}
    assert ssm.paths == ["/onex-agent"]


def test_kb_settings_from_env_when_ssm_is_empty():
    cfg = config.load_config({"ONEX_AGENT_KB_ID": " KBENV ", "ONEX_AGENT_KB_NUM_RESULTS": "3"}, FakeSSM({}))
    assert (cfg.knowledge_base_id, cfg.kb_num_results) == ("KBENV", 3)
    assert cfg.source["knowledge_base_id"] == "env"


def test_kb_defaults_when_ssm_fails():
    cfg = config.load_config({}, FakeSSM(error=RuntimeError("AccessDenied")))
    assert cfg.knowledge_base_id == "" and cfg.kb_num_results == config.DEFAULT_KB_NUM_RESULTS
    assert cfg.model_id == "global.amazon.ergo-1.0" and cfg.region == "ap-southeast-1"


@pytest.mark.parametrize("raw", ["0", "21", "abc", "-1", "5.5"])
def test_invalid_num_results_falls_back_to_default(raw):
    cfg = config.load_config({"SSM_ENABLED": "false", "ONEX_AGENT_KB_NUM_RESULTS": raw})
    assert cfg.kb_num_results == config.DEFAULT_KB_NUM_RESULTS and cfg.source["kb_num_results"] == "default"


def test_ssm_disabled_never_calls_ssm():
    ssm = FakeSSM({"knowledge_base_id": "KBSSM"})
    cfg = config.load_config({"SSM_ENABLED": "false"}, ssm)
    assert ssm.paths == [] and cfg.knowledge_base_id == ""


# ── rule documents ───────────────────────────────────────────────────────────

DOCUMENTS = ["01-phan-loai", "02-uu-tien-sla", "03-huong-dan-xu-ly", "04-leo-thang"]


def test_documents_are_one_file_per_section():
    assert sorted(p.name for p in KNOWLEDGE.iterdir() if p.is_dir()) == DOCUMENTS
    files = sorted(KNOWLEDGE.rglob("*"))
    assert all(p.is_dir() or p.suffix == ".md" for p in files)
    for path in KNOWLEDGE.rglob("*.md"):
        assert path.parent.parent == KNOWLEDGE, f"{path} must be knowledge/<document>/<section>.md"
        assert re.fullmatch(r"[a-z0-9-]+", path.stem), f"{path.name}: use an ASCII slug"
        text = path.read_text(encoding="utf-8")
        assert text.startswith("# ") and len(text) < 4000, path


def test_every_category_has_a_guide_and_a_playbook():
    for category in ("technical", "business", "account", "leave", "device"):
        assert (KNOWLEDGE / "01-phan-loai" / f"{category}.md").is_file()
        assert (KNOWLEDGE / "03-huong-dan-xu-ly" / f"{category}.md").is_file()


def test_documents_keep_the_ticket_api_rules():
    sla = (KNOWLEDGE / "02-uu-tien-sla" / "sla-theo-do-uu-tien.md").read_text(encoding="utf-8")
    assert all(f"| {hours} giờ |" in sla for hours in (4, 24, 72))
    overdue = (KNOWLEDGE / "02-uu-tien-sla" / "quy-tac-qua-han.md").read_text(encoding="utf-8")
    assert "`done` không bao giờ" in overdue


def test_cold_chain_rule_names_a_contact():  # the "change a rule without redeploy" demo edits this file
    text = (KNOWLEDGE / "04-leo-thang" / "chuoi-lanh.md").read_text(encoding="utf-8")
    assert "**Đầu mối liên hệ.**" in text and "@demo.local" in text


# ── packaging and IAM ────────────────────────────────────────────────────────

def test_dockerignore_ships_only_needed_files():
    allowed = [l for l in (HERE / "Dockerfile.dockerignore").read_text().splitlines() if l.startswith("!")]
    assert sorted(allowed) == sorted([
        "!03-kb/requirements.txt", "!03-kb/agent.py", "!03-kb/config.py", "!03-kb/knowledge_base.py",
        "!03-kb/tickets.py", "!shared/onex_usage.py", "!shared/models.json"])


def test_image_does_not_contain_rule_documents():
    dockerfile = (HERE / "Dockerfile").read_text()
    assert "COPY 03-kb/knowledge" not in dockerfile and "knowledge/ " not in dockerfile


def test_runtime_policy_allows_only_retrieve_on_one_kb():
    policy = json.loads((HERE / "iam" / "kb-retrieve-policy.json").read_text())
    (statement,) = policy["Statement"]
    assert statement["Action"] == "bedrock:Retrieve"
    assert statement["Resource"] == "arn:aws:bedrock:${REGION}:${ACCOUNT_ID}:knowledge-base/${KNOWLEDGE_BASE_ID}"


def test_kb_service_role_reads_only_the_rules_bucket():
    trust = json.loads((HERE / "iam" / "kb-service-trust-policy.json").read_text())
    assert trust["Statement"][0]["Principal"] == {"Service": "bedrock.amazonaws.com"}
    policy = json.loads((HERE / "iam" / "kb-service-policy.json").read_text())
    actions = sorted(s["Action"] for s in policy["Statement"])
    assert actions == ["s3:GetObject", "s3:ListBucket"]
    assert all("${KB_BUCKET}" in s["Resource"] for s in policy["Statement"])
