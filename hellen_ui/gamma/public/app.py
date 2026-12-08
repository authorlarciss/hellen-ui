"""Конфигурация UI: статический бандл и адрес Агоры."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

DEFAULT_AGORA_URL = "http://127.0.0.1:8765"


def default_static_dir() -> Path:
    """Каталог `static/` рядом с пакетом."""
    return Path(__file__).resolve().parents[2] / "static"


@dataclass(frozen=True, slots=True)
class UIApp:
    """Что нужно серверу UI: файлы и куда проксировать API."""

    static_dir: Path
    agora_url: str = DEFAULT_AGORA_URL

    def __post_init__(self) -> None:
        static = Path(self.static_dir).resolve()
        if not static.is_dir():
            raise ValueError(f"static dir does not exist: {static}")
        object.__setattr__(self, "static_dir", static)
        parsed = urlsplit(self.agora_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"agora_url must be http(s) URL, got {self.agora_url!r}")
        object.__setattr__(self, "agora_url", self.agora_url.rstrip("/"))


def build_app(
    agora_url: str = DEFAULT_AGORA_URL,
    static_dir: Path | str | None = None,
) -> UIApp:
    """Собрать конфигурацию UI; по умолчанию — пакетный `static/`."""
    return UIApp(
        static_dir=Path(static_dir) if static_dir is not None else default_static_dir(),
        agora_url=agora_url,
    )


__all__ = ["DEFAULT_AGORA_URL", "UIApp", "build_app", "default_static_dir"]
