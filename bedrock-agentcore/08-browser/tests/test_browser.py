import asyncio
import dataclasses
import filecmp
import json
import os
import re
import sys
import time
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "tests"))
os.environ["SSM_ENABLED"] = "false"
os.environ.setdefault("AWS_REGION", "ap-southeast-1")
for name in ("ONEX_AGENT_KB_ID", "ONEX_AGENT_USER_GATEWAY_URL", "ONEX_AGENT_MEMORY_ID",
             "ONEX_AGENT_COGNITO_USER_POOL_ID", "ONEX_AGENT_COGNITO_CLIENT_ID", "ONEX_AGENT_CONNECT_RETURN_URLS",
             "ONEX_AGENT_BROWSER_ID", "ONEX_AGENT_TICKET_APP_URL", "ONEX_AGENT_RECORDINGS_BUCKET",
             "ONEX_AGENT_BROWSER_SLOW_MO_MS"):
    os.environ.pop(name, None)

import agent  # noqa: E402
import browser  # noqa: E402
import config  # noqa: E402
import gateway  # noqa: E402
import identity  # noqa: E402
import memory  # noqa: E402
from fake_memory import MEMORY_ID, FakeBotoSession, FakeMemoryService  # noqa: E402
from fake_ticket_app import FakeTicketApp  # noqa: E402
from strands import tool  # noqa: E402
from strands.models import Model  # noqa: E402

POOL_ID = "ap-southeast-1_TestPool1"
ISSUER = f"https://cognito-idp.ap-southeast-1.amazonaws.com/{POOL_ID}"
CLIENT_ID = "1234567890abcdefghijklmnop"
VIET_SUB = "d93a453c-9041-708f-b0d0-e839d14fe55e"
AWS_SUB = "699ab52c-6091-709b-5144-ea6cc31bb9db"
VIET_EMAIL = "hello@viet.vn"
BROWSER_ID = "onex_ticket_app_browser-AbC123dEf4"
APP_URL = "https://main.d1abcdefghijk.amplifyapp.com"
BUCKET = "onex-agent-browser-123456789012"
SESSION_1 = "onex-11111111-1111-4111-8111-111111111111"
PRESIGNED = f"https://{BUCKET}.s3.ap-southeast-1.amazonaws.com/screenshots/x/1.png?X-Amz-Signature=abc"
PRINTER = {"title": "Máy in nhãn Cần Thơ kẹt giấy",
           "description": "Máy in nhãn dây chuyền đóng gói Cần Thơ kẹt giấy liên tục từ sáng.",
           "category": "device", "priority": "medium"}

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def cfg_with(**overrides):
    base = config.load_config({"SSM_ENABLED": "false"})
    values = {"browser_id": BROWSER_ID, "ticket_app_url": APP_URL, "recordings_bucket": BUCKET, **overrides}
    return dataclasses.replace(base, **values)


def user(sub=VIET_SUB, email=VIET_EMAIL, id_token="header.payload.sig"):
    return identity.User(sub=sub, email=email, access_token="access.token.sig", id_token=id_token)


def named_tool(name):
    return SimpleNamespace(tool_name=name, mcp_client=None, mcp_tool=SimpleNamespace(name=name))


ALL_GATEWAY = [named_tool(f"TicketApi___{n}") for n in ("listTickets", "getTicket", "createTicket", "updateTicket")]


class FakeScreenshots:
    def __init__(self):
        self.saved = []

    def save(self, user_sub, session_id, shots):
        self.saved.append((user_sub, session_id, [label for label, _ in shots]))
        return [{"label": label, "url": PRESIGNED} for label, _ in shots]


# ════════════════════════════════════════════════════════════════════════════
# Part 1 - inputs, configuration, which tools are offered
# ════════════════════════════════════════════════════════════════════════════

def test_create_input_follows_the_ticket_api_rules():
    assert browser.check_create(" A ", " B ", "device", "low") == {"title": "A", "description": "B",
                                                                    "category": "device", "priority": "low"}
    for args, code in [(("", "B", "device", "low"), "REQUIRED"), (("A" * 201, "B", "device", "low"), "TOO_LONG"),
                       (("A", "B" * 5001, "device", "low"), "TOO_LONG"), (("A", "B", "printer", "low"), "INVALID_ENUM"),
                       (("A", "B", "device", "urgent"), "INVALID_ENUM"), ((None, "B", "device", "low"), "REQUIRED")]:
        with pytest.raises(browser.BrowserError) as error:
            browser.check_create(*args)
        assert error.value.code == code


def test_note_input_needs_a_ticket_id_and_a_note():
    assert browser.check_note(" tk-000123 ", " Đã xong ") == {"ticket_id": "TK-000123", "note": "Đã xong"}
    for args, code in [(("TK-12", "x"), "INVALID_TICKET_ID"), (("TK-000001); drop", "x"), "INVALID_TICKET_ID"),
                       (("TK-000001", "   "), "REQUIRED"), (("TK-000001", "x" * 2001), "TOO_LONG")]:
        with pytest.raises(browser.BrowserError) as error:
            browser.check_note(*args)
        assert error.value.code == code


def test_only_the_ticket_api_origin_of_the_website_is_allowed():
    ok = "https://gx1cjbljqf.execute-api.ap-southeast-1.amazonaws.com"
    assert browser.valid_api_url(ok, APP_URL) == ok
    assert browser.valid_api_url(ok + "/", APP_URL) == ok
    for bad in ("https://evil.example.com", "http://gx1.execute-api.ap-southeast-1.amazonaws.com",
                "https://user@gx1.execute-api.ap-southeast-1.amazonaws.com", ok + "/stage", None, 42,
                "http://127.0.0.1:9000"):
        assert browser.valid_api_url(bad, APP_URL) == "", bad
    assert browser.valid_api_url("http://127.0.0.1:9000", "http://127.0.0.1:8000") == "http://127.0.0.1:9000"


def test_browser_settings_are_validated():
    good = config.load_config({"SSM_ENABLED": "false", "ONEX_AGENT_BROWSER_ID": BROWSER_ID,
                               "ONEX_AGENT_TICKET_APP_URL": APP_URL + "/", "ONEX_AGENT_RECORDINGS_BUCKET": BUCKET,
                               "ONEX_AGENT_BROWSER_SLOW_MO_MS": "1500"})
    assert (good.browser_id, good.ticket_app_url, good.recordings_bucket, good.browser_slow_mo_ms) == \
        (BROWSER_ID, APP_URL, BUCKET, 1500)
    assert good.browser_configured
    bad = config.load_config({"SSM_ENABLED": "false", "ONEX_AGENT_BROWSER_ID": "aws.browser.v1",
                              "ONEX_AGENT_TICKET_APP_URL": "http://main.example.com",
                              "ONEX_AGENT_RECORDINGS_BUCKET": "Bad_Bucket", "ONEX_AGENT_BROWSER_SLOW_MO_MS": "9000"})
    assert (bad.browser_id, bad.ticket_app_url, bad.recordings_bucket, bad.browser_slow_mo_ms) == ("", "", "", 0)
    assert not bad.browser_configured, "the system browser has no recording; a custom browser is required"
    for url in ("https://main.example.com/app", "https://main.example.com/?x=1", "https://u:p@main.example.com"):
        assert config.valid_ticket_app_url(url) == "", url
    assert config.valid_ticket_app_url("http://localhost:8000") == "http://localhost:8000"


def test_web_writes_follow_what_the_gateway_offers_this_user():
    report = browser.BrowserReport()
    web = browser.WebTools(cfg_with(), user(), ALL_GATEWAY, report)
    assert [t.tool_name for t in web.tools()] == ["create_ticket_via_web", "add_note_via_web"]
    read_only = [t for t in ALL_GATEWAY if t.tool_name in ("TicketApi___listTickets", "TicketApi___getTicket")]
    assert browser.WebTools(cfg_with(), user(AWS_SUB, "aws@cloud.vn"), read_only, browser.BrowserReport()).tools() == []


@pytest.mark.parametrize("cfg, the_user, tools, code", [
    (cfg_with(browser_id=""), user(), ALL_GATEWAY, "BROWSER_NOT_CONFIGURED"),
    (cfg_with(ticket_app_url=""), user(), ALL_GATEWAY, "BROWSER_NOT_CONFIGURED"),
    (cfg_with(), user(id_token=""), ALL_GATEWAY, "BROWSER_NO_USER_TOKEN"),
    (cfg_with(), user(), [t for t in ALL_GATEWAY if t.tool_name != "TicketApi___getTicket"], "BROWSER_NO_TICKET_API"),
])
def test_no_web_tools_without_browser_user_token_or_read_back(cfg, the_user, tools, code):
    report = browser.BrowserReport()
    assert browser.WebTools(cfg, the_user, tools, report).tools() == []
    assert report.usage() == {"browserSessions": 0, "browserSeconds": 0.0, "browserError": code}


def test_the_verified_id_token_is_kept_for_the_browser_but_never_shown():
    claims_now = int(time.time())
    base = {"sub": VIET_SUB, "iss": ISSUER, "iat": claims_now, "exp": claims_now + 3600}
    access = jwt.encode({**base, "token_use": "access", "client_id": CLIENT_ID}, KEY, algorithm="RS256",
                        headers={"kid": "k1"})
    id_token = jwt.encode({**base, "token_use": "id", "aud": CLIENT_ID, "email": VIET_EMAIL, "email_verified": True},
                          KEY, algorithm="RS256", headers={"kid": "k1"})
    verifier = identity.TokenVerifier(ISSUER, CLIENT_ID, jwks_client=FakeJWKS())
    verified = verifier.verify(access, id_token)
    assert verified.id_token == id_token and verified.email == VIET_EMAIL
    assert id_token not in repr(verified) and access not in repr(verified)


class FakeJWKS:
    def get_signing_key_from_jwt(self, token):
        return SimpleNamespace(key=KEY.public_key())


def test_read_back_parses_the_gateway_result():
    ticket = {"ticketId": "TK-000123", "createdBy": VIET_EMAIL}
    calls = []

    class Client:
        async def call_tool_async(self, tool_use_id, name, arguments):
            calls.append((name, arguments))
            return {"status": "success", "content": [{"text": json.dumps(ticket)}]}

    read_tool = SimpleNamespace(tool_name="TicketApi___getTicket", mcp_client=Client(),
                                mcp_tool=SimpleNamespace(name="TicketApi___getTicket"))
    counted = []
    read = browser.gateway_reader(read_tool, lambda: counted.append(1))
    assert asyncio.run(read("TK-000123")) == ticket
    assert calls == [("TicketApi___getTicket", {"id": "TK-000123"})] and counted == [1]
    assert browser.compare(ticket, {"createdBy": VIET_EMAIL}) == []
    assert browser.compare(ticket, {"createdBy": "x@y", "source": "agent"}) == ["createdBy", "source"]
    assert browser.compare(None, {"createdBy": VIET_EMAIL}) == ["ticket"]


# ════════════════════════════════════════════════════════════════════════════
# Part 2 - the scripts against the real legacy website, in a local Chrome
# ════════════════════════════════════════════════════════════════════════════
# The website is frontend/public, unchanged; only config.js points it at a
# local fake API. AgentCore Browser is replaced by a local Chrome, connected
# the same way (a Playwright Browser), so the selectors are tested against the
# real HTML, labels and JavaScript of the legacy app.

def _launch_args():
    return [{"channel": "chrome"}, {}]


@asynccontextmanager
async def local_browser(region, browser_id, session_name, slow_mo_ms):
    from playwright.async_api import async_playwright

    async with async_playwright() as playwright:
        launched = None
        for extra in _launch_args():
            try:
                launched = await playwright.chromium.launch(headless=True, **extra)
                break
            except Exception:  # noqa: BLE001
                continue
        if launched is None:
            pytest.skip("no local Chrome or Playwright Chromium (python -m playwright install chromium)")
        await launched.new_context(viewport=browser.VIEWPORT)
        try:
            yield launched, {"sessionId": f"local-{session_name}", "browserId": browser_id}
        finally:
            await launched.close()


@pytest.fixture
def site(monkeypatch):
    monkeypatch.setattr(browser, "STEP_TIMEOUT_MS", 4000)   # the failure tests wait for a missing element
    with FakeTicketApp(VIET_EMAIL) as app:
        app.store.add(title="Cảm biến kho lạnh Bình Dương vượt ngưỡng", description="Nhiệt độ cao",
                      resolverNote="Ghi chú cũ")
        yield app


def web_for(site, reader=None, the_user=None):
    report, shots = browser.BrowserReport(), FakeScreenshots()
    web = browser.WebTools(cfg_with(ticket_app_url=site.url), the_user or user(id_token=site.id_token),
                           ALL_GATEWAY, report, session_factory=local_browser, screenshots=shots)

    async def read_from_store(ticket_id):
        return dict(site.store.tickets[ticket_id]) if ticket_id in site.store.tickets else None

    web.read = reader or read_from_store
    tools = {t.tool_name: t for t in web.tools()}
    return web, tools, report, shots


def call(tool_obj, **kwargs):
    return asyncio.run(tool_obj._tool_func(**kwargs))


def test_create_ticket_via_the_website(site):
    web, tools, report, shots = web_for(site)
    result = call(tools["create_ticket_via_web"], **PRINTER)
    assert result["ticketId"] == "TK-000002" and result["verifiedByTicketApi"] is True and result["mismatches"] == []
    assert result["createdBy"] == VIET_EMAIL and result["source"] == "agent" and result["channel"] == "onex"
    assert ("POST", "/tickets") in site.store.requests, "the website called the Ticket API itself"
    assert shots.saved == [(VIET_SUB, result["browserSessionId"], ["Biểu mẫu trước khi gửi", "Kết quả trên website"])]
    session = report.to_response()["sessions"][0]
    assert session["ticketId"] == "TK-000002" and session["verified"] and session["screenshots"][0]["url"] == PRESIGNED
    assert "url" not in json.dumps(result), "the model never gets the screenshot links"


def test_add_note_via_the_website_replaces_the_note(site):
    web, tools, report, _ = web_for(site)
    result = call(tools["add_note_via_web"], ticket_id="TK-000001", note="Đã kiểm tra cảm biến, thay pin.")
    assert result["verifiedByTicketApi"] is True and result["previousNote"] == "Ghi chú cũ"
    assert site.store.tickets["TK-000001"]["resolverNote"] == "Đã kiểm tra cảm biến, thay pin."
    assert site.store.tickets["TK-000001"]["status"] == "open", "the note tool does not change the status"
    assert ("PATCH", "/tickets/TK-000001") in site.store.requests


def test_unknown_ticket_is_not_found_and_nothing_is_saved(site):
    _, tools, report, _ = web_for(site)
    result = call(tools["add_note_via_web"], ticket_id="TK-000099", note="x")
    assert result["error"] == "NOT_FOUND" and result["saved"] is False
    assert not [r for r in site.store.requests if r[0] == "PATCH"] and report.usage()["browserError"] == "NOT_FOUND"


def test_a_session_of_another_user_is_refused(site):
    _, tools, _, _ = web_for(site, the_user=user(email="aws@cloud.vn", id_token=site.id_token))
    result = call(tools["create_ticket_via_web"], **PRINTER)
    assert result["error"] == "BROWSER_SIGN_IN_FAILED" and result["saved"] is False
    assert not [r for r in site.store.requests if r[0] == "POST"]


def test_api_read_back_catches_a_website_that_saved_something_else(site):
    async def wrong_reader(ticket_id):
        return {**site.store.tickets[ticket_id], "createdBy": "someone@else.vn"}

    _, tools, report, _ = web_for(site, reader=wrong_reader)
    result = call(tools["create_ticket_via_web"], **PRINTER)
    assert result["verifiedByTicketApi"] is False and result["mismatches"] == ["createdBy"]
    assert report.to_response()["sessions"][0]["verified"] is False


def test_requests_to_other_sites_are_blocked(site):
    async def scenario():
        async with local_browser("r", BROWSER_ID, "t", 0) as (b, _):
            page = await b.contexts[0].new_page()
            app = browser.TicketAppPage(page, site.url)
            await app.open(site.id_token, VIET_EMAIL)
            outcome = await page.evaluate("fetch('https://example.com/x').then(() => 'loaded', () => 'blocked')")
            stored = await page.evaluate("sessionStorage.getItem('ticket-demo.tokens')")
            return outcome, app.blocked, app.api_origin, json.loads(stored)

    outcome, blocked, api_origin, stored = asyncio.run(scenario())
    assert outcome == "blocked" and blocked == ["https://example.com"]
    assert api_origin == site.api_url and stored == {"idToken": site.id_token}, "no access or refresh token"


# ════════════════════════════════════════════════════════════════════════════
# Part 3 - the real agent and Strands loop: preview, confirm, website, read back
# ════════════════════════════════════════════════════════════════════════════

def token(kind, sub=VIET_SUB, email=VIET_EMAIL):
    now = int(time.time())
    claims = {"sub": sub, "iss": ISSUER, "iat": now, "exp": now + 3600, "token_use": kind}
    if kind == "access":
        claims.update({"client_id": CLIENT_ID, "username": sub})
    else:
        claims.update({"aud": CLIENT_ID, "email": email, "email_verified": True})
    return jwt.encode(claims, KEY, algorithm="RS256", headers={"kid": "k1"})


def headers(sub=VIET_SUB, email=VIET_EMAIL):
    return {"Authorization": f"Bearer {token('access', sub)}", identity.ID_TOKEN_HEADER: token("id", sub, email)}


def ctx(session_id=SESSION_1, request_headers=None):
    return SimpleNamespace(session_id=session_id, request_headers=request_headers)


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


def gateway_tool(name):
    @tool(name=f"TicketApi___{name}")
    def fake(id: str = "", limit: int = 100) -> dict:  # noqa: A002
        """Ticket App tool (test stand-in)."""
        return {"items": []}
    return fake


class FakeApp:
    """Stands in for TicketAppPage in the agent tests (part 2 runs the real one)."""
    created = []

    def __init__(self, page, app_url):
        self.saved = None

    async def open(self, id_token, email):
        FakeApp.created.append(("open", email, bool(id_token)))

    async def create_ticket(self, title, description, category, priority):
        self.saved = {"ticketId": "TK-000124", "title": title, "category": category, "priority": priority,
                      "status": "open", "createdBy": VIET_EMAIL, "source": "agent", "channel": "onex"}
        FakeApp.created.append(("create", title))
        return self.saved, [("Biểu mẫu trước khi gửi", b"png")]


@pytest.fixture
def live(monkeypatch):
    service, model = FakeMemoryService(), ScriptedModel()
    FakeApp.created = []
    state = SimpleNamespace(model=model, gateway_tools=[gateway_tool(n) for n in
                                                       ("listTickets", "getTicket", "createTicket", "updateTicket")],
                            reads=[])

    @contextmanager
    def fake_gateway(url, access_token, tracker=None, return_url="", **kwargs):
        yield list(state.gateway_tools)

    @asynccontextmanager
    async def fake_session(region, browser_id, session_name, slow_mo_ms):
        state.session = (browser_id, session_name, slow_mo_ms)
        yield SimpleNamespace(contexts=[SimpleNamespace(pages=["page"])]), {"sessionId": "sess-1", "browserId": browser_id}

    def fake_reader(read_tool, on_call=None):
        async def read(ticket_id):
            on_call and on_call()
            state.reads.append(ticket_id)
            return {"ticketId": ticket_id, "title": PRINTER["title"], "category": "device", "priority": "medium",
                    "status": "open", "createdBy": VIET_EMAIL, "source": "agent", "channel": "onex",
                    "dueAt": "2026-12-19T03:00:00.000Z"}
        return read

    cfg = dataclasses.replace(agent.cfg, cognito_user_pool_id=POOL_ID, cognito_client_id=CLIENT_ID,
                              user_gateway_url="https://gw.example.com/mcp", memory_id=MEMORY_ID,
                              browser_id=BROWSER_ID, ticket_app_url=APP_URL, recordings_bucket=BUCKET,
                              browser_slow_mo_ms=1500)
    monkeypatch.setattr(agent, "cfg", cfg)
    monkeypatch.setattr(agent, "verifier", identity.TokenVerifier(ISSUER, CLIENT_ID, jwks_client=FakeJWKS()))
    monkeypatch.setattr(agent, "_conversation", [])
    monkeypatch.setattr(agent, "_session_owner", None)
    monkeypatch.setattr(agent, "model", model)
    monkeypatch.setattr(agent.gateway, "gateway_tools", fake_gateway)
    monkeypatch.setattr(memory, "_session", lambda region: FakeBotoSession(service))
    monkeypatch.setattr(browser, "agentcore_browser", fake_session)
    monkeypatch.setattr(browser, "TicketAppPage", FakeApp)
    monkeypatch.setattr(browser, "gateway_reader", fake_reader)
    monkeypatch.setattr(browser.ScreenshotStore, "save", lambda self, sub, session, shots:
                        [{"label": label, "url": PRESIGNED} for label, _ in shots])
    return state


CREATE_CALL = {"tool": "create_ticket_via_web", "input": PRINTER}


def test_web_create_needs_the_preview_and_a_yes(live):
    live.model.say(CREATE_CALL, "Cần xác nhận trước.")
    response = agent.invoke({"prompt": "Tạo ticket qua giao diện web: máy in nhãn Cần Thơ kẹt giấy"},
                            ctx(request_headers=headers()))
    assert FakeApp.created == [] and "browser" not in response and response["usage"]["browserSessions"] == 0
    assert gateway.CONFIRMATION_REQUIRED in json.dumps(live.model.requests[-1]["messages"], ensure_ascii=False)


def test_confirmed_web_create_runs_reads_back_and_reports(live):
    live.model.say("Tiêu đề: Máy in nhãn Cần Thơ kẹt giấy … Cách thực hiện: OneX thao tác trên website Ticket App "
                   "(AgentCore Browser). Xác nhận tạo ticket này?")
    agent.invoke({"prompt": "Tạo ticket qua giao diện web: máy in nhãn Cần Thơ kẹt giấy"}, ctx(request_headers=headers()))
    live.model.say(CREATE_CALL, CREATE_CALL, "Đã tạo TK-000124 qua website, Ticket App API xác nhận.")
    response = agent.invoke({"prompt": "Có"}, ctx(request_headers=headers()))

    assert FakeApp.created == [("open", VIET_EMAIL, True), ("create", PRINTER["title"])], "one web write per answer"
    assert live.session == (BROWSER_ID, live.session[1], 1500) and live.session[1].startswith("onex-create-d93a453c-")
    assert live.reads == ["TK-000124"]
    assert response["browser"] == {"sessions": [{
        "action": "create", "browserId": BROWSER_ID, "sessionId": "sess-1", "ticketId": "TK-000124",
        "verified": True, "screenshots": [{"label": "Biểu mẫu trước khi gửi", "url": PRESIGNED}]}]}
    usage = response["usage"]
    assert usage["browserSessions"] == 1 and usage["browserSeconds"] >= 0 and "browserError" not in usage
    assert usage["gatewayToolCalls"] == 1, "the read-back is a Gateway call (checked by AgentCore Policy too)"
    seen = json.dumps(live.model.requests[-1]["messages"], ensure_ascii=False)
    assert "verifiedByTicketApi" in seen and "BROWSER_ONE_WRITE_PER_ANSWER" in seen
    assert PRESIGNED not in seen and "X-Amz-Signature" not in seen, "screenshot links stay out of the model"
    assert "header.payload" not in seen and "idToken" not in seen


def test_read_only_user_gets_no_web_writes(live):
    live.gateway_tools = [gateway_tool("listTickets"), gateway_tool("getTicket")]
    live.model.say("Tài khoản của bạn chỉ được xem ticket qua OneX.")
    response = agent.invoke({"prompt": "Tạo ticket qua giao diện web: máy in kẹt giấy"},
                            ctx(request_headers=headers(AWS_SUB, "aws@cloud.vn")))
    tools = live.model.requests[-1]["tools"]
    assert "create_ticket_via_web" not in tools and "add_note_via_web" not in tools
    assert "browser" not in response and FakeApp.created == []


def test_without_the_gateway_there_is_no_web_write(live, monkeypatch):
    @contextmanager
    def down(*args, **kwargs):
        raise gateway.GatewayUnavailable("GATEWAY_UNAVAILABLE")
        yield  # pragma: no cover

    monkeypatch.setattr(agent.gateway, "gateway_tools", down)
    live.model.say("Ticket App tạm thời không khả dụng.")
    response = agent.invoke({"prompt": "Tạo ticket qua web"}, ctx(request_headers=headers()))
    assert "create_ticket_via_web" not in live.model.requests[-1]["tools"]
    assert response["usage"]["browserError"] == "BROWSER_NO_TICKET_API"


# ════════════════════════════════════════════════════════════════════════════
# Part 4 - contract, prompt, packaging, IAM, Chrome policy
# ════════════════════════════════════════════════════════════════════════════

def test_ping_reports_module_08_the_browser_feature_and_the_browser(monkeypatch):
    monkeypatch.setattr(memory, "describe_memory", lambda memory_id, region: {})
    monkeypatch.setattr(agent, "cfg", cfg_with())

    class Control:
        def get_browser(self, browserId):
            assert browserId == BROWSER_ID
            return {"status": "READY", "recording": {"enabled": True}}

    monkeypatch.setattr(browser, "describe_browser", lambda cfg: ORIGINAL_DESCRIBE(cfg, Control()))
    reply = agent.invoke({"action": "ping"}, ctx())
    assert reply["module"] == "08-browser" and reply["features"] == ["memory", "signIn", "policy", "browser"]
    assert reply["browserId"] == BROWSER_ID and reply["browserStatus"] == "READY" and reply["browserRecording"] is True
    assert reply["ticketAppUrl"] == APP_URL


ORIGINAL_DESCRIBE = browser.describe_browser


def test_ping_without_a_browser():
    assert browser.describe_browser(cfg_with(browser_id="")) == {
        "browserId": None, "ticketAppUrl": APP_URL, "browserStatus": "NOT_CONFIGURED"}


def test_prompt_limits_the_website_to_explicit_requests_and_keeps_the_module_07_rules():
    prompt = agent.SYSTEM_PROMPT
    assert "create_ticket_via_web" in prompt and "add_note_via_web" in prompt
    assert "only when the user asks to do it through the website" in prompt
    assert "Cách thực hiện: OneX thao tác trên website Ticket App (AgentCore Browser)" in prompt
    assert "Never write a link or a URL yourself" in prompt and "verifiedByTicketApi" in prompt
    assert "POLICY_DENIED" in prompt and "CONNECTION_REQUIRED" in prompt and "Xác nhận tạo ticket này?" in prompt
    assert APP_URL not in prompt and "amplifyapp" not in prompt, "the model gets no URL to browse"


def test_shared_modules_are_copies_of_earlier_modules():
    for name, module in (("gateway.py", "07-policy"), ("memory.py", "05-memory"),
                         ("knowledge_base.py", "03-kb"), ("tests/fake_memory.py", "07-policy")):
        assert filecmp.cmp(HERE / name, ROOT / module / name, shallow=False), name


def test_identity_differs_from_module_06_only_by_the_id_token():
    import difflib

    def code(path):   # without the module docstring
        text = path.read_text(encoding="utf-8")
        return text[text.index('"""', 3) + 3:].splitlines()

    changed = [line for line in difflib.unified_diff(code(ROOT / "06-identity" / "identity.py"),
                                                     code(HERE / "identity.py"), lineterm="", n=0)
               if line[:1] in "+-" and not line.startswith(("+++", "---"))]
    assert changed and all("id_token" in line or "User(sub=sub, email=email" in line for line in changed), changed


def test_course_code_is_gone():
    for gone in ("site", "tools", "shopsmart-carrier-browser.yaml"):
        assert not (HERE / gone).exists(), gone
    for path in [*HERE.glob("*.py"), *HERE.glob("*/*.json"), HERE / "README.md"]:
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"ShopSmart|shopsmart|Aria\b|us-east-1|carrier", text), path


def test_dockerignore_ships_only_needed_files():
    allowed = {line[1:] for line in (HERE / "Dockerfile.dockerignore").read_text().splitlines() if line.startswith("!")}
    names = ("requirements.txt", "agent.py", "browser.py", "config.py", "gateway.py", "identity.py",
             "knowledge_base.py", "memory.py")
    assert allowed == {f"08-browser/{n}" for n in names} | {"shared/onex_usage.py", "shared/models.json"}
    dockerfile = (HERE / "Dockerfile").read_text()
    for name in names[1:]:
        assert f"08-browser/{name}" in dockerfile
    assert "USER onex" in dockerfile and "python:3.13-slim" in dockerfile
    assert "playwright install" not in dockerfile, "no browser in the image: Chrome runs in AgentCore Browser"


def test_requirements_are_module_07_plus_playwright():
    def pins(path):
        return [l for l in path.read_text().splitlines() if l and not l.startswith(("#", "-r"))]

    assert sorted(pins(HERE / "requirements.txt")) == sorted(pins(ROOT / "07-policy" / "requirements.txt")
                                                             + ["playwright==1.66.0"])
    assert all(re.fullmatch(r"[A-Za-z0-9-]+==[0-9.]+", line) for line in pins(HERE / "requirements-dev.txt"))


def actions_by_resource(path):
    policy = json.loads(path.read_text())
    found = {}
    for statement in policy["Statement"]:
        assert statement["Effect"] == "Allow"
        actions = statement["Action"] if isinstance(statement["Action"], list) else [statement["Action"]]
        resources = statement["Resource"] if isinstance(statement["Resource"], list) else [statement["Resource"]]
        for resource in resources:
            found.setdefault(resource, set()).update(actions)
    return found


def test_runtime_role_can_use_only_the_ticket_app_browser_and_the_screenshot_prefix():
    found = actions_by_resource(HERE / "iam" / "runtime-browser-policy.json")
    assert found == {
        "arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT_ID}:browser-custom/${BROWSER_ID}": {
            "bedrock-agentcore:StartBrowserSession", "bedrock-agentcore:GetBrowserSession",
            "bedrock-agentcore:StopBrowserSession", "bedrock-agentcore:ConnectBrowserAutomationStream",
            "bedrock-agentcore:GetBrowser"},
        "arn:aws:s3:::${RECORDINGS_BUCKET}/screenshots/*": {"s3:PutObject", "s3:GetObject"},
    }, "no live view, no stream takeover, no recordings, no other browser"


def test_browser_role_writes_recordings_and_reads_its_chrome_policy_only():
    found = actions_by_resource(HERE / "iam" / "browser-execution-policy.json")
    assert found["arn:aws:s3:::${RECORDINGS_BUCKET}/recordings/*"] == {
        "s3:PutObject", "s3:ListMultipartUploadParts", "s3:AbortMultipartUpload"}
    assert found["arn:aws:s3:::${RECORDINGS_BUCKET}/browser-policy/*"] == {"s3:GetObject", "s3:GetObjectVersion"}
    assert "s3:GetObject" not in found["arn:aws:s3:::${RECORDINGS_BUCKET}/recordings/*"]
    trust = json.loads((HERE / "iam" / "browser-trust-policy.json").read_text())["Statement"][0]
    assert trust["Principal"] == {"Service": "bedrock-agentcore.amazonaws.com"}
    assert trust["Condition"]["StringEquals"]["aws:SourceAccount"] == "${ACCOUNT_ID}"


def test_bucket_keeps_recordings_for_admins_tls_only_and_short_lived():
    statements = {s["Sid"]: s for s in json.loads((HERE / "s3" / "bucket-policy.json").read_text())["Statement"]}
    assert statements["TlsOnly"]["Effect"] == "Deny"
    admins = statements["RecordingsAreForAdminsOnly"]
    assert admins["Effect"] == "Deny" and admins["Resource"].endswith("/recordings/*")
    assert admins["Condition"] == {"StringNotEquals": {"aws:PrincipalArn": "${ADMIN_PRINCIPAL_ARN}"}}
    rules = {r["ID"]: r for r in json.loads((HERE / "s3" / "lifecycle.json").read_text())["Rules"]}
    assert rules["recordings-7-days"]["Expiration"] == {"Days": 7}
    assert rules["screenshots-1-day"]["Expiration"] == {"Days": 1}


def test_managed_chrome_policy_blocks_every_site_but_the_ticket_app():
    policy = json.loads((HERE / "browser-policy" / "ticket-app-only.json").read_text())
    assert policy["URLBlocklist"] == ["*"]
    assert policy["URLAllowlist"] == ["${TICKET_APP_URL}", "${TICKET_API_URL}", "about:blank"]
    assert policy["PasswordManagerEnabled"] is False and policy["DownloadRestrictions"] == 3


def test_presigned_screenshot_links_expire_and_stay_under_the_user_prefix():
    calls = []

    class S3:
        def put_object(self, **kwargs):
            calls.append(("put", kwargs["Key"], kwargs["ContentType"]))

        def generate_presigned_url(self, method, Params, ExpiresIn):  # noqa: N803
            calls.append(("sign", Params["Key"], ExpiresIn))
            return PRESIGNED

    links = browser.ScreenshotStore(BUCKET, "ap-southeast-1", S3()).save(VIET_SUB, "sess-1", [("A", b"1"), ("B", b"2")])
    assert links == [{"label": "A", "url": PRESIGNED}, {"label": "B", "url": PRESIGNED}]
    assert calls[0] == ("put", f"screenshots/{VIET_SUB}/sess-1/1.png", "image/png")
    assert calls[1] == ("sign", f"screenshots/{VIET_SUB}/sess-1/1.png", 900)
    assert browser.ScreenshotStore("", "ap-southeast-1").save(VIET_SUB, "s", [("A", b"1")]) == []
