"""
OneX UI - local development server (modules 02-06).

Serves the static OneX UI from ./public and forwards chat requests to
AgentCore Runtime with *your* local AWS credentials (SigV4 via boto3). The
browser never sees AWS credentials, and nothing is exposed to the network:
the server binds to 127.0.0.1 only.

    POST /api/invoke
    {"region": "ap-southeast-1",
     "runtimeArn": "arn:aws:bedrock-agentcore:ap-southeast-1:123456789012:runtime/onex_agent-AbCdEf1234",
     "sessionId": "<33-256 chars>",
     "payload": {"prompt": "...", "userName"?: "...", "returnUrl"?: "..."} | {"action": "ping"}
                | {"action": "complete_connection", "sessionUri": "urn:ietf:params:oauth:request_uri:..."}}

userName (module 05) is the "Tên hiển thị" from the config page. The agent
uses it to pick the user's memory; it is not verified until module 06.

Module 06 (sign-in): the browser calls a deployed AgentCore Runtime directly
with the user's Cognito tokens, so this server is not involved. For a local
agent it forwards the two token headers (Authorization and
X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token) to http://localhost:<port>
only; they are never sent anywhere else and never logged. It also serves
index.html for /connect/callback (the "Kết nối Ticket App" return URL).

For a local agent (module 02 `python agent.py` or `docker run -p 8080:8080`),
use "http://localhost:8080" as runtimeArn: the request is forwarded to
http://localhost:8080/invocations with the same payload contract.

The hosted OneX UI (module 06) runs on Amplify Hosting with Cognito sign-in.

Usage:
    pip install -r requirements.txt
    python dev_server.py [--port 8000]
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import unicodedata
import urllib.error
import urllib.request
from functools import lru_cache
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError, NoCredentialsError

PUBLIC_DIR = Path(__file__).resolve().parent / "public"
MAX_BODY_BYTES = 16 * 1024
MAX_PROMPT_CHARS = 4000
MAX_USER_NAME = 64
REGION_RE = re.compile(r"^[a-z]{2}(-[a-z]+)+-\d$")
ARN_RE = re.compile(
    r"^arn:aws:bedrock-agentcore:(?P<region>[a-z]{2}(?:-[a-z]+)+-\d):\d{12}:runtime/[A-Za-z][A-Za-z0-9_]{0,47}-[A-Za-z0-9]{6,20}$"
)
LOCAL_RE = re.compile(r"^http://(localhost|127\.0\.0\.1):(?P<port>\d{2,5})/?$")
SESSION_RE = re.compile(r"^[A-Za-z0-9_-]{33,256}$")
JWT_RE = re.compile(r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$")
MAX_TOKEN_CHARS = 16 * 1024
SESSION_URI_RE = re.compile(r"^urn:ietf:params:oauth:request_uri:[a-zA-Z0-9-._~]{1,990}$")
RETURN_URL_RE = re.compile(r"^(https://[A-Za-z0-9.-]+|http://(localhost|127\.0\.0\.1):\d{2,5})/connect/callback$")
ID_TOKEN_HEADER = "X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token"
CALLBACK_PATH = "/connect/callback"
# The browser calls Cognito (sign-in) and, when signed in, AgentCore Runtime directly.
CSP = ("default-src 'self'; img-src 'self' data:; "
       "connect-src 'self' https://*.amazoncognito.com https://*.amazonaws.com; "
       "frame-ancestors 'none'; base-uri 'none'; form-action 'self'")

logger = logging.getLogger("onex-ui")


class RequestError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def _user_name(value) -> str:
    """Display name (module 05): 1-64 letters, spaces, . ' - (same rule as the agent)."""
    name = " ".join(value.split()) if isinstance(value, str) else None
    if not name or len(name) > MAX_USER_NAME or not all(
            ch.isalpha() or unicodedata.category(ch).startswith("M") or ch in " .'-" for ch in name):
        raise RequestError(400, "INVALID_USER_NAME", "userName must be 1-64 letters, spaces, . ' or -")
    return name


def validate_invoke(body: object) -> dict:
    """Validate the browser request. Returns a normalized dict or raises RequestError."""
    if not isinstance(body, dict):
        raise RequestError(400, "INVALID_JSON", "Body must be a JSON object")

    region = body.get("region")
    if not isinstance(region, str) or not REGION_RE.match(region):
        raise RequestError(400, "INVALID_REGION", "region must look like ap-southeast-1")

    target = body.get("runtimeArn")
    if not isinstance(target, str):
        raise RequestError(400, "INVALID_RUNTIME_ARN", "runtimeArn is required")
    target = target.strip()
    local = LOCAL_RE.match(target)
    arn = ARN_RE.match(target)
    if not local and not arn:
        raise RequestError(400, "INVALID_RUNTIME_ARN",
                           "runtimeArn must be an AgentCore Runtime ARN or http://localhost:<port>")
    if arn and arn.group("region") != region:
        raise RequestError(400, "REGION_MISMATCH", "The Runtime ARN is in a different Region")

    session_id = body.get("sessionId")
    if not isinstance(session_id, str) or not SESSION_RE.match(session_id):
        raise RequestError(400, "INVALID_SESSION_ID", "sessionId must be 33-256 characters [A-Za-z0-9_-]")

    payload = body.get("payload")
    if payload == {"action": "ping"}:
        clean_payload = {"action": "ping"}
    elif isinstance(payload, dict) and set(payload) == {"action", "sessionUri"} \
            and payload["action"] == "complete_connection":
        if not isinstance(payload["sessionUri"], str) or not SESSION_URI_RE.match(payload["sessionUri"]):
            raise RequestError(400, "INVALID_SESSION_URI", "sessionUri must be an AgentCore Identity session URI")
        clean_payload = {"action": "complete_connection", "sessionUri": payload["sessionUri"]}
    elif isinstance(payload, dict) and "prompt" in payload and set(payload) <= {"prompt", "userName", "returnUrl"}:
        prompt = payload["prompt"]
        if not isinstance(prompt, str) or not prompt.strip():
            raise RequestError(400, "INVALID_PROMPT", "prompt must be a non-empty string")
        if len(prompt) > MAX_PROMPT_CHARS:
            raise RequestError(400, "PROMPT_TOO_LONG", f"prompt must be at most {MAX_PROMPT_CHARS} characters")
        clean_payload = {"prompt": prompt}
        if "userName" in payload:
            clean_payload["userName"] = _user_name(payload["userName"])
        if "returnUrl" in payload:
            if not isinstance(payload["returnUrl"], str) or not RETURN_URL_RE.match(payload["returnUrl"]):
                raise RequestError(400, "INVALID_RETURN_URL", "returnUrl must end with /connect/callback")
            clean_payload["returnUrl"] = payload["returnUrl"]
    else:
        raise RequestError(400, "INVALID_PAYLOAD",
                           'payload must be {"prompt": "...", "userName"?: "...", "returnUrl"?: "..."}, '
                           '{"action": "ping"} or {"action": "complete_connection", "sessionUri": "..."}')

    return {
        "region": region,
        "target": target,
        "local_port": int(local.group("port")) if local else None,
        "session_id": session_id,
        "payload": clean_payload,
    }


def auth_headers(headers) -> dict:
    """The user's token headers (module 06), for a local agent. {} when absent.

    Raises RequestError for malformed values instead of forwarding them.
    """
    forwarded = {}
    authorization = (headers.get("Authorization") or "").strip()
    if authorization:
        scheme, _, token = authorization.partition(" ")
        if scheme != "Bearer" or len(token) > MAX_TOKEN_CHARS or not JWT_RE.match(token):
            raise RequestError(400, "INVALID_AUTHORIZATION", "Authorization must be 'Bearer <JWT>'")
        forwarded["Authorization"] = f"Bearer {token}"
    id_token = (headers.get(ID_TOKEN_HEADER) or "").strip()
    if id_token:
        if len(id_token) > MAX_TOKEN_CHARS or not JWT_RE.match(id_token):
            raise RequestError(400, "INVALID_ID_TOKEN", f"{ID_TOKEN_HEADER} must be a JWT")
        forwarded[ID_TOKEN_HEADER] = id_token
    return forwarded


@lru_cache(maxsize=8)
def agentcore_client(region: str):
    return boto3.client(
        "bedrock-agentcore",
        region_name=region,
        config=Config(read_timeout=180, connect_timeout=10, retries={"max_attempts": 2, "mode": "standard"}),
    )


_CLIENT_ERROR_STATUS = {
    "AccessDeniedException": 403,
    "UnauthorizedException": 401,
    "ResourceNotFoundException": 404,
    "ValidationException": 400,
    "ThrottlingException": 429,
    "ServiceQuotaExceededException": 429,
    "RuntimeClientError": 502,
}


def _decode_agent_response(raw: bytes) -> dict:
    text = raw.decode("utf-8", errors="replace").strip()
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return {"result": text}
    return data if isinstance(data, dict) else {"result": data}


def invoke_runtime(request: dict, client_factory=agentcore_client, tokens: dict | None = None) -> dict:
    """Call AgentCore Runtime (or a local agent). Returns the agent's JSON or raises RequestError.

    tokens (module 06 token headers) go to a local agent only. A deployed
    Runtime with sign-in is called by the browser directly; this SigV4 path
    is for Runtimes with IAM inbound auth (modules 02-05).
    """
    data = json.dumps(request["payload"]).encode("utf-8")

    if request["local_port"] is not None:
        http_request = urllib.request.Request(
            f"http://127.0.0.1:{request['local_port']}/invocations",
            data=data,
            headers={"Content-Type": "application/json",
                     "X-Amzn-Bedrock-AgentCore-Runtime-Session-Id": request["session_id"],
                     **(tokens or {})},
            method="POST",
        )
        try:
            with urllib.request.urlopen(http_request, timeout=180) as response:  # noqa: S310 - loopback only
                return _decode_agent_response(response.read())
        except urllib.error.HTTPError as error:
            raise RequestError(502, "LOCAL_AGENT_ERROR", f"Local agent returned HTTP {error.code}") from error
        except (urllib.error.URLError, OSError) as error:
            raise RequestError(502, "LOCAL_AGENT_UNREACHABLE", f"Cannot reach {request['target']}") from error

    try:
        response = client_factory(request["region"]).invoke_agent_runtime(
            agentRuntimeArn=request["target"],
            runtimeSessionId=request["session_id"],
            qualifier="DEFAULT",
            contentType="application/json",
            accept="application/json",
            payload=data,
        )
        return _decode_agent_response(response["response"].read())
    except NoCredentialsError as error:
        raise RequestError(500, "NO_AWS_CREDENTIALS",
                           "No AWS credentials found. Set AWS_PROFILE and restart dev_server.py") from error
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code", "ClientError")
        message = error.response.get("Error", {}).get("Message", str(error))
        raise RequestError(_CLIENT_ERROR_STATUS.get(code, 502), code, message) from error
    except BotoCoreError as error:
        raise RequestError(502, "AGENTCORE_UNREACHABLE", str(error)) from error


class Handler(SimpleHTTPRequestHandler):
    server_version = "OneXDevServer"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _allowed_hosts(self) -> set[str]:
        port = self.server.server_address[1]
        return {f"localhost:{port}", f"127.0.0.1:{port}"}

    def _send_json(self, status: int, body: dict) -> None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):  # noqa: N802 - http.server naming
        # /connect/callback?session_id=... is a page of the single-page app.
        if self.path.split("?", 1)[0] == CALLBACK_PATH:
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):  # noqa: N802 - http.server naming
        if self.path != "/api/invoke":
            self._send_json(404, {"error": "NOT_FOUND"})
            return
        try:
            # Blocks DNS rebinding and cross-site form posts to the local server.
            if self.headers.get("Host") not in self._allowed_hosts():
                raise RequestError(403, "FORBIDDEN_HOST", "Use http://localhost or http://127.0.0.1")
            origin = self.headers.get("Origin")
            if origin and origin.removeprefix("http://") not in self._allowed_hosts():
                raise RequestError(403, "FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed")
            if not (self.headers.get("Content-Type") or "").startswith("application/json"):
                raise RequestError(415, "UNSUPPORTED_MEDIA_TYPE", "Use Content-Type: application/json")
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY_BYTES:
                raise RequestError(413, "BODY_TOO_LARGE", f"Body must be 1-{MAX_BODY_BYTES} bytes")
            try:
                body = json.loads(self.rfile.read(length))
            except (json.JSONDecodeError, UnicodeDecodeError) as error:
                raise RequestError(400, "INVALID_JSON", "Body is not valid JSON") from error

            request = validate_invoke(body)
            tokens = auth_headers(self.headers)
            logger.info("invoke target=%s session=%s… kind=%s signed_in=%s", request["target"],
                        request["session_id"][:8], next(iter(request["payload"])), bool(tokens))
            self._send_json(200, invoke_runtime(request, tokens=tokens if request["local_port"] else None))
        except RequestError as error:
            logger.warning("invoke failed: %s %s", error.code, error.message)
            self._send_json(error.status, {"error": error.code, "message": error.message})

    def log_message(self, fmt, *args):  # route access logs through logging
        logger.debug("%s - %s", self.address_string(), fmt % args)


def main() -> None:
    parser = argparse.ArgumentParser(description="OneX UI local dev server")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(levelname)-7s  %(message)s")
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    logger.info("OneX UI on http://localhost:%d (AWS credentials from your environment)", args.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
