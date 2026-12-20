"""
The real legacy Ticket App website (frontend/public) on localhost, with a
small in-memory Ticket API behind it, for the local Browser tests.

  site  http://127.0.0.1:<port>/            frontend/public, except /config.js,
                                             which points the website at the fake API
  api   http://127.0.0.1:<port>/tickets      GET, POST, GET /{id}, PATCH /{id}

The fake API accepts only "Bearer <the ID token given to it>", records the
email of that token as createdBy/updatedBy and, like the real API after
legacy change L7 (an onex-ui ID token), source = agent and channel = onex.
It is a stand-in for the browser scripts only; backend/test covers the real
API.
"""

from __future__ import annotations

import base64
import json
import re
import threading
from datetime import datetime, timedelta, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from functools import partial

FRONTEND = Path(__file__).resolve().parents[3] / "frontend" / "public"
SLA_HOURS = {"high": 4, "medium": 24, "low": 72}


def fake_id_token(email: str, sub: str = "d93a453c-9041-708f-b0d0-e839d14fe55e") -> str:
    """An unsigned token with the claims the website reads (it does not verify signatures)."""
    def part(data: dict) -> str:
        return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")
    return f"{part({'alg': 'none'})}.{part({'sub': sub, 'email': email, 'token_use': 'id'})}.sig"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class TicketStore:
    def __init__(self):
        self.tickets: dict[str, dict] = {}
        self.seq = 0
        self.requests: list[tuple[str, str]] = []
        self.lock = threading.Lock()

    def add(self, **fields) -> dict:
        with self.lock:
            self.seq += 1
            now = datetime.now(timezone.utc)
            ticket = {"ticketId": f"TK-{self.seq:06d}", "title": "", "description": "", "category": "technical",
                      "priority": "medium", "status": "open", "createdAt": _now(), "updatedAt": _now(),
                      "dueAt": (now + timedelta(hours=24)).isoformat().replace("+00:00", "Z"),
                      "createdBy": "pham.thu.ha@demo.local", "resolver": "", "resolverNote": "",
                      "aiSuggestion": "", "source": "seed", "isOverdue": False, **fields}
            self.tickets[ticket["ticketId"]] = ticket
            return ticket


def _api_handler(store: TicketStore, id_token: str, email: str):
    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def _send(self, status: int, body: dict | None = None):
            data = json.dumps(body or {}).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "authorization, content-type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):  # noqa: N802
            self._send(204)

        def _authorized(self) -> bool:
            if self.headers.get("Authorization") != f"Bearer {id_token}":
                self._send(401, {"error": "UNAUTHORIZED"})
                return False
            return True

        def _body(self) -> dict:
            length = int(self.headers.get("Content-Length") or 0)
            return json.loads(self.rfile.read(length) or b"{}")

        def do_GET(self):  # noqa: N802
            store.requests.append(("GET", self.path))
            if not self._authorized():
                return
            if self.path == "/tickets":
                items = sorted(store.tickets.values(), key=lambda t: t["ticketId"], reverse=True)
                return self._send(200, {"items": items})
            match = re.fullmatch(r"/tickets/(TK-\d{6,})", self.path)
            ticket = store.tickets.get(match.group(1)) if match else None
            return self._send(200, ticket) if ticket else self._send(404, {"error": "NOT_FOUND"})

        def do_POST(self):  # noqa: N802
            store.requests.append(("POST", self.path))
            if not self._authorized():
                return
            body = self._body()
            if not body.get("title") or not body.get("description"):
                return self._send(400, {"error": "REQUIRED", "field": "title"})
            due = datetime.now(timezone.utc) + timedelta(hours=SLA_HOURS[body["priority"]])
            ticket = store.add(title=body["title"], description=body["description"], category=body["category"],
                               priority=body["priority"], createdBy=email, updatedBy=email,
                               source="agent", channel="onex",
                               dueAt=due.isoformat().replace("+00:00", "Z"))
            return self._send(201, ticket)

        def do_PATCH(self):  # noqa: N802
            store.requests.append(("PATCH", self.path))
            if not self._authorized():
                return
            match = re.fullmatch(r"/tickets/(TK-\d{6,})", self.path)
            ticket = store.tickets.get(match.group(1)) if match else None
            if not ticket:
                return self._send(404, {"error": "NOT_FOUND"})
            ticket.update({**self._body(), "updatedBy": email, "updatedChannel": "onex", "updatedAt": _now()})
            return self._send(200, ticket)

    return Handler


def _site_handler(api_url: str):
    config = ("export const CONFIG = Object.freeze({ region: 'ap-southeast-1', "
              f"apiUrl: '{api_url}', userPoolId: 'ap-southeast-1_Local', userPoolClientId: 'local' }});\n").encode()

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):  # noqa: N802
            if self.path.split("?")[0] == "/config.js":
                self.send_response(200)
                self.send_header("Content-Type", "text/javascript")
                self.send_header("Content-Length", str(len(config)))
                self.end_headers()
                self.wfile.write(config)
                return
            super().do_GET()

    return partial(Handler, directory=str(FRONTEND))


class FakeTicketApp:
    """Start with `with FakeTicketApp(email) as app:`; app.url, app.api_url, app.store, app.id_token."""

    def __init__(self, email: str = "hello@viet.vn"):
        self.email = email
        self.id_token = fake_id_token(email)
        self.store = TicketStore()
        self._servers: list[ThreadingHTTPServer] = []

    def __enter__(self):
        api = ThreadingHTTPServer(("127.0.0.1", 0), _api_handler(self.store, self.id_token, self.email))
        self.api_url = f"http://127.0.0.1:{api.server_address[1]}"
        site = ThreadingHTTPServer(("127.0.0.1", 0), _site_handler(self.api_url))
        self.url = f"http://127.0.0.1:{site.server_address[1]}"
        for server in (api, site):
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self._servers.append(server)
        return self

    def __exit__(self, *exc):
        for server in self._servers:
            server.shutdown()
            server.server_close()
