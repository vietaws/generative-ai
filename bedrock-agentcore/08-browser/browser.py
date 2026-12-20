"""
OneX Agent - Module 08: the legacy Ticket App website through AgentCore Browser.

Two fixed, scripted tools let OneX use the Ticket App the way a person does,
in its web UI:

  create_ticket_via_web(title, description, category, priority)
      opens "Tạo ticket", fills Tiêu đề, Mô tả, Danh mục, Mức ưu tiên, submits
  add_note_via_web(ticket_id, note)
      searches the ticket, opens it, writes Ghi chú xử lý, clicks Lưu

The model chooses the tool and its inputs. It never browses: there is no
"go to URL" or "click" tool, and the scripts below are the only things the
browser does. Each call runs in a new session of the custom AgentCore Browser
(browser_id), with session recording to S3, so people can watch it live in
the console (Live View) and replay it afterwards.

Who the website thinks you are
  The website (frontend/public/js/auth.js) keeps the user's Cognito tokens in
  sessionStorage under "ticket-demo.tokens" and calls the Ticket API with the
  ID token. This code (never the model) loads the signed-in user's verified
  ID token there, so the website shows Viet Tran's own session and every
  ticket is recorded with his email. The ID token was issued to the onex-ui
  client, so the Ticket API records source = agent and channel = onex (legacy
  change L7). No password and no refresh token ever reach the browser.

Guard rails (all in code, none in the prompt)
  - URL allowlist: only the Ticket App origin and the Ticket API origin it
    loads from its own config.js. Every other request is aborted here, and
    the browser's managed Chrome policy (browser-policy/) blocks navigation
    to other sites as a second layer.
  - The write tools are offered only when the Gateway lists the matching
    Ticket App write tool for this user, so a user AgentCore Policy keeps
    read-only (module 07) gets no web write either. Cedar does not see
    Browser actions; this is how the module 07 decision carries over.
  - Same confirmation as the Gateway writes: preview, "Xác nhận …?", yes.
    One browser write per answer.
  - After the website reports success, the result is read back through the
    Gateway (TicketApi___getTicket) and compared: the website is checked by
    the API, not trusted.
  - Screenshots go to a private S3 bucket and come back as presigned links
    for the OneX UI. The model never sees the links.

costUsd stays model tokens only. AgentCore Browser is billed per vCPU-hour
and GB-hour of the session; usage reports the session seconds.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import uuid
from contextlib import asynccontextmanager
from urllib.parse import urlparse

from strands import tool
from strands.hooks import BeforeToolCallEvent, HookProvider, HookRegistry

import gateway

logger = logging.getLogger("onex.browser")

CREATE_TOOL = "create_ticket_via_web"
NOTE_TOOL = "add_note_via_web"
BROWSER_TOOLS = frozenset({CREATE_TOOL, NOTE_TOOL})
# A web write is offered only if the Gateway lets this user make the same change.
REQUIRED_GATEWAY_TOOL = {CREATE_TOOL: f"{gateway.TOOL_PREFIX}createTicket",
                         NOTE_TOOL: f"{gateway.TOOL_PREFIX}updateTicket"}
READ_TOOL = f"{gateway.TOOL_PREFIX}getTicket"

TOKENS_KEY = "ticket-demo.tokens"          # frontend/public/js/auth.js
SESSION_TIMEOUT_SECONDS = 300               # a script needs well under a minute
VIEWPORT = {"width": 1280, "height": 800}
STEP_TIMEOUT_MS = 20_000
SCREENSHOT_URL_TTL_SECONDS = 900            # 15 minutes
MAX_SESSIONS_IN_RESPONSE = 3

# frontend/public/js/i18n.js: the labels the scripts look for (by role and label,
# so the legacy app needs no test IDs).
UI = {
    "create": "Tạo ticket",
    "create_dialog": "Tạo ticket mới",
    "title": "Tiêu đề",
    "description": "Mô tả",
    "category": "Danh mục",
    "priority": "Mức ưu tiên",
    "created": "Đã tạo ticket mới.",
    "search": "Tìm theo mã, tiêu đề, mô tả",
    "detail_dialog": "Chi tiết ticket",
    "note": "Ghi chú xử lý",
    "save": "Lưu",
    "updated": "Đã cập nhật ticket.",
    "sign_out": "Đăng xuất",
}
# backend/src/domain.mjs
CATEGORIES = ("technical", "business", "account", "leave", "device")
PRIORITIES = ("low", "medium", "high")
LIMITS = {"title": 200, "description": 5000, "resolverNote": 2000}
TICKET_ID_RE = re.compile(r"^TK-\d{6,}$")
# The Ticket API is an API Gateway HTTP API (or the local test API).
API_HOST_RE = re.compile(r"^[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com$")
LOCAL_HOSTS = {"localhost", "127.0.0.1"}


class BrowserError(Exception):
    """A browser step failed. code is safe to show to the model and the user."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.detail = detail


# ── input checks (same rules as the Ticket API, before a session is started) ──

def check_create(title, description, category, priority) -> dict:
    values = {"title": title.strip() if isinstance(title, str) else "",
              "description": description.strip() if isinstance(description, str) else "",
              "category": category, "priority": priority}
    for field in ("title", "description"):
        if not values[field]:
            raise BrowserError("REQUIRED", field)
        if len(values[field]) > LIMITS[field]:
            raise BrowserError("TOO_LONG", field)
    if category not in CATEGORIES:
        raise BrowserError("INVALID_ENUM", "category")
    if priority not in PRIORITIES:
        raise BrowserError("INVALID_ENUM", "priority")
    return values


def check_note(ticket_id, note) -> dict:
    ticket_id = ticket_id.strip().upper() if isinstance(ticket_id, str) else ""
    note = note.strip() if isinstance(note, str) else ""
    if not TICKET_ID_RE.match(ticket_id):
        raise BrowserError("INVALID_TICKET_ID", "ticket_id")
    if not note:
        raise BrowserError("REQUIRED", "resolverNote")
    if len(note) > LIMITS["resolverNote"]:
        raise BrowserError("TOO_LONG", "resolverNote")
    return {"ticket_id": ticket_id, "note": note}


def origin(url: str) -> str:
    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}".lower()


def valid_api_url(raw, app_url: str) -> str:
    """The website's Ticket API origin if it is the HTTP API (or a local test API), else ''."""
    url = raw.strip().rstrip("/") if isinstance(raw, str) else ""
    parsed = urlparse(url)
    if parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("",):
        return ""
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "https" and API_HOST_RE.match(host):
        return origin(url)
    # The local test site (http://localhost) may use a local test API.
    if parsed.scheme == "http" and host in LOCAL_HOSTS and urlparse(app_url).hostname in LOCAL_HOSTS:
        return origin(url)
    return ""


# ── one session of the custom AgentCore Browser ──────────────────────────────

@asynccontextmanager
async def agentcore_browser(region: str, browser_id: str, session_name: str, slow_mo_ms: int):
    """Start a session of the custom browser, connect Playwright over CDP, stop it afterwards.

    Yields (playwright Browser, {"sessionId", "browserId"}). The automation
    stream is signed with the Runtime role (SigV4); no token is in the URL.
    """
    from bedrock_agentcore.tools.browser_client import BrowserClient
    from playwright.async_api import async_playwright

    client = BrowserClient(region)
    try:
        await asyncio.to_thread(client.start, identifier=browser_id, name=session_name,
                                session_timeout_seconds=SESSION_TIMEOUT_SECONDS, viewport=VIEWPORT)
    except Exception as error:  # noqa: BLE001 - reported as a code
        text = f"{type(error).__name__} {error}"
        code = ("BROWSER_ACCESS_DENIED" if "AccessDenied" in text else
                "BROWSER_NOT_FOUND" if "ResourceNotFound" in text else
                "BROWSER_BUSY" if "Throttl" in text or "ServiceQuota" in text else "BROWSER_UNAVAILABLE")
        logger.error("StartBrowserSession failed (%s): %s", code, text[:300])
        raise BrowserError(code) from error
    info = {"sessionId": client.session_id, "browserId": client.identifier}
    logger.info("🌐 Browser session %s started on %s", info["sessionId"], info["browserId"])
    try:
        ws_url, headers = client.generate_ws_headers()
        async with async_playwright() as playwright:
            browser = await playwright.chromium.connect_over_cdp(ws_url, headers=headers, slow_mo=slow_mo_ms)
            try:
                yield browser, info
            finally:
                await browser.close()
    finally:
        try:
            await asyncio.to_thread(client.stop)
        except Exception as error:  # noqa: BLE001 - the session times out on its own
            logger.warning("StopBrowserSession failed: %s", type(error).__name__)


# ── the fixed scripts ────────────────────────────────────────────────────────

class TicketAppPage:
    """The legacy Ticket App website in one browser page, signed in as the user."""

    def __init__(self, page, app_url: str):
        self.page = page
        self.app_url = app_url.rstrip("/")
        self.allowed = {origin(self.app_url)}
        self.blocked: list[str] = []
        self.api_origin = ""
        self.saved: dict | None = None   # what the Ticket API answered to the submit, once it did

    async def _route(self, route):
        url = route.request.url
        if origin(url) in self.allowed or url.startswith(("data:", "blob:", "about:")):
            await route.continue_()
            return
        self.blocked.append(origin(url))
        logger.warning("🚫 Browser request to %s blocked (not the Ticket App)", origin(url))
        await route.abort("blockedbyclient")

    async def open(self, id_token: str, email: str) -> None:
        """Open the website and load the user's session the way the website stores it."""
        if not id_token:
            raise BrowserError("BROWSER_NO_USER_TOKEN")
        self.page.set_default_timeout(STEP_TIMEOUT_MS)
        # The website hides the email on narrow screens; the session's default
        # window size depends on how the browser was started, so set it here.
        await self.page.set_viewport_size(VIEWPORT)
        await self.page.context.route("**/*", self._route)
        try:
            await self.page.goto(self.app_url + "/", wait_until="domcontentloaded")
            # The website's own config names its Ticket API; allow exactly that origin.
            raw_api = await self.page.evaluate("async (u) => (await import(u)).CONFIG.apiUrl",
                                               self.app_url + "/config.js")
        except BrowserError:
            raise
        except Exception as error:  # noqa: BLE001
            raise BrowserError("TICKET_APP_UNREACHABLE", type(error).__name__) from error
        self.api_origin = valid_api_url(raw_api, self.app_url)
        if not self.api_origin:
            raise BrowserError("TICKET_APP_UNEXPECTED_API")
        self.allowed.add(self.api_origin)
        # Only the ID token: the website needs nothing else to call the API, and
        # without a refresh token it signs out when the token expires.
        await self.page.evaluate("([key, value]) => sessionStorage.setItem(key, value)",
                                 [TOKENS_KEY, json.dumps({"idToken": id_token})])
        await self.page.reload(wait_until="domcontentloaded")
        try:
            await self.page.get_by_role("button", name=UI["sign_out"], exact=True).wait_for()
            # The website shows the email of the session it loaded: it must be this user.
            await self.page.get_by_text(email, exact=True).first.wait_for(state="attached")
        except Exception as error:  # noqa: BLE001
            raise BrowserError("BROWSER_SIGN_IN_FAILED", type(error).__name__) from error

    def _is_api_call(self, method: str, path_re: str):
        pattern = re.compile(path_re)

        def match(response) -> bool:
            parsed = urlparse(response.url)
            return (response.request.method == method and origin(response.url) == self.api_origin
                    and bool(pattern.fullmatch(parsed.path)))
        return match

    async def _submit(self, button, method: str, path_re: str) -> dict:
        async with self.page.expect_response(self._is_api_call(method, path_re)) as info:
            await button.click()
        response = await info.value
        try:
            data = await response.json()
        except Exception:  # noqa: BLE001
            data = {}
        if not response.ok:
            raise BrowserError("TICKET_APP_REJECTED", str(data.get("error") or response.status)[:60])
        self.saved = data if isinstance(data, dict) else {}
        return self.saved

    async def create_ticket(self, title: str, description: str, category: str, priority: str):
        page = self.page
        await page.get_by_role("main").get_by_role("button", name=UI["create"], exact=True).click()
        dialog = page.get_by_role("dialog", name=UI["create_dialog"])
        try:
            await dialog.get_by_label(UI["title"], exact=True).fill(title)
            await dialog.get_by_label(UI["description"], exact=True).fill(description)
            await dialog.get_by_label(UI["category"], exact=True).select_option(category)
            await dialog.get_by_label(UI["priority"], exact=True).select_option(priority)
        except Exception as error:  # noqa: BLE001
            raise BrowserError("TICKET_APP_FORM_CHANGED", type(error).__name__) from error
        form = await page.screenshot()
        ticket = await self._submit(dialog.get_by_role("button", name=UI["create"], exact=True), "POST", r"/tickets")
        await page.get_by_text(UI["created"], exact=True).wait_for()
        return ticket, [("Biểu mẫu trước khi gửi", form), ("Kết quả trên website", await page.screenshot())]

    async def add_note(self, ticket_id: str, note: str):
        page = self.page
        await page.get_by_label(UI["search"], exact=True).fill(ticket_id)
        card = page.get_by_role("button", name=re.compile(rf"^{re.escape(ticket_id)}\b"))
        try:
            await card.first.wait_for()
        except Exception as error:  # noqa: BLE001
            raise BrowserError("NOT_FOUND", ticket_id) from error
        await card.first.click()
        dialog = page.get_by_role("dialog", name=f"{UI['detail_dialog']} {ticket_id}")
        field = dialog.get_by_label(UI["note"], exact=True)
        try:
            await field.wait_for()
            previous = await field.input_value()
            await field.fill(note)
        except Exception as error:  # noqa: BLE001
            raise BrowserError("TICKET_APP_FORM_CHANGED", type(error).__name__) from error
        form = await page.screenshot()
        ticket = await self._submit(dialog.get_by_role("button", name=UI["save"], exact=True),
                                    "PATCH", rf"/tickets/{re.escape(ticket_id)}")
        await page.get_by_text(UI["updated"], exact=True).wait_for()
        shots = [("Biểu mẫu trước khi lưu", form), ("Kết quả trên website", await page.screenshot())]
        return ticket, previous, shots


# ── screenshots ──────────────────────────────────────────────────────────────

class ScreenshotStore:
    """Private S3 objects under screenshots/<user sub>/<session>/, shared as presigned links."""

    def __init__(self, bucket: str, region: str, client=None):
        self.bucket = bucket
        self.region = region
        self._client = client

    def _s3(self):
        if self._client is None:
            import boto3
            from botocore.config import Config

            self._client = boto3.client("s3", region_name=self.region,
                                        config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}))
        return self._client

    def save(self, user_sub: str, session_id: str, shots: list) -> list[dict]:
        if not self.bucket:
            return []
        links = []
        for index, (label, png) in enumerate(shots, start=1):
            key = f"screenshots/{user_sub}/{session_id}/{index}.png"
            try:
                self._s3().put_object(Bucket=self.bucket, Key=key, Body=png, ContentType="image/png")
                url = self._s3().generate_presigned_url("get_object", Params={"Bucket": self.bucket, "Key": key},
                                                        ExpiresIn=SCREENSHOT_URL_TTL_SECONDS)
            except Exception as error:  # noqa: BLE001 - screenshots must never break the write
                logger.warning("Screenshot upload failed: %s", type(error).__name__)
                continue
            links.append({"label": label, "url": url})
        return links


# ── per-prompt report for the response and the usage line ────────────────────

class BrowserReport:
    def __init__(self):
        self.sessions: list[dict] = []
        self.seconds = 0.0
        self.error = ""

    def add(self, entry: dict, seconds: float) -> None:
        self.seconds += seconds
        if len(self.sessions) < MAX_SESSIONS_IN_RESPONSE:
            self.sessions.append(entry)

    def usage(self) -> dict:
        fields = {"browserSessions": len(self.sessions), "browserSeconds": round(self.seconds, 1)}
        if self.error:
            fields["browserError"] = self.error
        return fields

    def to_response(self) -> dict | None:
        return {"sessions": [dict(s) for s in self.sessions]} if self.sessions else None


# ── read-back through the Gateway ────────────────────────────────────────────

def gateway_reader(read_tool, on_call=None):
    """async (ticket_id) -> ticket dict or None, through TicketApi___getTicket on the same MCP session."""

    async def read(ticket_id: str) -> dict | None:
        if on_call:
            on_call()
        result = await read_tool.mcp_client.call_tool_async(
            tool_use_id=f"verify-{uuid.uuid4().hex[:12]}", name=read_tool.mcp_tool.name,
            arguments={"id": ticket_id})
        if not isinstance(result, dict) or result.get("status") != "success":
            return None
        structured = result.get("structuredContent")
        if isinstance(structured, dict) and structured.get("ticketId"):
            return structured
        for block in result.get("content") or []:
            try:
                data = json.loads(block.get("text", ""))
            except (ValueError, AttributeError):
                continue
            if isinstance(data, dict) and data.get("ticketId"):
                return data
        return None

    return read


def compare(ticket: dict | None, expected: dict) -> list[str]:
    """Fields where the Ticket API disagrees with what the website should have saved."""
    if not ticket:
        return ["ticket"]
    return sorted(field for field, value in expected.items() if ticket.get(field) != value)


# ── the tools and their guard ────────────────────────────────────────────────

BROWSER_WRITE_DONE = (
    "BROWSER_ONE_WRITE_PER_ANSWER: OneX already changed the Ticket App through the website in this "
    "answer, so nothing more was done. Report the result you have."
)


class BrowserGuard(HookProvider):
    """The module 04 confirmation rule for the web writes, plus one web write per answer."""

    def __init__(self, gateway_guard: gateway.ToolCallGuard):
        self.gateway_guard = gateway_guard
        self.writes = 0
        self.blocked = 0

    def register_hooks(self, registry: HookRegistry, **kwargs) -> None:
        registry.add_callback(BeforeToolCallEvent, self.before_tool_call)

    def before_tool_call(self, event: BeforeToolCallEvent) -> None:
        name = event.tool_use.get("name", "")
        if name not in BROWSER_TOOLS:
            return
        if not self.gateway_guard.writes_allowed:
            event.cancel_tool = gateway.CONFIRMATION_REQUIRED
            self.blocked += 1
            logger.info("🛑 %s blocked: no confirmation in this turn", name)
            return
        if self.writes:
            event.cancel_tool = BROWSER_WRITE_DONE
            return
        self.writes += 1


class WebTools:
    """The Browser tools of one prompt, for one verified user."""

    def __init__(self, cfg, user, gateway_tools: list, report: BrowserReport, on_gateway_call=None,
                 session_factory=None, screenshots: ScreenshotStore | None = None):
        self.cfg = cfg
        self.user = user
        self.report = report
        self.session_factory = session_factory or agentcore_browser
        self.screenshots = screenshots or ScreenshotStore(cfg.recordings_bucket, cfg.region)
        names = {getattr(t, "tool_name", "") for t in gateway_tools}
        read_tool = next((t for t in gateway_tools if getattr(t, "tool_name", "") == READ_TOOL), None)
        self.read = gateway_reader(read_tool, on_gateway_call) if read_tool is not None else None
        self.offered = [name for name, needed in REQUIRED_GATEWAY_TOOL.items() if needed in names]
        if not cfg.browser_configured:
            report.error = "BROWSER_NOT_CONFIGURED"
        elif not user.id_token:
            report.error = "BROWSER_NO_USER_TOKEN"
        elif self.read is None:
            report.error = "BROWSER_NO_TICKET_API"   # nothing to verify the website against

    @property
    def available(self) -> bool:
        return not self.report.error

    def tools(self) -> list:
        if not self.available:
            return []
        by_name = {CREATE_TOOL: self._create_tool(), NOTE_TOOL: self._note_tool()}
        return [by_name[name] for name in self.offered]

    async def _run(self, action: str, script, expected_fn) -> dict:
        started = time.monotonic()
        name = f"onex-{action}-{self.user.sub[:8]}-{uuid.uuid4().hex[:8]}"
        entry = {"action": action, "browserId": self.cfg.browser_id, "sessionId": "", "ticketId": "",
                 "verified": False, "screenshots": []}
        app: TicketAppPage | None = None
        extra, shots = {}, []
        try:
            async with self.session_factory(self.cfg.region, self.cfg.browser_id, name,
                                            self.cfg.browser_slow_mo_ms) as (browser, info):
                entry["sessionId"] = info.get("sessionId", "")
                context = browser.contexts[0] if browser.contexts else await browser.new_context()
                page = context.pages[0] if context.pages else await context.new_page()
                app = TicketAppPage(page, self.cfg.ticket_app_url)
                await app.open(self.user.id_token, self.user.email)
                ticket, extra, shots = await script(app)
        except Exception as error:  # noqa: BLE001 - reported as a code
            code = error.code if isinstance(error, BrowserError) else "BROWSER_FAILED"
            detail = error.detail if isinstance(error, BrowserError) else type(error).__name__
            logger.warning("🌐 %s failed: %s %s", action, code, detail, exc_info=not isinstance(error, BrowserError))
            if app is None or app.saved is None:
                # The Ticket API never accepted a submit in this session: nothing was saved.
                self.report.error = code
                self.report.add({**entry, "error": code}, time.monotonic() - started)
                return {"error": code, "field": detail if isinstance(error, BrowserError) and detail else None,
                        "saved": False, "browserSessionId": entry["sessionId"] or None}
            # The submit went through and a later step failed: the API decides what happened.
            self.report.error = code
            ticket = app.saved
            extra = {**extra, "laterStepFailed": code}

        ticket_id = ticket.get("ticketId", "") if isinstance(ticket, dict) else ""
        stored = await self.read(ticket_id) if ticket_id else None
        mismatches = compare(stored, expected_fn(ticket_id))
        entry.update({"ticketId": ticket_id, "verified": not mismatches,
                      "screenshots": await asyncio.to_thread(self.screenshots.save, self.user.sub,
                                                             entry["sessionId"], shots)})
        self.report.add(entry, time.monotonic() - started)
        logger.info("🌐 %s %s via website, verified=%s mismatches=%s session=%s", action, ticket_id,
                    not mismatches, mismatches, entry["sessionId"])
        shown = stored or ticket or {}
        result = {key: shown.get(key) for key in ("ticketId", "title", "status", "category", "priority", "dueAt",
                                                   "createdBy", "updatedBy", "resolverNote", "source", "channel")
                  if shown.get(key) not in (None, "")}
        result.update({"doneVia": "Ticket App website (AgentCore Browser)",
                       "verifiedByTicketApi": not mismatches, "mismatches": mismatches,
                       "screenshots": len(entry["screenshots"]), "browserSessionId": entry["sessionId"], **extra})
        return result

    def _create_tool(self):
        web = self

        @tool(name=CREATE_TOOL)
        async def create_ticket_via_web(title: str, description: str, category: str, priority: str) -> dict:
            """
            Create a ticket by filling in the "Tạo ticket" form on the Ticket App website, the way a
            person does, in a recorded AgentCore Browser session signed in as the current user.

            Use it only when the user asks to do it through the website or web UI ("qua giao diện
            web", "trên website", "bằng trình duyệt"). Otherwise use TicketApi___createTicket.
            Same rules as TicketApi___createTicket: preview first, call only after the user confirms.

            Args:
                title: Tiêu đề, at most 200 characters.
                description: Mô tả, at most 5000 characters.
                category: technical | business | account | leave | device
                priority: low | medium | high

            Returns:
                The created ticket as read back through the Ticket API, "verifiedByTicketApi",
                "mismatches", "browserSessionId"; or {"error": ...}.
            """
            try:
                values = check_create(title, description, category, priority)
            except BrowserError as error:
                return {"error": error.code, "field": error.detail}
            logger.info("🔧 %s(category=%s, priority=%s)", CREATE_TOOL, category, priority)

            async def script(app: TicketAppPage):
                ticket, shots = await app.create_ticket(**values)
                return ticket, {}, shots

            return await web._run("create", script, lambda _id: {
                "title": values["title"], "category": values["category"], "priority": values["priority"],
                "createdBy": web.user.email, "source": "agent", "channel": "onex"})

        return create_ticket_via_web

    def _note_tool(self):
        web = self

        @tool(name=NOTE_TOOL)
        async def add_note_via_web(ticket_id: str, note: str) -> dict:
            """
            Write the resolution note (Ghi chú xử lý) of a ticket on the Ticket App website, the way
            a person does, in a recorded AgentCore Browser session signed in as the current user.
            The website keeps one note per ticket: the new note replaces the current one. The
            status is not changed.

            Use it only when the user asks to do it through the website or web UI. Otherwise use
            TicketApi___updateTicket. Get the ticket first and show the old → new note in the
            preview; call only after the user confirms.

            Args:
                ticket_id: For example "TK-000123".
                note: The full new note, at most 2000 characters.

            Returns:
                The ticket as read back through the Ticket API, "previousNote", "verifiedByTicketApi",
                "mismatches", "browserSessionId"; or {"error": ...}.
            """
            try:
                values = check_note(ticket_id, note)
            except BrowserError as error:
                return {"error": error.code, "field": error.detail}
            logger.info("🔧 %s(ticket_id=%s, note_chars=%d)", NOTE_TOOL, values["ticket_id"], len(values["note"]))

            async def script(app: TicketAppPage):
                ticket, previous, shots = await app.add_note(values["ticket_id"], values["note"])
                return ticket, {"previousNote": previous}, shots

            return await web._run("note", script, lambda _id: {
                "ticketId": values["ticket_id"], "resolverNote": values["note"],
                "updatedBy": web.user.email, "updatedChannel": "onex"})

        return add_note_via_web


# ── ping ─────────────────────────────────────────────────────────────────────

def describe_browser(cfg, client=None) -> dict:
    """browserId, browserStatus (GetBrowser) and the website for the ping."""
    reply = {"browserId": cfg.browser_id or None, "ticketAppUrl": cfg.ticket_app_url or None}
    if not cfg.browser_id:
        reply["browserStatus"] = "NOT_CONFIGURED"
        return reply
    try:
        if client is None:
            import boto3

            client = boto3.client("bedrock-agentcore-control", region_name=cfg.region)
        found = client.get_browser(browserId=cfg.browser_id)
        reply["browserStatus"] = found.get("status")
        reply["browserRecording"] = bool((found.get("recording") or {}).get("enabled"))
    except Exception as error:  # noqa: BLE001
        reply["browserStatus"] = "ACCESS_DENIED" if "AccessDenied" in f"{type(error).__name__} {error}" else "UNKNOWN"
    return reply
