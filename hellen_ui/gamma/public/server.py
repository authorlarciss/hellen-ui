"""Локальный сервер UI: статика + same-origin прокси `/api/v1` к Агоре.

Прокси убирает CORS: браузер говорит с UI на одном origin, UI — с Агорой.
Сервер только читает: не-GET запросы отвергаются, запись остаётся в Агоре.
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

#: Заголовок версии API, который UI объявляет Агоре.
API_HEADER = "X-Agora-Api"
API_VERSION = "1"

#: Таймаут запроса к Агоре, секунды.
AGORA_TIMEOUT = 10.0

#: Какие заголовки пробрасывать Агоре.
FORWARD_HEADERS = frozenset({"accept", "x-agora-api"})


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
            if parsed.path.startswith("/api/v1"):
                self._proxy(parsed)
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
            self._json(404, {"error": {"code": "not_found", "message": "unknown path"}})

        def do_POST(self) -> None:  # noqa: N802
            self._readonly()

        def do_PUT(self) -> None:  # noqa: N802
            self._readonly()

        def do_PATCH(self) -> None:  # noqa: N802
            self._readonly()

        def do_DELETE(self) -> None:  # noqa: N802
            self._readonly()

        def _readonly(self) -> None:
            self._json(
                405,
                {"error": {"code": "readonly", "message": "ui is read-only; write via runtime"}},
            )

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

        def _proxy(self, parsed: Any) -> None:
            target = self.ui.agora_url + parsed.path
            if parsed.query:
                target += "?" + parsed.query
            headers: dict[str, str] = {
                key: value for key, value in self.headers.items() if key.lower() in FORWARD_HEADERS
            }
            headers.setdefault(API_HEADER, API_VERSION)
            request = Request(target, headers=headers, method="GET")
            try:
                with urlopen(request, timeout=AGORA_TIMEOUT) as response:  # noqa: S310
                    body = response.read()
                    self._send(response.status, body, response.headers)
            except HTTPError as error:
                body = error.read()
                self._send(error.code, body, error.headers)
            except URLError as error:
                self._json(
                    502,
                    {
                        "error": {
                            "code": "agora_unavailable",
                            "message": str(error.reason),
                        }
                    },
                )
            except TimeoutError:
                self._json(
                    504,
                    {"error": {"code": "agora_timeout", "message": "agora did not answer"}},
                )

        def _send(self, status: int, body: bytes, headers: Any) -> None:
            self.send_response(status)
            content_type = headers.get("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Type", content_type)
            etag = headers.get("ETag")
            if etag is not None:
                self.send_header("ETag", etag)
            self.send_header(API_HEADER, headers.get(API_HEADER, API_VERSION))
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


__all__ = ["AGORA_TIMEOUT", "API_HEADER", "API_VERSION", "make_handler", "serve"]
