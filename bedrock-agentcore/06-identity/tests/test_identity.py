import asyncio
import dataclasses
import filecmp
import json
import os
import re
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "tests"))
os.environ["SSM_ENABLED"] = "false"
os.environ.setdefault("AWS_REGION", "ap-southeast-1")
for name in ("ONEX_AGENT_KB_ID", "ONEX_AGENT_USER_GATEWAY_URL", "ONEX_AGENT_MEMORY_ID",
             "ONEX_AGENT_COGNITO_USER_POOL_ID", "ONEX_AGENT_COGNITO_CLIENT_ID", "ONEX_AGENT_CONNECT_RETURN_URLS"):
    os.environ.pop(name, None)

import agent  # noqa: E402
import config  # noqa: E402
import gateway  # noqa: E402
import identity  # noqa: E402
import memory  # noqa: E402
from fake_memory import MEMORY_ID, FakeBotoSession, FakeMemoryService  # noqa: E402
from strands import tool  # noqa: E402
from strands.models import Model  # noqa: E402

POOL_ID = "ap-southeast-1_TestPool1"
ISSUER = f"https://cognito-idp.ap-southeast-1.amazonaws.com/{POOL_ID}"
CLIENT_ID = "1234567890abcdefghijklmnop"
VIET_SUB = "d93a453c-9041-708f-b0d0-e839d14fe55e"
AWS_SUB = "699ab52c-6091-709b-5144-ea6cc31bb9db"
VIET_EMAIL = "hello@viet.vn"
AWS_EMAIL = "aws@cloud.vn"
SESSION_1 = "onex-11111111-1111-4111-8111-111111111111"
SESSION_2 = "onex-22222222-2222-4222-8222-222222222222"
RETURN_URL = "https://main.d1example.amplifyapp.com/connect/callback"
CONNECT_URL = ("https://ticket-demo-123.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize"
               "?client_id=abc&request_uri=urn%3Aietf%3Aparams%3Aoauth%3Arequest_uri%3Axyz")
SESSION_URI = "urn:ietf:params:oauth:request_uri:AbC-123_x.y~z"
TOKENS = {"inputTokens": 100, "outputTokens": 50, "cacheReadInputTokens": 0, "cacheWriteInputTokens": 0}

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


class FakeJWKS:
    """Stand-in for PyJWKClient: one signing key, kid 'k1'."""

    def __init__(self, key=KEY, fail=None):
        self.key, self.fail = key, fail

    def get_signing_key_from_jwt(self, token):
        if self.fail:
            raise self.fail
        if jwt.get_unverified_header(token).get("kid") != "k1":
            raise jwt.PyJWKClientError("Unable to find a signing key that matches")
        return SimpleNamespace(key=self.key.public_key())


def token(kind="access", key=KEY, kid="k1", algorithm="RS256", **overrides):
    now = int(time.time())
    claims = {"sub": VIET_SUB, "iss": ISSUER, "iat": now, "exp": now + 3600, "token_use": kind}
    if kind == "access":
        claims.update({"client_id": CLIENT_ID, "username": VIET_SUB, "scope": "openid email profile"})
    else:
        claims.update({"aud": CLIENT_ID, "email": VIET_EMAIL, "email_verified": True})
    claims.update(overrides)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, key, algorithm=algorithm, headers={"kid": kid})


def headers(access=None, id_token=None, sub=VIET_SUB, email=VIET_EMAIL):
    access = access if access is not None else token("access", sub=sub)
    id_token = id_token if id_token is not None else token("id", sub=sub, email=email)
    return {"Authorization": f"Bearer {access}", identity.ID_TOKEN_HEADER: id_token}


def ctx(session_id=SESSION_1, request_headers=None):
    return SimpleNamespace(session_id=session_id, request_headers=request_headers)


VERIFIER = identity.TokenVerifier(ISSUER, CLIENT_ID, jwks_client=FakeJWKS())


# ════════════════════════════════════════════════════════════════════════════
# Part 1 - token verification (the course code trusted an unverified ID token)
# ════════════════════════════════════════════════════════════════════════════

def test_valid_tokens_give_the_verified_user():
    user = identity.verify_request(VERIFIER, headers())
    assert (user.sub, user.email) == (VIET_SUB, VIET_EMAIL)
    assert user.access_token.count(".") == 2
    assert "eyJ" not in repr(user)  # the token never ends up in logs


def test_header_names_are_case_insensitive():
    lower = {key.lower(): value for key, value in headers().items()}
    assert identity.verify_request(VERIFIER, lower).sub == VIET_SUB


@pytest.mark.parametrize("change,code", [
    (lambda h: h.pop("Authorization"), "SIGN_IN_REQUIRED"),
    (lambda h: h.pop(identity.ID_TOKEN_HEADER), "SIGN_IN_REQUIRED"),
    (lambda h: h.update(Authorization="Basic abc.def.ghi"), "SIGN_IN_REQUIRED"),
    (lambda h: h.update(Authorization="Bearer not-a-jwt"), "SIGN_IN_REQUIRED"),
])
def test_missing_or_malformed_tokens(change, code):
    request_headers = headers()
    change(request_headers)
    with pytest.raises(identity.IdentityError) as error:
        identity.verify_request(VERIFIER, request_headers)
    assert error.value.code == code


@pytest.mark.parametrize("label,access,id_token,code", [
    ("forged ID token (other key)", None, token("id", key=OTHER_KEY), "INVALID_TOKEN"),
    ("forged access token", token("access", key=OTHER_KEY), None, "INVALID_TOKEN"),
    ("ID token of another user", None, token("id", sub=AWS_SUB, email=AWS_EMAIL), "INVALID_TOKEN"),
    ("ID token for another client", None, token("id", aud="otherclient000000000000000"), "INVALID_TOKEN"),
    ("access token of another client", token("access", client_id="otherclient000000000000000"), None, "INVALID_TOKEN"),
    ("ID token sent as access token", token("id"), None, "INVALID_TOKEN"),
    ("access token sent as ID token", None, token("access"), "INVALID_TOKEN"),
    ("other issuer", token("access", iss="https://evil.example.com/pool"), None, "INVALID_TOKEN"),
    ("unknown key ID", token("access", kid="k9"), None, "INVALID_TOKEN"),
    ("HS256 with the public key as secret", None, None, "INVALID_TOKEN"),
    ("expired access token", token("access", exp=int(time.time()) - 120), None, "TOKEN_EXPIRED"),
    ("expired ID token", None, token("id", exp=int(time.time()) - 120), "TOKEN_EXPIRED"),
    ("no token_use", token("access", token_use=None), None, "INVALID_TOKEN"),
    ("sub is not a Cognito user ID", token("access", sub="onex-agent"), token("id", sub="onex-agent"), "INVALID_TOKEN"),
])
def test_rejected_tokens(label, access, id_token, code):
    if label.startswith("HS256"):
        access = jwt.encode({"sub": VIET_SUB, "iss": ISSUER, "token_use": "access", "client_id": CLIENT_ID,
                             "iat": int(time.time()), "exp": int(time.time()) + 60},
                            "secret-not-rsa", algorithm="HS256", headers={"kid": "k1"})
    with pytest.raises(identity.IdentityError) as error:
        identity.verify_request(VERIFIER, headers(access=access, id_token=id_token))
    assert error.value.code == code, label


def test_unverified_email_is_not_used():
    user = identity.verify_request(VERIFIER, headers(id_token=token("id", email_verified=False)))
    assert user.sub == VIET_SUB and user.email == ""


def test_jwks_outage_and_missing_configuration():
    broken = identity.TokenVerifier(ISSUER, CLIENT_ID, jwks_client=FakeJWKS(fail=jwt.PyJWKClientConnectionError("down")))
    with pytest.raises(identity.IdentityError) as error:
        identity.verify_request(broken, headers())
    assert error.value.code == "IDENTITY_UNAVAILABLE"
    with pytest.raises(identity.IdentityError) as error:
        identity.verify_request(None, headers())
    assert error.value.code == "SIGN_IN_NOT_CONFIGURED"


def test_default_jwks_url_is_the_user_pool_keys():
    verifier = identity.TokenVerifier(ISSUER, CLIENT_ID)
    assert verifier._jwks.uri == f"{ISSUER}/.well-known/jwks.json"


# ════════════════════════════════════════════════════════════════════════════
# Part 2 - Runtime contract with a fake agent (no Strands loop)
# ════════════════════════════════════════════════════════════════════════════

class FakeResult:
    def __init__(self, text):
        self.text = text
        self.metrics = SimpleNamespace(latest_agent_invocation=SimpleNamespace(usage=TOKENS))

    def __str__(self):
        return self.text + "\n"


class FakeAgent:
    def __init__(self, tools, messages, guard, user, session_manager, script):
        self.tools, self.messages, self.guard = tools, messages, guard
        self.user, self.session_manager, self.script = user, session_manager, script

    def __call__(self, prompt):
        self.messages.append({"role": "user", "content": [{"text": prompt}]})
        text = self.script(self, prompt)
        self.messages.append({"role": "assistant", "content": [{"text": text}]})
        return FakeResult(text)


@pytest.fixture
def signed_in(monkeypatch):
    """agent.cfg with sign-in configured, fake JWKS, fresh session state."""
    cfg = dataclasses.replace(agent.cfg, cognito_user_pool_id=POOL_ID, cognito_client_id=CLIENT_ID,
                              user_gateway_url="https://gw.example.com/mcp", connect_return_urls=(RETURN_URL,))
    monkeypatch.setattr(agent, "cfg", cfg)
    monkeypatch.setattr(agent, "verifier", VERIFIER)
    monkeypatch.setattr(agent, "_conversation", [])
    monkeypatch.setattr(agent, "_session_owner", None)
    return cfg


@pytest.fixture
def harness(signed_in, monkeypatch):
    state = SimpleNamespace(built=[], script=lambda a, p: "Xin chào", gateway_calls=[], connect_url="")

    @contextmanager
    def fake_gateway(url, access_token, tracker=None, return_url="", **kwargs):
        state.gateway_calls.append({"token": access_token, "return_url": return_url})
        if state.connect_url and tracker is not None:
            tracker.record(state.connect_url, "Kết nối Ticket App")
        yield []

    def fake_build(tools, messages, guard, user, session_manager=None):
        built = FakeAgent(tools, messages, guard, user, session_manager, state.script)
        state.built.append(built)
        return built

    monkeypatch.setattr(agent.gateway, "gateway_tools", fake_gateway)
    monkeypatch.setattr(agent, "build_agent", fake_build)
    return state


def test_prompt_without_tokens_is_refused_before_any_model_call(harness):
    assert agent.invoke({"prompt": "Xin chào"}, ctx()) == {"error": "SIGN_IN_REQUIRED"}
    assert agent.invoke({"prompt": "Xin chào", "userName": "Viet Tran"}, ctx()) == {"error": "SIGN_IN_REQUIRED"}
    assert harness.built == [] and harness.gateway_calls == []


def test_prompt_with_a_forged_id_token_is_refused(harness):
    forged = headers(id_token=token("id", key=OTHER_KEY, sub=AWS_SUB, email=AWS_EMAIL))
    assert agent.invoke({"prompt": "Ticket của tôi?"}, ctx(request_headers=forged)) == {"error": "INVALID_TOKEN"}
    assert harness.built == []


def test_verified_user_drives_memory_gateway_and_prompt(harness):
    response = agent.invoke({"prompt": "Xin chào", "returnUrl": RETURN_URL}, ctx(request_headers=headers()))
    assert response["result"] == "Xin chào"
    built = harness.built[0]
    assert built.user.sub == VIET_SUB and built.user.email == VIET_EMAIL
    assert response["usage"]["memoryActorId"] == VIET_SUB
    assert response["usage"]["ticketAppConnected"] is True and "connect" not in response
    call = harness.gateway_calls[0]
    assert call["token"].count(".") == 2
    assert call["return_url"] == RETURN_URL


def test_user_name_in_the_payload_is_ignored(harness):
    response = agent.invoke({"prompt": "Xin chào", "userName": "Someone Else"}, ctx(request_headers=headers()))
    assert response["usage"]["memoryActorId"] == VIET_SUB


def test_return_url_must_be_allow_listed(harness):
    agent.invoke({"prompt": "a", "returnUrl": "https://evil.example.com/connect/callback"}, ctx(request_headers=headers()))
    agent.invoke({"prompt": "b", "returnUrl": 42}, ctx(request_headers=headers()))
    assert [c["return_url"] for c in harness.gateway_calls] == ["", ""]


def test_connection_required_is_returned_to_the_ui(harness):
    harness.connect_url = CONNECT_URL
    response = agent.invoke({"prompt": "Ticket của tôi?"}, ctx(request_headers=headers()))
    assert response["connect"] == {"url": CONNECT_URL, "message": "Kết nối Ticket App"}
    assert response["usage"]["ticketAppConnected"] is False


def test_a_session_belongs_to_its_first_user(harness):
    agent.invoke({"prompt": "Xin chào"}, ctx(request_headers=headers()))
    other = headers(sub=AWS_SUB, email=AWS_EMAIL)
    assert agent.invoke({"prompt": "Xin chào"}, ctx(request_headers=other)) == {"error": "SESSION_BELONGS_TO_ANOTHER_USER"}
    assert len(harness.built) == 1


@pytest.mark.parametrize("payload", [{}, {"prompt": ""}, {"prompt": 42}, {"prompt": "x" * 4001}])
def test_invalid_payload_returns_error(harness, payload):
    assert "error" in agent.invoke(payload, ctx(request_headers=headers()))
    assert harness.built == []


def test_non_object_payload(harness):
    assert "error" in agent.invoke("text", ctx(request_headers=headers()))


def test_ping_reports_features_and_user_without_a_model_call(harness, monkeypatch):
    monkeypatch.setattr(memory, "describe_memory", lambda memory_id, region: {"memoryError": "MEMORY_NOT_CONFIGURED"})
    reply = agent.invoke({"action": "ping"}, ctx(request_headers=headers()))
    assert reply["module"] == "06-identity" and reply["features"] == ["memory", "signIn"]
    assert reply["user"] == {"email": VIET_EMAIL} and reply["gatewayTools"] == []
    assert reply["signInConfigured"] is True
    anonymous = agent.invoke({"action": "ping"}, ctx())
    assert anonymous["user"] is None and anonymous["identityError"] == "SIGN_IN_REQUIRED"
    assert anonymous["gatewayError"] == "GATEWAY_NO_USER" and anonymous["features"] == ["memory", "signIn"]
    assert harness.built == []


# ── complete_connection (session binding) ────────────────────────────────────

class FakeIdentityClient:
    def __init__(self, error=None):
        self.calls, self.error = [], error

    def complete_resource_token_auth(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        return {}


def test_complete_connection_binds_the_consent_to_the_verified_user(harness, monkeypatch):
    client = FakeIdentityClient()
    monkeypatch.setattr(agent, "_identity_client", client)
    request_headers = headers()
    reply = agent.invoke({"action": "complete_connection", "sessionUri": SESSION_URI}, ctx(request_headers=request_headers))
    assert reply == {"result": "connected"}
    assert client.calls == [{"sessionUri": SESSION_URI,
                             "userIdentifier": {"userToken": request_headers["Authorization"].split()[1]}}]
    assert harness.built == []


@pytest.mark.parametrize("session_uri", [None, "", "https://evil.example.com", "urn:ietf:params:oauth:request_uri:bad uri"])
def test_complete_connection_rejects_bad_session_uris(harness, monkeypatch, session_uri):
    client = FakeIdentityClient()
    monkeypatch.setattr(agent, "_identity_client", client)
    reply = agent.invoke({"action": "complete_connection", "sessionUri": session_uri}, ctx(request_headers=headers()))
    assert reply == {"error": "INVALID_SESSION_URI"} and client.calls == []


def test_complete_connection_requires_a_user_and_reports_errors(harness, monkeypatch):
    client = FakeIdentityClient(error=Exception("ValidationException: session does not belong to user"))
    monkeypatch.setattr(agent, "_identity_client", client)
    assert agent.invoke({"action": "complete_connection", "sessionUri": SESSION_URI}, ctx()) == {"error": "SIGN_IN_REQUIRED"}
    assert client.calls == []
    reply = agent.invoke({"action": "complete_connection", "sessionUri": SESSION_URI}, ctx(request_headers=headers()))
    assert reply == {"error": "CONNECT_EXPIRED_OR_OTHER_USER"}
    client.error = Exception("AccessDeniedException")
    assert agent.invoke({"action": "complete_connection", "sessionUri": SESSION_URI},
                        ctx(request_headers=headers()))["error"] == "CONNECT_ACCESS_DENIED"


# ════════════════════════════════════════════════════════════════════════════
# Part 3 - connection required: the real Strands loop and ToolCallGuard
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


CALLS = []
ELICITATION_TEXT = ("MCP Elicitation required: [URL elicitation required] with data "
                    + json.dumps([{"mode": "url", "message": "Authorize Ticket App", "url": CONNECT_URL,
                                   "elicitationId": "e1"}]))


@tool(name="TicketApi___listTickets")
def fake_list_tickets(limit: int = 100) -> dict:
    """List tickets (test stand-in for the Gateway tool; first call needs a connection)."""
    CALLS.append(limit)
    if len(CALLS) == 1:
        raise RuntimeError(ELICITATION_TEXT)
    return {"items": [{"ticketId": "TK-000002"}]}


@tool(name="TicketApi___createTicket")
def fake_create_ticket(title: str) -> dict:
    """Create a ticket (test stand-in for the Gateway tool)."""
    CALLS.append(title)
    return {"ticketId": "TK-000099", "title": title, "createdBy": VIET_EMAIL}


@pytest.fixture
def live(signed_in, monkeypatch):
    """Real agent.invoke and Strands Agent; fake Gateway session, fake Memory."""
    service = FakeMemoryService()
    model = ScriptedModel()
    CALLS.clear()
    state = SimpleNamespace(service=service, model=model, gateway_tools=[fake_list_tickets])

    @contextmanager
    def fake_gateway(url, access_token, tracker=None, return_url="", **kwargs):
        yield list(state.gateway_tools)

    monkeypatch.setattr(agent, "cfg", dataclasses.replace(signed_in, memory_id=MEMORY_ID))
    monkeypatch.setattr(agent, "model", model)
    monkeypatch.setattr(agent.gateway, "gateway_tools", fake_gateway)
    monkeypatch.setattr(memory, "_session", lambda region: FakeBotoSession(service))
    return state


def all_text(request) -> str:
    return json.dumps(request["messages"], ensure_ascii=False)


def test_first_tool_call_asks_to_connect_and_the_model_never_sees_the_url(live):
    live.model.say({"tool": "TicketApi___listTickets", "input": {"limit": 100}},
                   {"tool": "TicketApi___listTickets", "input": {"limit": 100}},
                   "Bạn cần bấm Kết nối Ticket App.")
    response = agent.invoke({"prompt": "Ticket nào quá hạn?"}, ctx(request_headers=headers()))
    assert response["connect"]["url"] == CONNECT_URL
    assert response["usage"]["ticketAppConnected"] is False
    assert CALLS == [100], "the second call is cancelled: one authorization URL per prompt"
    for request in live.model.requests:
        assert CONNECT_URL not in all_text(request) and "amazoncognito" not in all_text(request)
    assert "CONNECTION_REQUIRED" in all_text(live.model.requests[1])


def test_after_connecting_the_same_question_works(live):
    live.model.say({"tool": "TicketApi___listTickets", "input": {"limit": 100}}, "Kết nối trước.",
                   {"tool": "TicketApi___listTickets", "input": {"limit": 100}}, "TK-000002 quá hạn.")
    agent.invoke({"prompt": "Ticket nào quá hạn?"}, ctx(request_headers=headers()))
    response = agent.invoke({"prompt": "Ticket nào quá hạn?"}, ctx(request_headers=headers()))
    assert "connect" not in response and response["result"] == "TK-000002 quá hạn."
    assert response["usage"]["memoryActorId"] == VIET_SUB


def test_memory_is_keyed_by_the_verified_sub(live):
    live.service.add_fact(VIET_SUB, "Người dùng phụ trách ticket tài khoản và ERP.")
    live.model.say("Theo ghi nhớ, bạn phụ trách ticket Tài khoản và ERP.")
    response = agent.invoke({"prompt": "Phần tôi phụ trách?"}, ctx(SESSION_2, headers()))
    assert response["usage"]["memoryFactsUsed"] == 1
    assert live.service.last_retrieve["namespacePath"] == f"/users/{VIET_SUB}/facts/"
    system = live.model.requests[0]["system"]
    assert f"Signed in to the Ticket App as {VIET_EMAIL} (verified by Cognito)" in system


def test_other_user_does_not_see_the_memories(live, monkeypatch):
    live.service.add_fact(VIET_SUB, "Người dùng phụ trách ticket tài khoản và ERP.")
    live.model.say("Tôi chưa biết bạn phụ trách mảng nào.")
    response = agent.invoke({"prompt": "Phần tôi phụ trách?"}, ctx(SESSION_2, headers(sub=AWS_SUB, email=AWS_EMAIL)))
    assert response["usage"]["memoryActorId"] == AWS_SUB and response["usage"]["memoryFactsUsed"] == 0
    assert live.service.last_retrieve["namespacePath"] == f"/users/{AWS_SUB}/facts/"


def test_write_confirmation_still_holds(live):
    live.gateway_tools = [fake_create_ticket]
    live.model.say({"tool": "TicketApi___createTicket", "input": {"title": "x"}}, "Cần xác nhận trước.")
    agent.invoke({"prompt": "Có"}, ctx(request_headers=headers()))
    assert CALLS == []
    live.model.say("Tiêu đề: Máy in nhãn kẹt giấy … Xác nhận tạo ticket này?",
                   {"tool": "TicketApi___createTicket", "input": {"title": "Máy in nhãn kẹt giấy"}},
                   f"Đã tạo TK-000099, người tạo {VIET_EMAIL}.")
    agent.invoke({"prompt": "Tạo ticket: máy in nhãn kẹt giấy"}, ctx(request_headers=headers()))
    response = agent.invoke({"prompt": "Có"}, ctx(request_headers=headers()))
    assert CALLS == ["Máy in nhãn kẹt giấy"] and response["usage"]["gatewayToolCalls"] == 1


# ── ConnectionTracker and gateway_tools ─────────────────────────────────────

def test_tracker_reads_the_url_from_an_elicitation_error_result():
    tracker = gateway.ConnectionTracker()
    assert tracker.scan_tool_result({"status": "error", "content": [{"text": ELICITATION_TEXT}]})
    assert tracker.url == CONNECT_URL and tracker.message == "Authorize Ticket App"


def test_tracker_reads_a_plain_authorization_url_and_ignores_success_results():
    tracker = gateway.ConnectionTracker()
    assert not tracker.scan_tool_result({"status": "success", "content": [{"text": CONNECT_URL}]})
    assert tracker.scan_tool_result({"status": "error", "content": [{"text": f"Please authorize: {CONNECT_URL}"}]})
    assert tracker.url == CONNECT_URL


@pytest.mark.parametrize("url", [
    "http://ticket-demo.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize",
    "https://evil.example.com/oauth2/authorize",
    "https://amazoncognito.com.evil.example/authorize",
    "https://user:pw@x.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize",
    "javascript:alert(1)",
    "https://x.amazoncognito.com/" + "a" * 5000,
    None,
])
def test_tracker_rejects_urls_not_from_aws(url):
    tracker = gateway.ConnectionTracker()
    assert not tracker.record(url) and not tracker.required


def test_elicitation_callback_records_url_mode_and_cancels():
    from mcp import types

    tracker = gateway.ConnectionTracker()
    params = SimpleNamespace(mode="url", url=CONNECT_URL, message="Authorize")
    result = asyncio.run(tracker.elicitation_callback(None, params))
    assert isinstance(result, types.ElicitResult) and result.action == "cancel"
    assert tracker.url == CONNECT_URL
    form = asyncio.run(tracker.elicitation_callback(None, SimpleNamespace(mode="form", message="?")))
    assert form.action == "decline"


def test_return_url_meta_uses_the_gateway_key():
    assert gateway.return_url_meta("") is None
    assert gateway.return_url_meta(RETURN_URL) == {
        "aws.bedrock-agentcore.gateway/credentialProviderConfiguration": {
            "oauthCredentialProvider": {"returnUrl": RETURN_URL}}}


class FakeMCPClient:
    def __init__(self, pages=None, fail=None):
        self.pages, self.fail, self.stopped = pages or [[]], fail, False

    def start(self):
        if self.fail:
            raise self.fail

    def list_tools_sync(self, token=None):
        return _Page(self.pages.pop(0))

    def stop(self, *args):
        self.stopped = True


class _Page(list):
    pagination_token = None


def test_gateway_tools_sends_the_user_token_and_filters_targets():
    seen = {}
    tools = [SimpleNamespace(tool_name="TicketApi___listTickets"), SimpleNamespace(tool_name="Other___x")]
    client = FakeMCPClient(pages=[tools])

    def factory(url, access_token, tracker, return_url):
        seen.update(url=url, token=access_token, return_url=return_url)
        return client

    with gateway.gateway_tools("https://gw.example.com/mcp", "a.b.c", return_url=RETURN_URL,
                               client_factory=factory) as found:
        assert [t.tool_name for t in found] == ["TicketApi___listTickets"]
    assert seen == {"url": "https://gw.example.com/mcp", "token": "a.b.c", "return_url": RETURN_URL}
    assert client.stopped


@pytest.mark.parametrize("url,token_,error,code", [
    ("", "a.b.c", None, "GATEWAY_NOT_CONFIGURED"),
    ("https://gw/mcp", "", None, "GATEWAY_NO_USER"),
    ("https://gw/mcp", "a.b.c", RuntimeError("HTTP 401 Unauthorized"), "GATEWAY_UNAUTHORIZED"),
    ("https://gw/mcp", "a.b.c", RuntimeError("connection reset"), "GATEWAY_UNAVAILABLE"),
])
def test_gateway_tools_errors(url, token_, error, code):
    with pytest.raises(gateway.GatewayUnavailable) as raised:
        with gateway.gateway_tools(url, token_, client_factory=lambda *a: FakeMCPClient(fail=error)):
            pass
    assert raised.value.code == code


def test_gateway_auth_errors_inside_exception_groups_are_unauthorized():
    inner = RuntimeError("MCPError: Authentication error - Invalid credentials")
    wrapped = RuntimeError("MCPClientInitializationError")
    wrapped.__cause__ = ExceptionGroup("unhandled errors in a TaskGroup", [inner])
    with pytest.raises(gateway.GatewayUnavailable) as raised:
        with gateway.gateway_tools("https://gw/mcp", "a.b.c", client_factory=lambda *a: FakeMCPClient(fail=wrapped)):
            pass
    assert raised.value.code == "GATEWAY_UNAUTHORIZED"
    assert "Invalid credentials" in gateway._error_detail(wrapped)


def test_real_mcp_client_gets_bearer_header_elicitation_and_meta():
    tracker = gateway.ConnectionTracker()
    client = gateway._mcp_client("https://gw.example.com/mcp", "a.b.c", tracker, RETURN_URL)
    assert client._elicitation_callback == tracker.elicitation_callback
    assert client._meta == gateway.return_url_meta(RETURN_URL)


# ════════════════════════════════════════════════════════════════════════════
# Part 4 - config, prompt, packaging, IAM
# ════════════════════════════════════════════════════════════════════════════

class FakeSSM:
    def __init__(self, params):
        self.params = params

    def get_paginator(self, name):
        return self

    def paginate(self, **kwargs):
        yield {"Parameters": [{"Name": f"/onex-agent/{k}", "Value": v} for k, v in self.params.items()]}


def test_cognito_settings_from_ssm():
    cfg = config.load_config({}, FakeSSM({"cognito_user_pool_id": POOL_ID, "cognito_client_id": CLIENT_ID,
                                          "connect_return_urls": f"{RETURN_URL}, http://localhost:8000/connect/callback"}))
    assert cfg.sign_in_configured and cfg.cognito_issuer == ISSUER
    assert cfg.connect_return_urls == (RETURN_URL, "http://localhost:8000/connect/callback")
    assert f"cognito_user_pool_id={POOL_ID}" in cfg.describe()


def test_user_gateway_url_only_module_04_gateway_url_ignored():
    old, new = "https://old-iam.example.com/mcp", "https://user-jwt.example.com/mcp"
    assert config.load_config({}, FakeSSM({"gateway_url": old})).user_gateway_url == ""
    cfg = config.load_config({}, FakeSSM({"gateway_url": old, "user_gateway_url": new}))
    assert cfg.user_gateway_url == new and cfg.source["user_gateway_url"] == "ssm"
    assert f"user_gateway_url={new}" in cfg.describe() and old not in cfg.describe()


@pytest.mark.parametrize("pool,client", [("not-a-pool", CLIENT_ID), (POOL_ID, "UPPER-case!"), ("", CLIENT_ID), (POOL_ID, "")])
def test_invalid_cognito_settings_turn_sign_in_off(pool, client):
    cfg = config.load_config({"SSM_ENABLED": "false", "ONEX_AGENT_COGNITO_USER_POOL_ID": pool,
                              "ONEX_AGENT_COGNITO_CLIENT_ID": client})
    assert not cfg.sign_in_configured


@pytest.mark.parametrize("raw", [
    "https://onex.viet.vn/", "https://onex.viet.vn/connect/callback?x=1", "http://onex.viet.vn/connect/callback",
    "http://localhost/connect/callback", "ftp://onex.viet.vn/connect/callback", "https://onex.viet.vn/other",
])
def test_invalid_return_urls_are_ignored(raw):
    assert config.valid_return_url(raw) == ""


def test_valid_return_urls():
    for url in ("https://onex.viet.vn/connect/callback", RETURN_URL, "http://127.0.0.1:8000/connect/callback"):
        assert config.valid_return_url(url) == url


def test_prompt_rules_for_identity():
    prompt = agent.SYSTEM_PROMPT
    assert "CONNECTION_REQUIRED" in prompt and "Kết nối Ticket App" in prompt and "Never write a link" in prompt
    assert "signed-in user's email" in prompt and "never invent a name" in prompt
    assert "recorded as \"OneX Agent\"" not in prompt
    assert "Xác nhận tạo ticket này?" in prompt and "<user_context>" in prompt


def test_user_section_variants():
    user = identity.User(sub=VIET_SUB, email=VIET_EMAIL, access_token="a.b.c")
    assert "Long-term memory is on" in agent.user_section(user, True)
    assert "not available right now" in agent.user_section(user, False)
    assert "(no verified email)" in agent.user_section(dataclasses.replace(user, email=""), True)


def test_shared_modules_are_copies_of_earlier_modules():
    assert filecmp.cmp(HERE / "memory.py", HERE.parent / "05-memory" / "memory.py", shallow=False)
    assert filecmp.cmp(HERE / "knowledge_base.py", HERE.parent / "03-kb" / "knowledge_base.py", shallow=False)


def test_write_guard_matches_module_04():
    old = (HERE.parent / "04-gateway" / "gateway.py").read_text(encoding="utf-8")
    new = (HERE / "gateway.py").read_text(encoding="utf-8")
    for name in ("_AFFIRMATIVE", "_NEGATIVE", "CONFIRMATION_REQUIRED"):
        pattern = re.compile(rf"^{name} = .*?\n\)\n|^{name} = .*?\n", re.S | re.M)
        assert pattern.search(old).group(0) == pattern.search(new).group(0), name


def test_course_code_is_gone():
    assert not (HERE / "app.py").exists() and not (HERE / "identity").is_dir() and not (HERE / "memory").is_dir()
    for path in HERE.glob("*.py"):
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"ShopSmart|Aria|us-east-1|customer_id|_decode_jwt_payload", text), path


def test_dockerignore_ships_only_needed_files():
    allowed = {line[1:] for line in (HERE / "Dockerfile.dockerignore").read_text().splitlines() if line.startswith("!")}
    module = {f"06-identity/{n}" for n in ("requirements.txt", "agent.py", "config.py", "gateway.py",
                                           "identity.py", "knowledge_base.py", "memory.py")}
    assert allowed == module | {"shared/onex_usage.py", "shared/models.json"}
    dockerfile = (HERE / "Dockerfile").read_text()
    for name in ("agent.py", "config.py", "gateway.py", "identity.py", "knowledge_base.py", "memory.py"):
        assert f"06-identity/{name}" in dockerfile
    assert "USER onex" in dockerfile and "python:3.13-slim" in dockerfile


def test_requirements_are_pinned_and_verify_tokens():
    lines = [l for l in (HERE / "requirements.txt").read_text().splitlines() if l and not l.startswith("#")]
    for line in lines:
        assert re.fullmatch(r"[A-Za-z0-9-]+==[0-9.]+", line), line
    names = {l.split("==")[0].lower() for l in lines}
    assert {"pyjwt", "cryptography", "strands-agents", "bedrock-agentcore"} <= names
    assert "mcp-proxy-for-aws" not in names  # no SigV4 to the Gateway any more


def test_runtime_identity_policy_is_scoped_to_the_user_connector():
    policy = json.loads((HERE / "iam" / "runtime-identity-policy.json").read_text())
    statement, secret = policy["Statement"]
    # CompleteResourceTokenAuth exchanges the code with the provider's client secret, as the caller
    assert secret["Effect"] == "Allow" and secret["Action"] == "secretsmanager:GetSecretValue"
    assert secret["Resource"] == "${USER_CONNECTOR_SECRET_ARN}"
    assert statement["Effect"] == "Allow" and statement["Action"] == "bedrock-agentcore:CompleteResourceTokenAuth"
    assert statement["Resource"] == [
        "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:token-vault/default",
        "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:token-vault/default/oauth2credentialprovider/onex-user-connector",
        # CompleteResourceTokenAuth also requires the workload identity that started the flow: the Gateway's
        "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:workload-identity-directory/default",
        "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:workload-identity-directory/default/workload-identity/onex-agent-gateway-user-*",
    ]


def test_gateway_user_oauth_policy_reads_only_the_user_connector():
    policy = json.loads((HERE / "iam" / "gateway-user-oauth-policy.json").read_text())
    by_action = {s["Action"]: s["Resource"] for s in policy["Statement"]}
    assert set(by_action) == {"bedrock-agentcore:GetWorkloadAccessTokenForJWT",
                              "bedrock-agentcore:GetResourceOauth2Token", "secretsmanager:GetSecretValue"}
    assert by_action["secretsmanager:GetSecretValue"] == "${USER_CONNECTOR_SECRET_ARN}"
    providers = [r for r in by_action["bedrock-agentcore:GetResourceOauth2Token"] if "oauth2credentialprovider" in r]
    assert providers == ["arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:token-vault/default/oauth2credentialprovider/onex-user-connector"]
    for resources in by_action.values():
        for resource in [resources] if isinstance(resources, str) else resources:
            assert "*" not in resource or resource.endswith("workload-identity/onex-agent-gateway-*"), resource
