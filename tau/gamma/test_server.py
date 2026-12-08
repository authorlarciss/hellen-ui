"""tau/gamma: статический UI и прокси к Агоре."""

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
            payload = {
                "id": "s-1",
                "kind": "session",
                "address": "hellen://axis/entity/s-1",
                "rev": 1,
                "readonly": True,
                "facets": {"text": [{"kind": "text", "value": "hello"}]},
            }
            self._json(200, payload, etag='"r1"')
            return
        if self.path.startswith("/api/v1/entities"):
            payload = {
                "api_version": "1",
                "ids": ["s-1"],
                "total": 1,
                "limit": 50,
                "offset": 0,
                "entities": [{"id": "s-1", "kind": "session", "readonly": True}],
            }
            self._json(200, payload)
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


def start(server: ThreadingHTTPServer) -> threading.Thread:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return thread


@pytest.fixture()
def ui() -> Any:
    FakeAgora.seen = []
    agora = ThreadingHTTPServer(("127.0.0.1", 0), FakeAgora)
    agora_thread = start(agora)
    app = build_app(
        agora_url=f"http://127.0.0.1:{agora.server_address[1]}",
        static_dir=STATIC,
    )
    server = serve(app, port=0)
    ui_thread = start(server)
    try:
        yield server, agora
    finally:
        for item in (server, agora):
            item.shutdown()
            item.server_close()
        ui_thread.join(timeout=5)
        agora_thread.join(timeout=5)


def get(port: int, path: str) -> tuple[int, dict[str, str], bytes]:
    try:
        with urlopen(f"http://127.0.0.1:{port}{path}", timeout=5) as response:  # noqa: S310
            return response.status, dict(response.headers), response.read()
    except HTTPError as error:
        return error.code, dict(error.headers), error.read()


def test_static_health_and_assets(ui: Any) -> None:
    server, _ = ui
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
    server, _ = ui
    port = server.server_address[1]
    status, headers, body = get(port, "/api/v1/entities?kind=session&text=hello")
    assert status == 200
    assert headers["X-Agora-Api"] == "1"
    assert json.loads(body)["total"] == 1
    assert FakeAgora.seen[-1] == ("/api/v1/entities?kind=session&text=hello", "1")


def test_proxy_detail_forwards_etag(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]
    status, headers, body = get(port, "/api/v1/entities/s-1")
    assert status == 200
    assert headers["ETag"] == '"r1"'
    assert json.loads(body)["id"] == "s-1"


def test_readonly_and_unknown(ui: Any) -> None:
    server, _ = ui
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
    server, _ = ui
    port = server.server_address[1]
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("GET", "/static/../pyproject.toml")
        response = connection.getresponse()
        assert response.status == 404
        response.read()
    finally:
        connection.close()
