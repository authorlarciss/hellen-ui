"""Конфигурация UI: статический бандл, unified runtime API и архив."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

DEFAULT_AGORA_URL = "http://127.0.0.1:8765"
DEFAULT_RUNTIME_URL = "http://127.0.0.1:8768"
#: Deprecated compatibility alias; runtime API is the default now.
DEFAULT_AGENT_URL = DEFAULT_RUNTIME_URL


def default_static_dir() -> Path:
    """Каталог `static/` рядом с пакетом."""
    return Path(__file__).resolve().parents[2] / "static"


def _url(value: str, name: str) -> str:
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(f"{name} must be http(s) URL, got {value!r}")
    return value.rstrip("/")


@dataclass(frozen=True, slots=True)
class UIApp:
    """Что нужно серверу UI: файлы и куда проксировать API."""

    static_dir: Path
    agora_url: str = DEFAULT_AGORA_URL
    runtime_url: str = DEFAULT_RUNTIME_URL
    legacy_agent_url: str | None = None
    agent_token: str | None = None

    def __post_init__(self) -> None:
        static = Path(self.static_dir).resolve()
        if not static.is_dir():
            raise ValueError(f"static dir does not exist: {static}")
        object.__setattr__(self, "static_dir", static)
        object.__setattr__(self, "agora_url", _url(self.agora_url, "agora_url"))
        object.__setattr__(self, "runtime_url", _url(self.runtime_url, "runtime_url"))
        if self.legacy_agent_url is not None:
            object.__setattr__(
                self,
                "legacy_agent_url",
                _url(self.legacy_agent_url, "legacy_agent_url"),
            )
        if self.agent_token is not None and not self.agent_token.strip():
            raise ValueError("agent_token must be non-empty or None")


def build_app(
    agora_url: str = DEFAULT_AGORA_URL,
    runtime_url: str = DEFAULT_RUNTIME_URL,
    static_dir: Path | str | None = None,
    agent_token: str | None = None,
    legacy_agent_url: str | None = None,
) -> UIApp:
    """Собрать конфигурацию UI; по умолчанию — пакетный `static/`."""
    return UIApp(
        static_dir=Path(static_dir) if static_dir is not None else default_static_dir(),
        agora_url=agora_url,
        runtime_url=runtime_url,
        legacy_agent_url=legacy_agent_url,
        agent_token=agent_token,
    )


__all__ = [
    "DEFAULT_AGENT_URL",
    "DEFAULT_AGORA_URL",
    "DEFAULT_RUNTIME_URL",
    "UIApp",
    "build_app",
    "default_static_dir",
]
