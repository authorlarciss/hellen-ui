"""Локальный сервер UI: статика и same-origin proxy.

`/api/v1/entities*` идёт в archive API, остальные `/api/v1/*` — в unified
runtime API. SSE (`/api/v1/events`, `/messages/stream`) проксируется без
буферизации. `/api/v1/sessions/{id}/line` POST и `/range-summaries` пока
имеют legacy fallback на старый agent API, если он передан в конфиге.
"""

from __future__ import annotations

import json
import logging
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, ClassVar
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen

from hellen_ui.gamma.public.app import UIApp

logger = logging.getLogger(__name__)

#: Заголовок версии archive API.
API_HEADER = "X-Agora-Api"
#: Заголовок версии unified runtime API.
RUNTIME_HEADER = "X-Hellen-Api"
#: Совместимый экспорт: раньше это был заголовок agent API.
AGENT_HEADER = RUNTIME_HEADER
API_VERSION = "1"

#: Таймаут обычного прокси-запроса.
PROXY_TIMEOUT = 10.0
#: Таймаут SSE-соединения (сервер сам шлёт heartbeat).
STREAM_TIMEOUT = 3600.0

#: Максимальный размер тела сообщения.
MAX_BODY = 1 << 20

#: Какие заголовки пробрасывать.
FORWARD_HEADERS = frozenset(
    {
        "accept",
        "cache-control",
        "content-type",
        "last-event-id",
        "x-agora-api",
        "x-hellen-api",
        "x-agent-api",
    }
)


def _content_type(path: Path) -> str:
    guessed, _ = mimetypes.guess_type(path.name)
    if guessed is not None:
        return guessed
    return {
        ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
    }.get(path.suffix, "application/octet-stream")


def make_handler(app: UIApp) -> type[BaseHTTPRequestHandler]:
    """Создать обработчик, привязанный к конфигурации."""

    class Handler(BaseHTTPRequestHandler):
        ui: ClassVar[UIApp] = app

        def do_GET(self) -> None:  # noqa: N802 - имя диктует http.server
            parsed = urlsplit(self.path)
            if parsed.path == "/health":
                self._json(200, {"status": "ok", "ui": "1"})
                return
            if parsed.path == "/":
                self._file(self.ui.static_dir / "index.html")
                return
            if parsed.path.startswith("/static/"):
                self._static(parsed.path)
                return
            if parsed.path == "/favicon.ico":
                self.send_response(204)
                self.end_headers()
                return
            if parsed.path == "/api/v1/events":
                self._dispatch_api("GET", parsed, body=None, stream=True)
                return
            if parsed.path == "/api/v1" or parsed.path.startswith("/api/v1/"):
                self._dispatch_api("GET", parsed, body=None, stream=False)
                return
            self._json(404, {"error": {"code": "not_found", "message": "unknown path"}})

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlsplit(self.path)
            if not parsed.path.startswith("/api/v1/"):
                self._readonly()
                return
            body = self._body()
            if body is None:
                self._json(400, {"error": {"code": "bad_request", "message": "json body required"}})
                return
            self._dispatch_api(
                "POST",
                parsed,
                body=body,
                stream=parsed.path.endswith("/messages/stream"),
            )

        def do_PUT(self) -> None:  # noqa: N802
            self._readonly()

        def do_PATCH(self) -> None:  # noqa: N802
            self._readonly()

        def do_DELETE(self) -> None:  # noqa: N802
            self._readonly()

        def _readonly(self) -> None:
            self._json(
                405,
                {
                    "error": {
                        "code": "readonly",
                        "message": "archive/UI is read-only; write via runtime API",
                    }
                },
            )

        def _dispatch_api(
            self,
            method: str,
            parsed: Any,
            *,
            body: bytes | None,
            stream: bool,
        ) -> None:
            path = parsed.path
            if path == "/api/v1" or path.startswith("/api/v1/entities"):
                self._proxy(
                    parsed,
                    base=self.ui.agora_url,
                    api_header=API_HEADER,
                    backend="archive",
                    method=method,
                    body=body,
                )
                return
            legacy_path = self._legacy_agent_path(method, path)
            if legacy_path is not None:
                self._proxy(
                    parsed,
                    base=self.ui.legacy_agent_url or "",
                    api_header="X-Agent-Api",
                    backend="agent",
                    method=method,
                    body=body,
                    stream=stream,
                    target_path=legacy_path,
                )
                return
            self._proxy(
                parsed,
                base=self.ui.runtime_url,
                api_header=RUNTIME_HEADER,
                backend="runtime",
                method=method,
                body=body,
                stream=stream,
            )

        def _legacy_agent_path(self, method: str, path: str) -> str | None:
            """Временный fallback для операций, которых ещё нет в runtime API."""
            if self.ui.legacy_agent_url is None:
                return None
            if not path.startswith("/api/v1/sessions/"):
                return None
            if path.endswith("/range-summaries") or (method == "POST" and path.endswith("/line")):
                return path.replace("/api/v1/", "/api/v1/agent/", 1)
            return None

        def _body(self) -> bytes | None:
            length = self.headers.get("Content-Length")
            if length is None:
                return None
            try:
                size = int(length)
            except ValueError:
                return None
            if size < 0 or size > MAX_BODY:
                return None
            return self.rfile.read(size)

        def _static(self, path: str) -> None:
            relative = unquote(path[len("/static/") :])
            candidate = (self.ui.static_dir / relative).resolve()
            static_root = self.ui.static_dir.resolve()
            if candidate != static_root and static_root not in candidate.parents:
                self._json(404, {"error": {"code": "not_found", "message": "bad path"}})
                return
            self._file(candidate)

        def _file(self, path: Path) -> None:
            if not path.is_file():
                self._json(404, {"error": {"code": "not_found", "message": "missing file"}})
                return
            payload = path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", _content_type(path))
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def _proxy(
            self,
            parsed: Any,
            *,
            base: str,
            api_header: str,
            backend: str,
            method: str = "GET",
            body: bytes | None = None,
            stream: bool = False,
            target_path: str | None = None,
        ) -> None:
            path = target_path if target_path is not None else parsed.path
            if not base:
                self._json(
                    502,
                    {"error": {"code": f"{backend}_unavailable", "message": "no backend URL"}},
                )
                return
            target = base + path
            if parsed.query:
                target += "?" + parsed.query
            headers: dict[str, str] = {
                key: value for key, value in self.headers.items() if key.lower() in FORWARD_HEADERS
            }
            headers[api_header] = API_VERSION
            if backend in {"runtime", "agent"} and self.ui.agent_token is not None:
                headers["Authorization"] = f"Bearer {self.ui.agent_token}"
            request = Request(target, data=body, headers=headers, method=method)
            try:
                with urlopen(
                    request, timeout=STREAM_TIMEOUT if stream else PROXY_TIMEOUT
                ) as response:
                    if stream:
                        self._send_stream(response.status, response.headers, api_header=api_header)
                        try:
                            while True:
                                chunk = response.read(1024)
                                if not chunk:
                                    break
                                self.wfile.write(chunk)
                                self.wfile.flush()
                        except (BrokenPipeError, ConnectionResetError):
                            pass
                        return
                    self._send(
                        response.status,
                        response.read(),
                        response.headers,
                        api_header=api_header,
                    )
            except HTTPError as error:
                self._send(error.code, error.read(), error.headers, api_header=api_header)
            except URLError as error:
                self._json(
                    502,
                    {
                        "error": {
                            "code": f"{backend}_unavailable",
                            "message": str(error.reason),
                        }
                    },
                )
            except TimeoutError:
                self._json(
                    504,
                    {
                        "error": {
                            "code": f"{backend}_timeout",
                            "message": f"{backend} did not answer",
                        }
                    },
                )
            except (BrokenPipeError, ConnectionResetError):
                pass

        def _send_stream(self, status: int, headers: Any, *, api_header: str) -> None:
            self.send_response(status)
            content_type = headers.get("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header(api_header, headers.get(api_header, API_VERSION))
            self.send_header("Connection", "close")
            self.end_headers()

        def _send(
            self,
            status: int,
            body: bytes,
            headers: Any,
            *,
            api_header: str,
        ) -> None:
            self.send_response(status)
            content_type = headers.get("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-cache")
            etag = headers.get("ETag")
            if etag is not None:
                self.send_header("ETag", etag)
            self.send_header(api_header, headers.get(api_header, API_VERSION))
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _json(self, status: int, body: dict[str, Any]) -> None:
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            logger.info("%s - %s", self.address_string(), format % args)

    return Handler


def serve(app: UIApp, host: str = "127.0.0.1", port: int = 8766) -> ThreadingHTTPServer:
    """Создать HTTP-сервер UI; вызывающий решает, запускать ли `serve_forever`."""
    server = ThreadingHTTPServer((host, port), make_handler(app))
    server.daemon_threads = True
    return server


__all__ = [
    "AGENT_HEADER",
    "API_HEADER",
    "API_VERSION",
    "MAX_BODY",
    "PROXY_TIMEOUT",
    "RUNTIME_HEADER",
    "STREAM_TIMEOUT",
    "make_handler",
    "serve",
]
