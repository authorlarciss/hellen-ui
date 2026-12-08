"""CLI локального UI: поднять статический бандл и прокси к Агоре."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from hellen_ui.gamma.public.app import DEFAULT_AGENT_URL, DEFAULT_AGORA_URL, build_app
from hellen_ui.gamma.public.server import serve
from hellen_ui.psi.contracts.mu import __version__


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="hellen-ui", description="архив и панель агентов")
    parser.add_argument("--host", default="127.0.0.1", help="адрес UI")
    parser.add_argument("--port", type=int, default=8766, help="порт UI")
    parser.add_argument("--agora", default=DEFAULT_AGORA_URL, help="URL API Агоры")
    parser.add_argument("--agent", default=DEFAULT_AGENT_URL, help="URL API рантайма")
    parser.add_argument(
        "--agent-token",
        default=os.environ.get("HELLEN_AGENT_TOKEN"),
        help="Bearer-токен рантайма",
    )
    parser.add_argument("--static", type=Path, default=None, help="каталог static/")
    return parser


def main(argv: list[str] | None = None) -> int:
    """Точка входа; `--version` не поднимает сервер."""
    args = list(sys.argv[1:] if argv is None else argv)
    if args and args[0] in {"-v", "--version"}:
        print(__version__)
        return 0

    namespace = _parser().parse_args(args)
    app = build_app(
        agora_url=namespace.agora,
        agent_url=namespace.agent,
        static_dir=namespace.static,
        agent_token=namespace.agent_token,
    )
    server = serve(app, host=namespace.host, port=namespace.port)
    print(
        f"hellen-ui {__version__}: http://{namespace.host}:{namespace.port}/ "
        f"-> agora {app.agora_url}, agent {app.agent_url}"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        return 0
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
