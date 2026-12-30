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
    FakeRuntime.notes = [
        {
            "id": "note-1",
            "note_id": "note-1",
            "session_id": "s-1",
            "text": "shared note",
            "author": "user",
            "owner": "shared",
            "participant_id": None,
            "visibility": "shared",
            "supersedes": None,
            "created_at": "2026-12-26T00:00:00+00:00",
            "updated_at": "2026-12-26T00:00:00+00:00",
        }
    ]
    FakeRuntime.archive_card = {
        "archive_id": "arc-1",
        "id": "arc-1",
        "title": "Alpha archive",
        "primary_type_id": "hellen.session",
        "type_id": "hellen.session",
        "status": "active",
        "owner": "alice",
        "tags": ["work", "notes"],
        "favorite": True,
        "object_count": 3,
        "storage_bytes": 2048,
        "updated_at": "2026-12-26T00:00:00+00:00",
        "rev": 2,
    }
    FakeRuntime.workspace_entries = [
        {"name": "notes.txt", "type": "file", "size": 12, "readable": True},
        {"name": "subdir", "type": "dir", "size": None, "readable": True},
        {"name": "escape.txt", "type": "symlink", "size": None, "readable": False},
    ]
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
