"""tau/gamma: статический UI, прокси к Агоре и рантайму агента."""

from __future__ import annotations

import json
import threading
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.request import urlopen

import pytest

from hellen_ui.gamma.public.app import build_app
from hellen_ui.gamma.public.server import serve

STATIC = Path(__file__).resolve().parents[2] / "hellen_ui" / "static"


class FakeAgora(BaseHTTPRequestHandler):
    seen: list[tuple[str, str | None]] = []

    def do_GET(self) -> None:  # noqa: N802
        FakeAgora.seen.append((self.path, self.headers.get("X-Agora-Api")))
        if self.path.startswith("/api/v1/entities/s-1"):
            self._json(
                200,
                {
                    "id": "s-1",
                    "kind": "session",
                    "address": "hellen://axis/entity/s-1",
                    "rev": 1,
                    "readonly": True,
                    "facets": {"text": [{"kind": "text", "value": "hello"}]},
                },
                etag='"r1"',
            )
            return
        if self.path.startswith("/api/v1/entities"):
            self._json(
                200,
                {
                    "api_version": "1",
                    "ids": ["s-1"],
                    "total": 1,
                    "limit": 50,
                    "offset": 0,
                    "entities": [{"id": "s-1", "kind": "session", "readonly": True}],
                },
            )
            return
        if self.path == "/api/v1/providers":
            self._json(200, {"available": [{"name": "ledger"}], "rejected": []})
            return
        self._json(404, {"error": {"code": "not_found", "message": "fake"}})

    def _json(self, status: int, body: dict[str, Any], etag: str | None = None) -> None:
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        if etag is not None:
            self.send_header("ETag", etag)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


class FakeAgent(BaseHTTPRequestHandler):
    seen: list[tuple[str, str | None]] = []
    auth: list[str | None] = []
    posts: list[dict[str, Any]] = []

    def do_GET(self) -> None:  # noqa: N802
        FakeAgent.seen.append((self.path, self.headers.get("X-Agent-Api")))
        FakeAgent.auth.append(self.headers.get("Authorization"))
        if self.path == "/api/v1/agent/sessions":
            self._json(
                200,
                {"sessions": [{"id": "s-1", "role": "hellen://axis/entity/r", "role_rev": 1}]},
            )
            return
        self._json(404, {"error": {"code": "not_found", "message": "fake"}})

    def do_POST(self) -> None:  # noqa: N802
        FakeAgent.auth.append(self.headers.get("Authorization"))
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        FakeAgent.posts.append({"path": self.path, "body": body})
        if self.path.endswith("/messages/stream"):
            payload = (
                b'data: {"type":"user","turn":{"id":"t-1","author":"user","text":"hello"}}\n\n'
                b'data: {"type":"delta","text":"echo: "}\n\n'
                b'data: {"type":"delta","text":"hello"}\n\n'
                b'data: {"type":"done","turn":{"id":"t-2","author":"agent","text":"echo: hello"},'
                b'"frame_id":"sha256:test"}\n\n'
            )
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("X-Agent-Api", "1")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if self.path == "/api/v1/agent/sessions":
            if body.get("role") == "role-approval" and not body.get("approval_id"):
                self._json(
                    409,
                    {
                        "error": {
                            "code": "approval_required",
                            "message": "approval required",
                            "approval_id": "approval_1",
                        }
                    },
                )
                return
            self._json(
                201,
                {
                    "session": {
                        "id": "s-2",
                        "role": f"hellen://axis/entity/{body.get('role')}",
                        "role_rev": 1,
                        "cwd": body.get("cwd"),
                        "project": body.get("project"),
                        "context_mode": "dynamic",
                        "created_at": "2026-12-08T00:00:00+00:00",
                    }
                },
            )
            return
        if self.path == "/api/v1/agent/approvals/approval_1/approve":
            self._json(200, {"approval": {"id": "approval_1", "status": "approved"}})
            return
        self._json(
            200,
            {
                "session_id": "s-1",
                "user": {"id": "t-1", "author": "user", "text": body.get("text")},
                "agent": {"id": "t-2", "author": "agent", "text": f"echo: {body.get('text')}"},
                "frame_id": "sha256:test",
            },
        )

    def _json(self, status: int, body: dict[str, Any]) -> None:
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


def start(server: ThreadingHTTPServer) -> threading.Thread:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return thread


@pytest.fixture()
def ui() -> Any:
    FakeAgora.seen = []
    FakeAgent.seen = []
    FakeAgent.auth = []
    FakeAgent.posts = []
    agora = ThreadingHTTPServer(("127.0.0.1", 0), FakeAgora)
    agent = ThreadingHTTPServer(("127.0.0.1", 0), FakeAgent)
    agora_thread = start(agora)
    agent_thread = start(agent)
    app = build_app(
        agora_url=f"http://127.0.0.1:{agora.server_address[1]}",
        agent_url=f"http://127.0.0.1:{agent.server_address[1]}",
        static_dir=STATIC,
        agent_token="secret",
    )
    server = serve(app, port=0)
    ui_thread = start(server)
    try:
        yield server, agora, agent
    finally:
        for item in (server, agora, agent):
            item.shutdown()
            item.server_close()
        for thread in (ui_thread, agora_thread, agent_thread):
            thread.join(timeout=5)


def get(port: int, path: str) -> tuple[int, dict[str, str], bytes]:
    try:
        with urlopen(f"http://127.0.0.1:{port}{path}", timeout=5) as response:  # noqa: S310
            return response.status, dict(response.headers), response.read()
    except HTTPError as error:
        return error.code, dict(error.headers), error.read()


def test_static_health_and_assets(ui: Any) -> None:
    server, _, _ = ui
    port = server.server_address[1]

    status, headers, body = get(port, "/")
    assert status == 200
    assert "text/html" in headers["Content-Type"]
    assert b"archive-panel" in body and b"agent-panel" in body

    status, headers, body = get(port, "/static/panels.js")
    assert status == 200
    assert "javascript" in headers["Content-Type"]
    assert b"class Panel" in body

    status, _, body = get(port, "/health")
    assert status == 200
    assert json.loads(body)["status"] == "ok"


def test_proxy_entities_and_header(ui: Any) -> None:
    server, _, _ = ui
    port = server.server_address[1]
    status, headers, body = get(port, "/api/v1/entities?kind=session&text=hello")
    assert status == 200
    assert headers["X-Agora-Api"] == "1"
    assert json.loads(body)["total"] == 1
    assert FakeAgora.seen[-1] == ("/api/v1/entities?kind=session&text=hello", "1")


def test_proxy_detail_forwards_etag(ui: Any) -> None:
    server, _, _ = ui
    port = server.server_address[1]
    status, headers, body = get(port, "/api/v1/entities/s-1")
    assert status == 200
    assert headers["ETag"] == '"r1"'
    assert json.loads(body)["id"] == "s-1"


def test_agent_proxy_get_and_post(ui: Any) -> None:
    server, _, _ = ui
    port = server.server_address[1]

    status, headers, body = get(port, "/runtime/api/v1/agent/sessions")
    assert status == 200
    assert headers["X-Agent-Api"] == "1"
    assert json.loads(body)["sessions"][0]["id"] == "s-1"
    assert FakeAgent.seen[-1] == ("/api/v1/agent/sessions", "1")
    assert FakeAgent.auth[-1] == "Bearer secret"

    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(
            "POST",
            "/runtime/api/v1/agent/sessions/s-1/messages",
            body=json.dumps({"text": "hello"}),
            headers={"Content-Type": "application/json", "X-Agent-Api": "1"},
        )
        response = connection.getresponse()
        payload = json.loads(response.read())
        assert response.status == 200
        assert payload["agent"]["text"] == "echo: hello"
    finally:
        connection.close()
    assert FakeAgent.posts[-1] == {
        "path": "/api/v1/agent/sessions/s-1/messages",
        "body": {"text": "hello"},
    }

    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(
            "POST",
            "/runtime/api/v1/agent/sessions",
            body=json.dumps({"role": "role-dev", "cwd": "/new"}),
            headers={"Content-Type": "application/json", "X-Agent-Api": "1"},
        )
        response = connection.getresponse()
        payload = json.loads(response.read())
        assert response.status == 201
        assert payload["session"]["id"] == "s-2"
    finally:
        connection.close()
    assert FakeAgent.posts[-1] == {
        "path": "/api/v1/agent/sessions",
        "body": {"role": "role-dev", "cwd": "/new"},
    }


def test_approval_proxy_flow(ui: Any) -> None:
    server, _, _ = ui
    port = server.server_address[1]

    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(
            "POST",
            "/runtime/api/v1/agent/sessions",
            body=json.dumps({"role": "role-approval", "cwd": "/work"}),
            headers={"Content-Type": "application/json", "X-Agent-Api": "1"},
        )
        response = connection.getresponse()
        blocked = json.loads(response.read())
        assert response.status == 409
        assert blocked["error"]["approval_id"] == "approval_1"
    finally:
        connection.close()

    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(
            "POST",
            "/runtime/api/v1/agent/approvals/approval_1/approve",
            body="{}",
            headers={"Content-Type": "application/json", "X-Agent-Api": "1"},
        )
        response = connection.getresponse()
        assert response.status == 200
        assert json.loads(response.read())["approval"]["status"] == "approved"
    finally:
        connection.close()

    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(
            "POST",
            "/runtime/api/v1/agent/sessions",
            body=json.dumps({"role": "role-approval", "cwd": "/work", "approval_id": "approval_1"}),
            headers={"Content-Type": "application/json", "X-Agent-Api": "1"},
        )
        response = connection.getresponse()
        assert response.status == 201
        assert json.loads(response.read())["session"]["id"] == "s-2"
    finally:
        connection.close()


def test_agent_stream_proxy(ui: Any) -> None:
    server, _, _ = ui
    port = server.server_address[1]
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(
            "POST",
            "/runtime/api/v1/agent/sessions/s-1/messages/stream",
            body=json.dumps({"text": "hello"}),
            headers={"Content-Type": "application/json", "X-Agent-Api": "1"},
        )
        response = connection.getresponse()
        assert response.status == 200
        content_type = response.getheader("Content-Type") or ""
        assert content_type.startswith("text/event-stream")
        body = response.read().decode()
    finally:
        connection.close()
    assert '"type":"user"' in body
    assert '"type":"delta"' in body
    assert '"type":"done"' in body


def test_readonly_and_unknown(ui: Any) -> None:
    server, _, _ = ui
    port = server.server_address[1]
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("POST", "/api/v1/entities", body=b"{}")
        response = connection.getresponse()
        assert response.status == 405
        assert json.loads(response.read())["error"]["code"] == "readonly"
    finally:
        connection.close()

    status, _, body = get(port, "/api/v1/missing")
    assert status == 404


def test_static_traversal_is_rejected(ui: Any) -> None:
    server, _, _ = ui
    port = server.server_address[1]
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("GET", "/static/../pyproject.toml")
        response = connection.getresponse()
        assert response.status == 404
        response.read()
    finally:
        connection.close()
