"""tau/gamma shared fixtures: UI server over FakeRuntime for proxy and E2E tests."""

from __future__ import annotations

from http.server import ThreadingHTTPServer
from typing import Any

import pytest

from hellen_ui.gamma.public.app import build_app
from hellen_ui.gamma.public.server import serve


@pytest.fixture()
def ui() -> Any:
    """Start UI server backed by tau.gamma.test_server.FakeRuntime."""
    from tau.gamma.test_server import STATIC, FakeRuntime, start

    FakeRuntime.seen = []
    FakeRuntime.auth = []
    FakeRuntime.posts = []
    FakeRuntime.archive_deleted = set()
    FakeRuntime.workspace_content = "Hello\nмир\n"
    FakeRuntime.workspace_sha = "b" * 64
    FakeRuntime.workspace_conflict_next = False
    runtime = ThreadingHTTPServer(("127.0.0.1", 0), FakeRuntime)
    threads = [start(runtime)]
    app = build_app(
        runtime_url=f"http://127.0.0.1:{runtime.server_address[1]}",
        static_dir=STATIC,
        agent_token="secret",
    )
    server = serve(app, port=0)
    ui_thread = start(server)
    try:
        yield server, runtime
    finally:
        for item in (server, runtime):
            item.shutdown()
            item.server_close()
        for thread in (ui_thread, *threads):
            thread.join(timeout=5)
