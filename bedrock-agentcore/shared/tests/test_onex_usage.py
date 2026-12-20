import fnmatch
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

SHARED = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SHARED))
import onex_usage as u  # noqa: E402

ERGO = "global.amazon.ergo-1.0"


def test_catalog_is_consistent():
    catalog = json.loads((SHARED / "models.json").read_text())
    assert catalog["defaultModelId"] == ERGO == u.default_model_id()
    for model_id, info in catalog["models"].items():
        assert {"input", "output"} <= set(info["pricePer1M"])
        assert all(v >= 0 for v in info["pricePer1M"].values())
        base_model = model_id.split(".", 1)[1]  # strip the "global." profile prefix
        assert fnmatch.fnmatch(base_model, info["iamModelPattern"]), model_id
        assert info["name"]


def test_supported_models_are_the_fixed_list():
    assert set(u.load_catalog()["models"]) == {
        "global.amazon.ergo-1.0",
        "global.anthropic.claude-haiku-5-5",
        "global.anthropic.claude-sonnet-5-5",
        "global.anthropic.claude-opus-5-5",
    }


def test_cost_uses_input_output_and_cache_rates():
    # Ergo: input 1.00, output 3.00, cache read 0.03, cache write 1.25 USD per 1M
    cost = u.estimate_cost(ERGO, input_tokens=1_000_000, output_tokens=1_000_000,
                           cache_read_tokens=1_000_000, cache_write_tokens=1_000_000)
    assert cost == pytest.approx(1.0 + 3.0 + 0.03 + 1.25)


def test_unknown_model_has_no_price():
    assert u.estimate_cost("unknown.model", 10, 10) is None
    usage = u.usage_from_tokens("unknown.model", {"inputTokens": 5}, 100)
    assert usage.cost_usd is None and usage.format_line().endswith("Cost N/A")
    assert usage.to_dict()["costUsd"] is None


def test_usage_counts_cache_tokens_as_input():
    usage = u.usage_from_tokens(ERGO, {"inputTokens": 8, "outputTokens": 813, "totalTokens": 3918,
                                       "cacheReadInputTokens": 2224, "cacheWriteInputTokens": 902}, 6300)
    data = usage.to_dict()
    assert data["inputTokens"] == 8 + 2224 + 902 and data["uncachedInputTokens"] == 8
    assert data["outputTokens"] == 813 and data["latencyMs"] == 6300
    assert data["costUsd"] == pytest.approx((8 * 1 + 813 * 3 + 2224 * 0.03 + 902 * 1.25) / 1e6, abs=1e-6)
    assert usage.format_line() == ("Token IN 3.134 (cache read 2.224, cache write 902) · Token OUT 813 · "
                                   "Latency 6.3s · Cost $0.0036")


def test_no_cache_breakdown_when_model_reports_no_cache():
    usage = u.usage_from_tokens("global.anthropic.claude-haiku-5-5", {"inputTokens": 5322, "outputTokens": 774}, 3700)
    assert usage.format_line() == "Token IN 5.322 · Token OUT 774 · Latency 3.7s · Cost $0.0009"


def test_latest_invocation_not_whole_conversation():
    metrics = SimpleNamespace(
        latest_agent_invocation=SimpleNamespace(usage={"inputTokens": 3, "outputTokens": 4}),
        accumulated_usage={"inputTokens": 300, "outputTokens": 400},
    )
    assert u.latest_invocation_tokens(SimpleNamespace(metrics=metrics)) == {"inputTokens": 3, "outputTokens": 4}
    fallback = SimpleNamespace(metrics=SimpleNamespace(accumulated_usage={"inputTokens": 1}))
    assert u.latest_invocation_tokens(fallback) == {"inputTokens": 1}
    assert u.latest_invocation_tokens(object()) == {}


def test_run_with_usage_measures_latency():
    result = SimpleNamespace(metrics=SimpleNamespace(latest_agent_invocation=SimpleNamespace(
        usage={"inputTokens": 10, "outputTokens": 20})))
    returned, usage = u.run_with_usage(lambda prompt: result, "hi", ERGO)
    assert returned is result and usage.output_tokens == 20 and usage.latency_ms >= 0


def test_bad_catalog_default_is_rejected(tmp_path):
    bad = tmp_path / "models.json"
    bad.write_text(json.dumps({"defaultModelId": "x", "models": {}}))
    with pytest.raises(ValueError):
        u.load_catalog(str(bad))
