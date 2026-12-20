"""
OneX Agent - Module 03: retrieve rule passages from a Bedrock Managed Knowledge Base.

The rule documents live in S3 as one Markdown file per section:

    s3://onex-agent-kb-<account>/04-leo-thang/chuoi-lanh.md

The citation for every passage is derived from that S3 key
("04-leo-thang.md#chuoi-lanh"), not written by the model, so the agent can
only cite sections that were actually retrieved.

Managed knowledge bases are queried with the Retrieve API and
retrievalConfiguration.managedSearchConfiguration (hybrid search and the
managed reranker are on by default):
https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve.html
"""

from __future__ import annotations

import logging
import threading
from posixpath import basename, dirname, splitext
from urllib.parse import unquote

import boto3
from botocore.exceptions import BotoCoreError, ClientError

logger = logging.getLogger("onex.kb")

MAX_QUERY_CHARS = 1000      # longer questions are cut; a rule lookup needs only a few words
MAX_PASSAGE_CHARS = 3000    # cap per section so one long file cannot flood the prompt

_ERRORS = {
    "AccessDeniedException": "KB_ACCESS_DENIED",
    "ResourceNotFoundException": "KB_NOT_FOUND",
    "ValidationException": "KB_INVALID_REQUEST",
    "ThrottlingException": "KB_THROTTLED",
}


def citation_from_uri(uri: str | None) -> str:
    """'s3://bucket/04-leo-thang/chuoi-lanh.md' -> '04-leo-thang.md#chuoi-lanh'."""
    if not uri:
        return "unknown"
    path = unquote(uri.split("://", 1)[-1])
    if uri.startswith("s3://"):
        path = path.split("/", 1)[1] if "/" in path else ""
    path = path.strip("/")
    if not path:
        return "unknown"
    section, _ = splitext(basename(path))
    document = basename(dirname(path))
    return f"{document}.md#{section}" if document else basename(path)


def _source_uri(result: dict) -> str | None:
    location = result.get("location") or {}
    for key, field in (("s3Location", "uri"), ("webLocation", "url"),
                       ("customDocumentLocation", "id")):
        value = (location.get(key) or {}).get(field)
        if value:
            return value
    return (result.get("metadata") or {}).get("x-amz-bedrock-kb-source-uri")


class RulesRetriever:
    """Thin wrapper around bedrock-agent-runtime Retrieve that counts calls per prompt."""

    def __init__(self, knowledge_base_id: str, num_results: int, region: str, client=None):
        self.knowledge_base_id = knowledge_base_id
        self.num_results = num_results
        self.region = region
        self._client = client
        self._lock = threading.Lock()
        self._calls = 0

    @property
    def client(self):
        if self._client is None:
            self._client = boto3.client("bedrock-agent-runtime", region_name=self.region)
        return self._client

    def reset_calls(self) -> None:
        with self._lock:
            self._calls = 0

    @property
    def calls(self) -> int:
        with self._lock:
            return self._calls

    def retrieve(self, query: str) -> dict:
        if not self.knowledge_base_id:
            return {"error": "KB_NOT_CONFIGURED"}
        if not isinstance(query, str) or not query.strip():
            return {"error": "INVALID_QUERY"}
        query = query.strip()[:MAX_QUERY_CHARS]

        with self._lock:
            self._calls += 1
        try:
            response = self.client.retrieve(
                knowledgeBaseId=self.knowledge_base_id,
                retrievalQuery={"text": query},
                retrievalConfiguration={
                    "managedSearchConfiguration": {"numberOfResults": self.num_results},
                },
            )
        except ClientError as error:
            code = error.response.get("Error", {}).get("Code", "")
            logger.error("Knowledge base retrieval failed: %s", code or error)
            return {"error": _ERRORS.get(code, "KB_UNAVAILABLE")}
        except BotoCoreError as error:
            logger.error("Knowledge base retrieval failed: %s", error)
            return {"error": "KB_UNAVAILABLE"}

        # One entry per section, in rank order; chunks of the same section are joined.
        sections: dict[str, dict] = {}
        for result in response.get("retrievalResults", []):
            text = ((result.get("content") or {}).get("text") or "").strip()
            if not text:
                continue
            citation = citation_from_uri(_source_uri(result))
            entry = sections.setdefault(citation, {"citation": citation, "text": "", "score": result.get("score")})
            entry["text"] = f"{entry['text']}\n\n{text}".strip()[:MAX_PASSAGE_CHARS]

        results = list(sections.values())
        logger.info("KB returned %d sections: %s", len(results), [r["citation"] for r in results])
        return {"query": query, "results": results, "count": len(results)}
