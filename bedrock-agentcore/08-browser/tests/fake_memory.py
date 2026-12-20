"""
In-process stand-in for the AgentCore Memory APIs that OneX uses, for tests.

FakeMemoryService implements the data plane calls the Strands session manager
makes (CreateEvent, ListEvents, RetrieveMemoryRecords, GetEvent, DeleteEvent)
and GetMemory on the control plane. Events are kept per (actorId, sessionId)
and listed newest first, like the service. Long-term extraction does not run
here: tests add records with add_fact(), standing in for the semantic strategy.

FakeBotoSession is passed to memory.open_session(boto_session=...). Its clients
are real botocore clients for the "meta.events" hooks (so call counting works
the same way as in AWS), with the API methods replaced by the fake service.
"""

from __future__ import annotations

import itertools
from datetime import datetime, timezone

import boto3
from botocore.exceptions import ClientError

MEMORY_ID = "onex_agent_memory-AbCdEf1234"


class FakeMemoryService:
    def __init__(self, namespace_template="/users/{actorId}/facts/", status="ACTIVE"):
        self.events: dict[tuple[str, str], list[dict]] = {}
        self.records: dict[str, list[dict]] = {}  # namespace -> records
        self.namespace_template = namespace_template
        self.status = status
        self.fail: dict[str, str] = {}             # operation -> error code to raise
        self.calls: list[str] = []
        self._ids = itertools.count(1)

    # ── helpers for tests ────────────────────────────────────────────────────
    def add_fact(self, actor_id: str, text: str, score: float = 0.8) -> None:
        namespace = f"/users/{actor_id}/facts/"
        self.records.setdefault(namespace, []).append({"content": {"text": text}, "score": score,
                                                       "namespaces": [namespace]})

    def conversation(self, actor_id: str, session_id: str) -> list[dict]:
        """Conversational payloads of a session, oldest first."""
        items = []
        for event in self.events.get((actor_id, session_id), []):
            items.extend(p for p in event["payload"] if "conversational" in p)
        return items

    def _check(self, operation: str) -> None:
        self.calls.append(operation)
        code = self.fail.get(operation)
        if code:
            raise ClientError({"Error": {"Code": code, "Message": f"{operation} failed"}}, operation)

    # ── data plane ───────────────────────────────────────────────────────────
    def create_event(self, memoryId, actorId, sessionId, payload, eventTimestamp=None, metadata=None, **_):
        self._check("CreateEvent")
        assert memoryId == MEMORY_ID
        event = {"memoryId": memoryId, "actorId": actorId, "sessionId": sessionId,
                 "eventId": f"{next(self._ids):016d}#fake",
                 "eventTimestamp": eventTimestamp or datetime.now(timezone.utc),
                 "payload": list(payload), "metadata": dict(metadata or {}), "branch": {"name": "main"}}
        self.events.setdefault((actorId, sessionId), []).append(event)
        return {"event": event}

    def list_events(self, memoryId, actorId, sessionId, maxResults=100, nextToken=None,
                    filter=None, includePayloads=True, **_):
        self._check("ListEvents")
        events = list(reversed(self.events.get((actorId, sessionId), [])))  # newest first
        for expression in (filter or {}).get("eventMetadata", []):
            key = expression["left"]["metadataKey"]
            value = expression["right"]["metadataValue"]["stringValue"]
            events = [e for e in events if e["metadata"].get(key, {}).get("stringValue") == value]
        start = int(nextToken or 0)
        page = events[start:start + maxResults]
        reply = {"events": page}
        if start + maxResults < len(events):
            reply["nextToken"] = str(start + maxResults)
        return reply

    def get_event(self, memoryId, actorId, sessionId, eventId, **_):
        self._check("GetEvent")
        for event in self.events.get((actorId, sessionId), []):
            if event["eventId"] == eventId:
                return {"event": event}
        raise ClientError({"Error": {"Code": "ResourceNotFoundException", "Message": "no event"}}, "GetEvent")

    def delete_event(self, memoryId, actorId, sessionId, eventId, **_):
        self._check("DeleteEvent")
        events = self.events.get((actorId, sessionId), [])
        events[:] = [e for e in events if e["eventId"] != eventId]
        return {"eventId": eventId}

    def retrieve_memory_records(self, memoryId, searchCriteria, namespace=None, namespacePath=None, **_):
        self._check("RetrieveMemoryRecords")
        self.last_retrieve = {"namespace": namespace, "namespacePath": namespacePath,
                              "searchCriteria": searchCriteria}
        prefix = namespace or namespacePath
        found = [r for ns, records in self.records.items() if ns.startswith(prefix) for r in records]
        return {"memoryRecordSummaries": found[: searchCriteria.get("topK", 10)]}

    # ── control plane ────────────────────────────────────────────────────────
    def get_memory(self, memoryId, **_):
        self._check("GetMemory")
        if memoryId != MEMORY_ID:
            raise ClientError({"Error": {"Code": "ResourceNotFoundException", "Message": "no memory"}}, "GetMemory")
        return {"memory": {"id": memoryId, "status": self.status, "strategies": [
            {"strategyId": "OneXUserFacts-xyz", "name": "OneXUserFacts", "type": "SEMANTIC",
             "status": "ACTIVE", "namespaceTemplates": [self.namespace_template]}]}}


_DATA_PLANE = ("create_event", "list_events", "get_event", "delete_event", "retrieve_memory_records")


class FakeBotoSession:
    """boto3.Session whose bedrock-agentcore clients talk to a FakeMemoryService."""

    region_name = "ap-southeast-1"

    def __init__(self, service: FakeMemoryService):
        self.service = service
        self._session = boto3.Session(region_name=self.region_name, aws_access_key_id="test",
                                      aws_secret_access_key="test")

    def client(self, service_name, region_name=None, config=None, **kwargs):
        client = self._session.client(service_name, region_name=region_name or self.region_name, config=config)
        names = _DATA_PLANE if service_name == "bedrock-agentcore" else ("get_memory",)
        for name in names:
            setattr(client, name, _counted(client, name, getattr(self.service, name)))
        return client


def _counted(client, name, implementation):
    """Replace one API method but still emit before-call like botocore does."""
    operation = client.meta.method_to_api_mapping[name]
    model = client.meta.service_model.operation_model(operation)

    def call(**kwargs):
        client.meta.events.emit(f"before-call.{client.meta.service_model.service_id.hyphenize()}.{operation}",
                                model=model, params=kwargs, request_signer=None, context={})
        return implementation(**kwargs)

    return call
