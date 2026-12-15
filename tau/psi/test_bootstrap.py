"""tau/psi: сборка UI и проверка конфигурации."""

from __future__ import annotations

from pathlib import Path

import pytest

from hellen_ui.psi.bootstrap import build_app, build_application


def test_build_app_defaults() -> None:
    app = build_app(agora_url="http://127.0.0.1:8765")
    assert app.static_dir.name == "static"
    assert app.agora_url == "http://127.0.0.1:8765"
    assert app.runtime_url.startswith("http://127.0.0.1:")


def test_build_application_alias(tmp_path: Path) -> None:
    static = tmp_path / "static"
    static.mkdir()
    app = build_application(agora_url="http://localhost:1/", static_dir=static)
    assert app.agora_url == "http://localhost:1"
    assert app.static_dir == static.resolve()


def test_agent_token_validation(tmp_path: Path) -> None:
    static = tmp_path / "static"
    static.mkdir()
    app = build_app(agent_token="secret", static_dir=static)
    assert app.agent_token == "secret"
    with pytest.raises(ValueError, match="agent_token"):
        build_app(agent_token="", static_dir=static)


def test_bad_agora_url(tmp_path: Path) -> None:
    static = tmp_path / "static"
    static.mkdir()
    with pytest.raises(ValueError, match="http"):
        build_app(agora_url="not-a-url", static_dir=static)


def test_bad_runtime_url(tmp_path: Path) -> None:
    static = tmp_path / "static"
    static.mkdir()
    with pytest.raises(ValueError, match="runtime_url"):
        build_app(runtime_url="not-a-url", static_dir=static)
