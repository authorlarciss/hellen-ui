"""Minimal stdlib WebDriver client for opt-in Firefox E2E tests (geckodriver)."""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import time
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

DEFAULT_FIREFOX = "/usr/bin/firefox"


def find_geckodriver() -> str | None:
    """Return configured geckodriver path or PATH lookup result."""
    configured = os.environ.get("HELLEN_GECKODRIVER", "").strip()
    if configured:
        path = Path(configured)
        return str(path) if path.exists() and os.access(path, os.X_OK) else None
    return shutil.which("geckodriver")


def find_firefox() -> str | None:
    """Return configured Firefox binary or /usr/bin/firefox if available."""
    configured = os.environ.get("HELLEN_FIREFOX", DEFAULT_FIREFOX).strip()
    if configured:
        path = Path(configured)
        if path.exists() and os.access(path, os.X_OK):
            return configured
    return shutil.which("firefox")


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class WebDriverError(RuntimeError):
    """WebDriver HTTP error carrying status and response body."""

    def __init__(self, message: str, *, status: int | None = None, body: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.body = body


class GeckoDriver:
    """Start geckodriver + headless Firefox and speak W3C WebDriver over urllib."""

    def __init__(self, driver_path: str, firefox_path: str) -> None:
        self.driver_path = driver_path
        self.firefox_path = firefox_path
        self.port = free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.process: subprocess.Popen[bytes] | None = None
        self.session_id: str | None = None

    def __enter__(self) -> GeckoDriver:
        env = os.environ.copy()
        env["MOZ_HEADLESS"] = "1"
        self.process = subprocess.Popen(
            [
                self.driver_path,
                "--port",
                str(self.port),
                "--binary",
                self.firefox_path,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            env=env,
        )
        self._wait_ready()
        self._new_session()
        return self

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        try:
            if self.session_id:
                self._request("DELETE", f"/session/{quote(self.session_id)}")
        except Exception:
            pass
        finally:
            self.session_id = None
            if self.process is not None:
                self.process.terminate()
                try:
                    self.process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait(timeout=5)
                self.process = None

    def _wait_ready(self, timeout: float = 10.0) -> None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.process is not None and self.process.poll() is not None:
                stderr = b""
                if self.process.stderr is not None:
                    stderr = self.process.stderr.read()
                raise RuntimeError(
                    f"geckodriver exited early ({self.process.returncode}): "
                    f"{stderr.decode('utf-8', 'replace')[:500]}"
                )
            try:
                self._request("GET", "/status", timeout=1.0)
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("geckodriver did not become ready")

    def _new_session(self) -> None:
        payload = {
            "capabilities": {
                "alwaysMatch": {
                    "browserName": "firefox",
                    "acceptInsecureCerts": True,
                    "moz:firefoxOptions": {"args": ["-headless"]},
                }
            }
        }
        value = self._request("POST", "/session", payload)
        session_id = value.get("sessionId") if isinstance(value, dict) else None
        if session_id is None and isinstance(value, dict):
            session_id = value.get("value", {}).get("sessionId")
        if not isinstance(session_id, str) or not session_id:
            raise WebDriverError("geckodriver did not return a session id", body=value)
        self.session_id = session_id

    def _request(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        *,
        timeout: float = 10.0,
    ) -> Any:
        data = None
        headers = {"Accept": "application/json"}
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = Request(
            f"{self.base_url}{path}",
            data=data,
            headers=headers,
            method=method,
        )
        try:
            with urlopen(request, timeout=timeout) as response:  # noqa: S310
                raw = response.read()
        except HTTPError as error:
            raw = error.read()
            try:
                body = json.loads(raw.decode("utf-8")) if raw else None
            except ValueError:
                body = raw.decode("utf-8", "replace")
            raise WebDriverError(
                f"WebDriver {method} {path} -> {error.code}: {body}",
                status=error.code,
                body=body,
            ) from error
        except URLError as error:
            raise WebDriverError(f"WebDriver {method} {path} failed: {error}") from error
        if not raw:
            return {}
        try:
            decoded = json.loads(raw.decode("utf-8"))
        except ValueError as error:
            raise WebDriverError(f"WebDriver invalid JSON for {path}", body=raw) from error
        if isinstance(decoded, dict) and "value" in decoded:
            value = decoded["value"]
            if isinstance(value, dict) and value.get("error"):
                raise WebDriverError(
                    f"WebDriver {method} {path}: {value.get('error')}: {value.get('message')}",
                    body=value,
                )
            return value
        return decoded

    def navigate(self, url: str) -> None:
        if not self.session_id:
            raise WebDriverError("WebDriver session is not started")
        self._request("POST", f"/session/{quote(self.session_id)}/url", {"url": url})

    def find_element(self, css_selector: str) -> str:
        if not self.session_id:
            raise WebDriverError("WebDriver session is not started")
        value = self._request(
            "POST",
            f"/session/{quote(self.session_id)}/element",
            {"using": "css selector", "value": css_selector},
        )
        if not isinstance(value, dict):
            raise WebDriverError("WebDriver element response is not an object", body=value)
        element_id = value.get("element-6066-11e4-a52e-4f735466cecf") or value.get("ELEMENT")
        if not isinstance(element_id, str) or not element_id:
            raise WebDriverError("WebDriver did not return an element id", body=value)
        return element_id

    def send_keys(self, element_id: str, text: str) -> None:
        if not self.session_id:
            raise WebDriverError("WebDriver session is not started")
        self._request(
            "POST",
            f"/session/{quote(self.session_id)}/element/{quote(element_id)}/value",
            {"text": text, "value": list(text)},
        )

    def execute(self, script: str, args: list[Any] | None = None) -> Any:
        if not self.session_id:
            raise WebDriverError("WebDriver session is not started")
        return self._request(
            "POST",
            f"/session/{quote(self.session_id)}/execute/sync",
            {"script": script, "args": args or []},
        )

    def wait_for(
        self,
        expression: str,
        *,
        timeout: float = 10.0,
        interval: float = 0.1,
    ) -> Any:
        deadline = time.monotonic() + timeout
        last: Any = None
        while time.monotonic() < deadline:
            try:
                last = self.execute(f"return Boolean({expression});")
                if last:
                    return last
            except WebDriverError:
                pass
            time.sleep(interval)
        raise AssertionError(f"timed out waiting for: {expression} (last={last!r})")
