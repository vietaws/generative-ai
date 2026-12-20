"""
OneX Agent - Module 05 configuration.

Agent-side settings live in SSM Parameter Store under /onex-agent/ and are read
once when the Runtime container starts (a new session). The OneX UI never holds
these values; it only knows the Region and the Runtime ARN.

  /onex-agent/model_id            Bedrock model or inference profile ID (module 02)
  /onex-agent/knowledge_base_id   Bedrock Managed Knowledge Base ID      (module 03)
  /onex-agent/kb_num_results      Chunks per retrieval, 1-20, default 5  (module 03)
  /onex-agent/gateway_url         AgentCore Gateway MCP URL              (module 04)
  /onex-agent/memory_id           AgentCore Memory ID                    (module 05)

Precedence for each value: SSM parameter, then environment variable
(ONEX_AGENT_MODEL_ID, ONEX_AGENT_KB_ID, ONEX_AGENT_KB_NUM_RESULTS,
ONEX_AGENT_GATEWAY_URL, ONEX_AGENT_MEMORY_ID), then the default. The model default is
defaultModelId in shared/models.json. Set SSM_ENABLED=false to skip SSM for
local runs.

gateway_url must be https://, except http://localhost or http://127.0.0.1 for
the local fake gateway (tests/fake_gateway.py). Any other value is ignored, so
the agent never signs requests to an unexpected host.

memory_id must look like an AgentCore Memory ID (<name>-<10 characters>);
any other value is ignored and the agent runs without memory. No strategy ID
is needed: the long-term namespace (memory.USER_NAMESPACE) has no
{memoryStrategyId} in it.
"""

from __future__ import annotations

import logging
import os
import re
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

import boto3

# Local runs import ../shared; in the container onex_usage.py sits next to this file.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "shared"))
from onex_usage import default_model_id  # noqa: E402

logger = logging.getLogger(__name__)

DEFAULT_REGION = "ap-southeast-1"
DEFAULT_PREFIX = "/onex-agent"
DEFAULT_KB_NUM_RESULTS = 5
KB_NUM_RESULTS_RANGE = (1, 20)  # Retrieve allows 1-100; 20 keeps the prompt small
LOCAL_HOSTS = {"localhost", "127.0.0.1"}
# CreateEvent memoryId pattern, without the optional ARN prefix
MEMORY_ID_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9-_]{0,99}-[a-zA-Z0-9]{10}$")

DEFAULTS = {
    "model_id": default_model_id(),  # shared/models.json
    "knowledge_base_id": "",
    "kb_num_results": str(DEFAULT_KB_NUM_RESULTS),
    "gateway_url": "",
    "memory_id": "",
}
ENV_NAMES = {
    "model_id": "ONEX_AGENT_MODEL_ID",
    "knowledge_base_id": "ONEX_AGENT_KB_ID",
    "kb_num_results": "ONEX_AGENT_KB_NUM_RESULTS",
    "gateway_url": "ONEX_AGENT_GATEWAY_URL",
    "memory_id": "ONEX_AGENT_MEMORY_ID",
}


@dataclass(frozen=True)
class AgentConfig:
    region: str
    model_id: str
    knowledge_base_id: str
    kb_num_results: int
    gateway_url: str
    memory_id: str
    ssm_prefix: str
    source: dict  # where each value came from: "ssm", "env" or "default"

    def describe(self) -> str:
        """One-line summary for the startup log. None of these values are secrets."""
        return (f"region={self.region} model_id={self.model_id} "
                f"knowledge_base_id={self.knowledge_base_id or '<not set>'} "
                f"kb_num_results={self.kb_num_results} "
                f"gateway_url={self.gateway_url or '<not set>'} "
                f"memory_id={self.memory_id or '<not set>'} source={self.source}")


def _load_from_ssm(client, prefix: str) -> dict:
    params = {}
    paginator = client.get_paginator("get_parameters_by_path")
    for page in paginator.paginate(Path=prefix, Recursive=False, WithDecryption=True):
        for parameter in page["Parameters"]:
            params[parameter["Name"].removeprefix(prefix + "/")] = parameter["Value"]
    return params


def _num_results(raw: str, source: dict) -> int:
    low, high = KB_NUM_RESULTS_RANGE
    try:
        value = int(str(raw).strip())
    except ValueError:
        value = None
    if value is None or not low <= value <= high:
        logger.warning("kb_num_results=%r is not an integer %d-%d; using %d",
                       raw, low, high, DEFAULT_KB_NUM_RESULTS)
        source["kb_num_results"] = "default"
        return DEFAULT_KB_NUM_RESULTS
    return value


def valid_gateway_url(raw: str) -> str:
    """Return the URL if it is safe to sign requests to, else ''."""
    url = (raw or "").strip()
    if not url:
        return ""
    parsed = urlparse(url)
    if parsed.scheme == "https" and parsed.hostname:
        return url
    if parsed.scheme == "http" and parsed.hostname in LOCAL_HOSTS:
        return url
    return ""


def valid_memory_id(raw: str) -> str:
    """Return the Memory ID if it has the AgentCore format, else ''."""
    value = (raw or "").strip()
    return value if MEMORY_ID_RE.match(value) else ""


def load_config(environ: Mapping[str, str] | None = None, ssm_client=None) -> AgentConfig:
    env = os.environ if environ is None else environ
    region = env.get("AWS_REGION") or env.get("AWS_DEFAULT_REGION") or DEFAULT_REGION
    prefix = (env.get("SSM_PREFIX") or DEFAULT_PREFIX).rstrip("/")

    ssm: dict = {}
    if env.get("SSM_ENABLED", "true").lower() != "false":
        try:
            client = ssm_client or boto3.client("ssm", region_name=region)
            ssm = _load_from_ssm(client, prefix)
        except Exception as error:  # noqa: BLE001 - config must not crash startup
            logger.warning("SSM %s unavailable (%s); using env vars and defaults", prefix, error)

    values, source = {}, {}
    for key, default in DEFAULTS.items():
        if ssm.get(key, "").strip():
            values[key], source[key] = ssm[key].strip(), "ssm"
        elif env.get(ENV_NAMES[key], "").strip():
            values[key], source[key] = env[ENV_NAMES[key]].strip(), "env"
        else:
            values[key], source[key] = default, "default"

    if not values["knowledge_base_id"]:
        logger.warning("knowledge_base_id is not set; retrieve_rules will report KB_NOT_CONFIGURED")

    gateway_url = valid_gateway_url(values["gateway_url"])
    if values["gateway_url"] and not gateway_url:
        logger.warning("gateway_url %r is not https:// (or http://localhost); ignoring it",
                       values["gateway_url"])
        source["gateway_url"] = "default"
    if not gateway_url:
        logger.warning("gateway_url is not set; ticket tools are unavailable")

    memory_id = valid_memory_id(values["memory_id"])
    if values["memory_id"] and not memory_id:
        logger.warning("memory_id %r is not an AgentCore Memory ID; ignoring it", values["memory_id"])
        source["memory_id"] = "default"
    if not memory_id:
        logger.warning("memory_id is not set; OneX runs without memory")

    return AgentConfig(
        region=region,
        model_id=values["model_id"],
        knowledge_base_id=values["knowledge_base_id"],
        kb_num_results=_num_results(values["kb_num_results"], source),
        gateway_url=gateway_url,
        memory_id=memory_id,
        ssm_prefix=prefix,
        source=source,
    )
