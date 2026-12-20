import io
import json
import sys
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest
from botocore.exceptions import ClientError, NoCredentialsError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import dev_server as ds  # noqa: E402

ARN = "arn:aws:bedrock-agentcore:ap-southeast-1:123456789012:runtime/onex_agent-AbCdEf1234"
SESSION = "onex-" + "a" * 36


def body(**overrides):
    base = {"region": "ap-southeast-1", "runtimeArn": ARN, "sessionId": SESSION, "payload": {"prompt": "Xin chào"}}
    base.update(overrides)
    return base


# ── validation ───────────────────────────────────────────────────────────────

def test_valid_runtime_request():
    request = ds.validate_invoke(body())
    assert request["target"] == ARN and request["local_port"] is None
    assert request["payload"] == {"prompt": "Xin chào"}


def test_valid_local_and_ping_request():
    request = ds.validate_invoke(body(runtimeArn="http://localhost:8080", payload={"action": "ping"}))
    assert request["local_port"] == 8080 and request["payload"] == {"action": "ping"}


@pytest.mark.parametrize("overrides,code", [
    ({"region": "Singapore"}, "INVALID_REGION"),
    ({"runtimeArn": "arn:aws:lambda:ap-southeast-1:123456789012:function:x"}, "INVALID_RUNTIME_ARN"),
    ({"runtimeArn": "http://169.254.169.254:80"}, "INVALID_RUNTIME_ARN"),
    ({"runtimeArn": "http://evil.example:8080"}, "INVALID_RUNTIME_ARN"),
    ({"region": "us-east-1"}, "REGION_MISMATCH"),
    ({"sessionId": "short"}, "INVALID_SESSION_ID"),
    ({"sessionId": "x" * 40 + "/../"}, "INVALID_SESSION_ID"),
    ({"payload": {"prompt": "  "}}, "INVALID_PROMPT"),
    ({"payload": {"prompt": "a" * 4001}}, "PROMPT_TOO_LONG"),
    ({"payload": {"prompt": "x", "extra": 1}}, "INVALID_PAYLOAD"),
    ({"payload": {"action": "delete"}}, "INVALID_PAYLOAD"),
    ({"payload": {"prompt": "x", "userName": "<b>"}}, "INVALID_USER_NAME"),
    ({"payload": {"prompt": "x", "userName": "a" * 65}}, "INVALID_USER_NAME"),
    ({"payload": {"prompt": "x", "userName": "  "}}, "INVALID_USER_NAME"),
    ({"payload": {"prompt": "x", "userName": 7}}, "INVALID_USER_NAME"),
    ({"payload": {"prompt": "x", "returnUrl": "https://evil.example.com/steal"}}, "INVALID_RETURN_URL"),
    ({"payload": {"prompt": "x", "returnUrl": "http://evil.example.com/connect/callback"}}, "INVALID_RETURN_URL"),
    ({"payload": {"action": "complete_connection", "sessionUri": "https://evil"}}, "INVALID_SESSION_URI"),
    ({"payload": {"action": "complete_connection", "sessionUri": "urn:ietf:params:oauth:request_uri:x", "x": 1}},
     "INVALID_PAYLOAD"),
])

def test_invalid_requests(overrides, code):
    with pytest.raises(ds.RequestError) as error:
        ds.validate_invoke(body(**overrides))
    assert error.value.code == code and error.value.status == 400


def test_user_name_is_forwarded_normalized():
    request = ds.validate_invoke(body(payload={"prompt": "Ticket của tôi?", "userName": "  Trần   Việt "}))
    assert request["payload"] == {"prompt": "Ticket của tôi?", "userName": "Trần Việt"}


# ── AgentCore call and error mapping ─────────────────────────────────────────

class FakeClient:
    def __init__(self, response=None, error=None):
        self.response, self.error, self.kwargs = response, error, None

    def invoke_agent_runtime(self, **kwargs):
        self.kwargs = kwargs
        if self.error:
            raise self.error
        return {"response": io.BytesIO(self.response)}


def test_invoke_runtime_passes_session_and_payload():
    client = FakeClient(b'{"result": "Ch\\u00e0o"}')
    result = ds.invoke_runtime(ds.validate_invoke(body()), client_factory=lambda region: client)
    assert result == {"result": "Chào"}
    assert client.kwargs["agentRuntimeArn"] == ARN
    assert client.kwargs["runtimeSessionId"] == SESSION
    assert json.loads(client.kwargs["payload"]) == {"prompt": "Xin chào"}


def test_non_json_agent_output_is_wrapped():
    client = FakeClient(b"plain text")
    assert ds.invoke_runtime(ds.validate_invoke(body()), lambda r: client) == {"result": "plain text"}


@pytest.mark.parametrize("code,status", [
    ("AccessDeniedException", 403), ("ResourceNotFoundException", 404),
    ("ThrottlingException", 429), ("SomethingNew", 502),
])
def test_client_errors_map_to_http_status(code, status):
    error = ClientError({"Error": {"Code": code, "Message": "m"}}, "InvokeAgentRuntime")
    with pytest.raises(ds.RequestError) as raised:
        ds.invoke_runtime(ds.validate_invoke(body()), lambda r: FakeClient(error=error))
    assert (raised.value.status, raised.value.code) == (status, code)


def test_missing_credentials():
    with pytest.raises(ds.RequestError) as raised:
        ds.invoke_runtime(ds.validate_invoke(body()), lambda r: FakeClient(error=NoCredentialsError()))
    assert raised.value.code == "NO_AWS_CREDENTIALS"


# ── HTTP server behaviour ────────────────────────────────────────────────────

@pytest.fixture
def server(monkeypatch):
    monkeypatch.setattr(ds, "invoke_runtime", lambda request, tokens=None: {
        "result": "ok", "echo": request["payload"], "tokens": tokens})
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), ds.Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield httpd.server_address[1]
    httpd.shutdown()
    httpd.server_close()


def post(port, data, headers=None):
    request = urllib.request.Request(f"http://127.0.0.1:{port}/api/invoke", data=data, method="POST",
                                     headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(request) as response:
            return response.status, json.loads(response.read())
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read())


def test_http_invoke_ok(server):
    status, data = post(server, json.dumps(body()).encode())
    assert status == 200 and data["result"] == "ok"


def test_http_rejects_foreign_origin_and_host(server):
    assert post(server, json.dumps(body()).encode(), {"Origin": "https://evil.example"})[0] == 403
    assert post(server, json.dumps(body()).encode(), {"Host": "evil.example"})[0] == 403


def test_http_rejects_wrong_content_type_and_bad_json(server):
    assert post(server, b"{}", {"Content-Type": "text/plain"})[0] == 415
    status, data = post(server, b"{nope")
    assert status == 400 and data["error"] == "INVALID_JSON"


def test_http_rejects_large_body(server):
    assert post(server, b" " * (ds.MAX_BODY_BYTES + 1))[0] == 413


def test_static_files_served_with_security_headers(server):
    with urllib.request.urlopen(f"http://127.0.0.1:{server}/") as response:
        assert response.status == 200
        assert "default-src 'self'" in response.headers["Content-Security-Policy"]
        assert b"OneX Agent" in response.read()


# ── module 06: sign-in ───────────────────────────────────────────────────────

JWT = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln"
URI = "urn:ietf:params:oauth:request_uri:AbC-123_x.y~z"


def test_module_06_payloads_are_accepted():
    request = ds.validate_invoke(body(payload={"prompt": "x", "returnUrl": "https://onex.viet.vn/connect/callback"}))
    assert request["payload"] == {"prompt": "x", "returnUrl": "https://onex.viet.vn/connect/callback"}
    local = ds.validate_invoke(body(payload={"prompt": "x", "returnUrl": "http://localhost:8000/connect/callback"}))
    assert local["payload"]["returnUrl"] == "http://localhost:8000/connect/callback"
    connect = ds.validate_invoke(body(payload={"action": "complete_connection", "sessionUri": URI}))
    assert connect["payload"] == {"action": "complete_connection", "sessionUri": URI}


def test_auth_headers_are_validated():
    assert ds.auth_headers({}) == {}
    assert ds.auth_headers({"Authorization": f"Bearer {JWT}", ds.ID_TOKEN_HEADER: JWT}) == {
        "Authorization": f"Bearer {JWT}", ds.ID_TOKEN_HEADER: JWT}
    for bad in ({"Authorization": "Basic abc"}, {"Authorization": "Bearer not-a-jwt"},
                {ds.ID_TOKEN_HEADER: "x" * 20}, {"Authorization": "Bearer " + "a." * 9000 + "b"}):
        with pytest.raises(ds.RequestError):
            ds.auth_headers(bad)


def test_tokens_go_to_a_local_agent_only(server):
    headers = {"Authorization": f"Bearer {JWT}", ds.ID_TOKEN_HEADER: JWT}
    status, data = post(server, json.dumps(body(runtimeArn="http://localhost:8080")).encode(), headers)
    assert status == 200 and data["tokens"] == headers
    status, data = post(server, json.dumps(body()).encode(), headers)  # Runtime ARN: SigV4 path, no tokens
    assert status == 200 and data["tokens"] is None


def test_local_agent_receives_the_token_headers(monkeypatch):
    seen = {}

    class FakeResponse(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_urlopen(request, timeout):
        seen.update({k.lower(): v for k, v in request.header_items()})
        return FakeResponse(b'{"result": "ok"}')

    monkeypatch.setattr(ds.urllib.request, "urlopen", fake_urlopen)
    request = ds.validate_invoke(body(runtimeArn="http://localhost:8080"))
    ds.invoke_runtime(request, tokens={"Authorization": f"Bearer {JWT}", ds.ID_TOKEN_HEADER: JWT})
    assert seen["authorization"] == f"Bearer {JWT}"
    assert seen[ds.ID_TOKEN_HEADER.lower()] == JWT


def test_connect_callback_serves_the_app_and_csp_allows_cognito_and_runtime(server):
    with urllib.request.urlopen(f"http://127.0.0.1:{server}/connect/callback?session_id={URI}") as response:
        assert response.status == 200 and b"OneX Agent" in response.read()
        csp = response.headers["Content-Security-Policy"]
    assert "connect-src 'self' https://*.amazoncognito.com https://*.amazonaws.com" in csp
    assert "frame-ancestors 'none'" in csp
