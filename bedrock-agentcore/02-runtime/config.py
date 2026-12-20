"""
OneX Agent - Module 02 configuration.

Agent-side settings live in SSM Parameter Store under /onex-agent/ and are read
once when the Runtime container starts. The OneX UI never holds these values;
it only knows the Region and the Runtime ARN.

  /onex-agent/model_id   Bedrock model or inference profile ID

Precedence for each value: SSM parameter, then environment variable
(ONEX_AGENT_MODEL_ID), then defaultModelId in shared/models.json. Set SSM_ENABLED=false to skip
SSM for local runs.
"""

from __future__ import annotations

import logging
import os
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

import boto3

# Local runs import ../shared; in the container onex_usage.py sits next to this file.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "shared"))
from onex_usage import default_model_id  # noqa: E402

logger = logging.getLogger(__name__)

DEFAULT_REGION = "ap-southeast-1"
DEFAULT_PREFIX = "/onex-agent"
DEFAULTS = {"model_id": default_model_id()}  # shared/models.json
ENV_NAMES = {"model_id": "ONEX_AGENT_MODEL_ID"}


@dataclass(frozen=True)
class AgentConfig:
    region: str
    model_id: str
    ssm_prefix: str
    source: dict  # where each value came from: "ssm", "env" or "default"


def _load_from_ssm(client, prefix: str) -> dict:
    params = {}
    paginator = client.get_paginator("get_parameters_by_path")
    for page in paginator.paginate(Path=prefix, Recursive=False, WithDecryption=True):
        for parameter in page["Parameters"]:
            params[parameter["Name"].removeprefix(prefix + "/")] = parameter["Value"]
    return params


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
        if ssm.get(key):
            values[key], source[key] = ssm[key], "ssm"
        elif env.get(ENV_NAMES[key]):
            values[key], source[key] = env[ENV_NAMES[key]], "env"
        else:
            values[key], source[key] = default, "default"

    return AgentConfig(region=region, ssm_prefix=prefix, source=source, **values)
