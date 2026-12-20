"""
OneX Agent - Module 06 configuration.

Agent-side settings live in SSM Parameter Store under /onex-agent/ and are read
once when the Runtime container starts. AgentCore starts containers ahead of
time (right after update-agent-runtime), so a new session can get a container
that read SSM before a later change: change SSM, then update the Runtime.

  /onex-agent/model_id               Bedrock model or inference profile ID   (module 02)
  /onex-agent/knowledge_base_id      Bedrock Managed Knowledge Base ID        (module 03)
  /onex-agent/kb_num_results         Chunks per retrieval, 1-20, default 5    (module 03)
  /onex-agent/user_gateway_url       MCP URL of onex-agent-gateway-user, the Gateway
                                     that accepts the user's token (JWT inbound) (module 06)
  /onex-agent/memory_id              AgentCore Memory ID                      (module 05)
  /onex-agent/cognito_user_pool_id   Ticket App user pool, e.g. ap-southeast-1_AbC123   (module 06)
  /onex-agent/cognito_client_id      App client ID of onex-ui (the OneX UI sign-in)     (module 06)
  /onex-agent/connect_return_urls    Comma-separated OneX UI callback URLs that
                                     AgentCore Identity may return the user to after
                                     "Kết nối Ticket App" (…/connect/callback)          (module 06)

Precedence for each value: SSM parameter, then environment variable
(ONEX_AGENT_MODEL_ID, ONEX_AGENT_KB_ID, ONEX_AGENT_KB_NUM_RESULTS,
ONEX_AGENT_USER_GATEWAY_URL, ONEX_AGENT_MEMORY_ID, ONEX_AGENT_COGNITO_USER_POOL_ID,
ONEX_AGENT_COGNITO_CLIENT_ID, ONEX_AGENT_CONNECT_RETURN_URLS), then the
default. The model default is defaultModelId in shared/models.json. Set
SSM_ENABLED=false to skip SSM for local runs.

None of these values are secrets. The Cognito values tell the agent which
tokens to accept (issuer and client); the agent verifies the signatures with
the user pool's public keys (JWKS). Client secrets stay in the AgentCore
Identity token vault.

/onex-agent/gateway_url (module 04) is not read: it points to the IAM Gateway,
which refuses the user's token. Each module keeps its own Gateway parameter, so
switching the Runtime image between 05 and 06 needs no SSM change.

user_gateway_url must be https://, except http://localhost or http://127.0.0.1 for
a local fake gateway. connect_return_urls must be https:// URLs, or
http://localhost:<port>/connect/callback for the local OneX UI, and end with
/connect/callback. Invalid values are ignored and logged.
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
CONNECT_CALLBACK_PATH = "/connect/callback"
MAX_RETURN_URLS = 10
# CreateEvent memoryId pattern, without the optional ARN prefix
MEMORY_ID_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9-_]{0,99}-[a-zA-Z0-9]{10}$")
# Cognito: <region>_<id> and a 26-character app client ID
USER_POOL_ID_RE = re.compile(r"^(?P<region>[a-z]{2}(?:-[a-z]+)+-\d)_[0-9A-Za-z]{1,55}$")
CLIENT_ID_RE = re.compile(r"^[0-9a-z]{20,128}$")

DEFAULTS = {
    "model_id": default_model_id(),  # shared/models.json
    "knowledge_base_id": "",
    "kb_num_results": str(DEFAULT_KB_NUM_RESULTS),
    "user_gateway_url": "",
    "memory_id": "",
    "cognito_user_pool_id": "",
    "cognito_client_id": "",
    "connect_return_urls": "",
}
ENV_NAMES = {
    "model_id": "ONEX_AGENT_MODEL_ID",
    "knowledge_base_id": "ONEX_AGENT_KB_ID",
    "kb_num_results": "ONEX_AGENT_KB_NUM_RESULTS",
    "user_gateway_url": "ONEX_AGENT_USER_GATEWAY_URL",
    "memory_id": "ONEX_AGENT_MEMORY_ID",
    "cognito_user_pool_id": "ONEX_AGENT_COGNITO_USER_POOL_ID",
    "cognito_client_id": "ONEX_AGENT_COGNITO_CLIENT_ID",
    "connect_return_urls": "ONEX_AGENT_CONNECT_RETURN_URLS",
}


@dataclass(frozen=True)
class AgentConfig:
    region: str
    model_id: str
    knowledge_base_id: str
    kb_num_results: int
    user_gateway_url: str
    memory_id: str
    cognito_user_pool_id: str
    cognito_client_id: str
    connect_return_urls: tuple[str, ...]
    ssm_prefix: str
    source: dict  # where each value came from: "ssm", "env" or "default"

    @property
    def cognito_issuer(self) -> str:
        """Issuer (iss) of the user pool's tokens, '' when not configured."""
        match = USER_POOL_ID_RE.match(self.cognito_user_pool_id)
        if not match:
            return ""
        return f"https://cognito-idp.{match.group('region')}.amazonaws.com/{self.cognito_user_pool_id}"

    @property
    def sign_in_configured(self) -> bool:
        return bool(self.cognito_issuer and self.cognito_client_id)

    def describe(self) -> str:
        """One-line summary for the startup log. None of these values are secrets."""
        return (f"region={self.region} model_id={self.model_id} "
                f"knowledge_base_id={self.knowledge_base_id or '<not set>'} "
                f"kb_num_results={self.kb_num_results} "
                f"user_gateway_url={self.user_gateway_url or '<not set>'} "
                f"memory_id={self.memory_id or '<not set>'} "
                f"cognito_user_pool_id={self.cognito_user_pool_id or '<not set>'} "
                f"cognito_client_id={self.cognito_client_id or '<not set>'} "
                f"connect_return_urls={list(self.connect_return_urls)} source={self.source}")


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
    """Return the URL if it is safe to send the user's token to, else ''."""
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


def valid_return_url(raw: str) -> str:
    """https://host/connect/callback (or http://localhost:<port>/connect/callback), else ''."""
    url = (raw or "").strip()
    parsed = urlparse(url)
    if parsed.path != CONNECT_CALLBACK_PATH or parsed.query or parsed.fragment or parsed.username:
        return ""
    if parsed.scheme == "https" and parsed.hostname:
        return url
    if parsed.scheme == "http" and parsed.hostname in LOCAL_HOSTS and parsed.port:
        return url
    return ""


def _return_urls(raw: str) -> tuple[str, ...]:
    urls = []
    for item in (raw or "").split(","):
        if not item.strip():
            continue
        url = valid_return_url(item)
        if url:
            urls.append(url)
        else:
            logger.warning("connect_return_urls entry %r is not a .../connect/callback URL; ignoring it", item)
    return tuple(dict.fromkeys(urls))[:MAX_RETURN_URLS]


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

    gateway_url = valid_gateway_url(values["user_gateway_url"])
    if values["user_gateway_url"] and not gateway_url:
        logger.warning("user_gateway_url %r is not https:// (or http://localhost); ignoring it",
                       values["user_gateway_url"])
        source["user_gateway_url"] = "default"
    if not gateway_url:
        logger.warning("user_gateway_url is not set; ticket tools are unavailable")

    memory_id = valid_memory_id(values["memory_id"])
    if values["memory_id"] and not memory_id:
        logger.warning("memory_id %r is not an AgentCore Memory ID; ignoring it", values["memory_id"])
        source["memory_id"] = "default"
    if not memory_id:
        logger.warning("memory_id is not set; OneX runs without memory")

    pool_id = values["cognito_user_pool_id"]
    if pool_id and not USER_POOL_ID_RE.match(pool_id):
        logger.warning("cognito_user_pool_id %r is not a user pool ID; ignoring it", pool_id)
        pool_id, source["cognito_user_pool_id"] = "", "default"
    client_id = values["cognito_client_id"]
    if client_id and not CLIENT_ID_RE.match(client_id):
        logger.warning("cognito_client_id %r is not an app client ID; ignoring it", client_id)
        client_id, source["cognito_client_id"] = "", "default"
    if not (pool_id and client_id):
        logger.warning("cognito_user_pool_id/cognito_client_id not set; every prompt gets SIGN_IN_REQUIRED")

    return AgentConfig(
        region=region,
        model_id=values["model_id"],
        knowledge_base_id=values["knowledge_base_id"],
        kb_num_results=_num_results(values["kb_num_results"], source),
        user_gateway_url=gateway_url,
        memory_id=memory_id,
        cognito_user_pool_id=pool_id,
        cognito_client_id=client_id,
        connect_return_urls=_return_urls(values["connect_return_urls"]),
        ssm_prefix=prefix,
        source=source,
    )
