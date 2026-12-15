"""Сборка UI: конфигурация статики и адрес unified runtime."""

from __future__ import annotations

from pathlib import Path

from hellen_ui.psi.contracts.gamma import DEFAULT_RUNTIME_URL, UIApp, build_app
from hellen_ui.psi.contracts.gamma import main as _cli_main


def build_application(
    runtime_url: str = DEFAULT_RUNTIME_URL,
    static_dir: Path | str | None = None,
) -> UIApp:
    """Собрать конфигурацию UI (совместимое имя для каркаса)."""
    return build_app(runtime_url=runtime_url, static_dir=static_dir)


def run(argv: list[str] | None = None) -> int:
    """Запустить CLI UI через композиционный корень."""
    return _cli_main(argv)


__all__ = ["build_app", "build_application", "run"]
