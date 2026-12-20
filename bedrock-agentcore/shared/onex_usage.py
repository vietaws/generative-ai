"""
OneX Agent - shared model catalog and per-prompt usage report.

Every module uses this file (and models.json next to it) so model IDs and
token prices are defined once. models.json is a fixed, hand-edited list of
supported models; a model that is not listed still runs, and its price is
reported as N/A:

    from onex_usage import default_model_id, run_with_usage
    result, usage = run_with_usage(agent, prompt, model_id)
    usage.to_dict()   # sent to the OneX UI in the Runtime response
    usage.format_line() # one-line status for the CLI

Token counts come from Strands' metrics for the latest invocation only
(agent.event_loop_metrics.accumulated_usage grows for the whole conversation).
"Token IN" includes prompt-cache reads and writes. Caching happens inside
Amazon Bedrock, not in this app: Amazon Ergo caches repeated prompt prefixes
(system prompt, tool definitions) automatically (implicit prompt caching),
and Bedrock reports and bills those tokens at the cache read/write rates.
Claude models cache only when the request contains cache points, which this
agent does not add, so their cache counts are 0.
"""

from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

CATALOG_ENV = "ONEX_MODELS_FILE"
_DEFAULT_CATALOG = Path(__file__).resolve().with_name("models.json")


@lru_cache(maxsize=4)
def load_catalog(path: str | None = None) -> dict:
    file = Path(path or os.environ.get(CATALOG_ENV) or _DEFAULT_CATALOG)
    with file.open(encoding="utf-8") as handle:
        catalog = json.load(handle)
    if catalog.get("defaultModelId") not in catalog.get("models", {}):
        raise ValueError(f"{file}: defaultModelId must be one of models")
    return catalog


def default_model_id() -> str:
    return load_catalog()["defaultModelId"]


def model_info(model_id: str) -> dict | None:
    return load_catalog()["models"].get(model_id)


@dataclass(frozen=True)
class Usage:
    model_id: str
    input_tokens: int = 0         # uncached input tokens
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    latency_ms: int = 0           # wall-clock time of the whole agent turn (model + tools)
    cost_usd: float | None = None  # None when the model has no price in models.json

    @property
    def total_input_tokens(self) -> int:
        return self.input_tokens + self.cache_read_tokens + self.cache_write_tokens

    def to_dict(self) -> dict:
        return {
            "modelId": self.model_id,
            "inputTokens": self.total_input_tokens,
            "outputTokens": self.output_tokens,
            "uncachedInputTokens": self.input_tokens,
            "cacheReadInputTokens": self.cache_read_tokens,
            "cacheWriteInputTokens": self.cache_write_tokens,
            "latencyMs": self.latency_ms,
            "costUsd": None if self.cost_usd is None else round(self.cost_usd, 6),
        }

    def format_line(self) -> str:
        cache = ""
        if self.cache_read_tokens or self.cache_write_tokens:
            cache = f" (cache read {_n(self.cache_read_tokens)}, cache write {_n(self.cache_write_tokens)})"
        cost = "N/A" if self.cost_usd is None else f"${self.cost_usd:.4f}"
        return (f"Token IN {_n(self.total_input_tokens)}{cache} · Token OUT {_n(self.output_tokens)}"
                f" · Latency {self.latency_ms / 1000:.1f}s · Cost {cost}")


def _n(value: int) -> str:
    return f"{value:,}".replace(",", ".")  # thousands separator "." (e.g. 3.134)


def estimate_cost(model_id: str, input_tokens: int, output_tokens: int,
                  cache_read_tokens: int = 0, cache_write_tokens: int = 0) -> float | None:
    info = model_info(model_id)
    if not info:
        return None
    price = info["pricePer1M"]
    return (input_tokens * price["input"] + output_tokens * price["output"]
            + cache_read_tokens * price.get("cacheRead", price["input"])
            + cache_write_tokens * price.get("cacheWrite", price["input"])) / 1_000_000


def usage_from_tokens(model_id: str, tokens: dict, latency_ms: int) -> Usage:
    values = {
        "input_tokens": int(tokens.get("inputTokens", 0) or 0),
        "output_tokens": int(tokens.get("outputTokens", 0) or 0),
        "cache_read_tokens": int(tokens.get("cacheReadInputTokens", 0) or 0),
        "cache_write_tokens": int(tokens.get("cacheWriteInputTokens", 0) or 0),
    }
    return Usage(model_id=model_id, latency_ms=int(latency_ms), cost_usd=estimate_cost(model_id, **values), **values)


def latest_invocation_tokens(result) -> dict:
    """Token usage of the invocation that produced `result` (a Strands AgentResult)."""
    metrics = getattr(result, "metrics", None)
    latest = getattr(metrics, "latest_agent_invocation", None)
    if latest is not None and getattr(latest, "usage", None):
        return dict(latest.usage)
    return dict(getattr(metrics, "accumulated_usage", {}) or {})


def run_with_usage(agent, prompt: str, model_id: str):
    """Call the agent and return (result, Usage) for this prompt only."""
    started = time.perf_counter()
    result = agent(prompt)
    latency_ms = round((time.perf_counter() - started) * 1000)
    return result, usage_from_tokens(model_id, latest_invocation_tokens(result), latency_ms)
