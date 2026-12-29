"""tau/gamma: статический UI, unified runtime proxy и archive proxy."""

from __future__ import annotations

import json
import threading
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

import pytest

STATIC = Path(__file__).resolve().parents[2] / "hellen_ui" / "static"


class FakeRuntime(BaseHTTPRequestHandler):
    seen: list[tuple[str, str | None]] = []
    auth: list[str | None] = []
    posts: list[dict[str, Any]] = []
    archive_deleted: set[str] = set()
    archive_card: dict[str, Any] = {}
    workspace_content = "Hello\nмир\n"
    workspace_sha = "b" * 64
    workspace_conflict_next = False
    workspace_entries: list[dict[str, Any]] = [
        {"name": "notes.txt", "type": "file", "size": 12, "readable": True},
        {"name": "subdir", "type": "dir", "size": None, "readable": True},
        {"name": "escape.txt", "type": "symlink", "size": None, "readable": False},
    ]

    def do_GET(self) -> None:  # noqa: N802
        FakeRuntime.seen.append((self.path, self.headers.get("X-Hellen-Api")))
        FakeRuntime.auth.append(self.headers.get("Authorization"))
        path = urlsplit(self.path).path
        if path == "/api/v1/events":
            payload = (
                b"event: approval.created\n"
                b'data: {"event_id":"evt-1","type":"approval.created",'
                b'"data":{"approval_id":"approval_1"}}\n\n'
                b"event: session.user_input.queued\n"
                b'data: {"event_id":"evt-2","type":"session.user_input.queued",'
                b'"data":{"session_id":"s-1","message_id":"m1","status":"queued"}}\n\n'
                b"event: session.participant.invocation.queued\n"
                b'data: {"event_id":"evt-3","type":"session.participant.invocation.queued",'
                b'"data":{"session_id":"s-1","invocation_id":"inv-1","status":"queued",'
                b'"from_participant_id":"alice","target_participant_id":"bob","hop":1}}\n\n'
                b"event: session.compaction.created\n"
                b'data: {"event_id":"evt-4","type":"session.compaction.created",'
                b'"data":{"session_id":"s-1","compaction":{"id":"cmp-1","status":"active"}}}\n\n'
                b"event: session.note.created\n"
                b'data: {"event_id":"evt-5","type":"session.note.created",'
                b'"data":{"session_id":"s-1","note":{"id":"note-1","text":"shared note"}}}\n\n'
                b"event: archive.card.updated\n"
                b'data: {"event_id":"evt-6","type":"archive.card.updated",'
                b'"data":{"archive_id":"arc-1","title":"Alpha archive"}}\n\n'
            )
            self._stream(payload)
            return
        if path == "/api/v1/sessions":
            self._json(
                200,
                {
                    "sessions": [
                        {
                            "id": "s-1",
                            "role": "role-dev",
                            "role_rev": 1,
                            "profile": {
                                "tools": ["echo"],
                                "capabilities": ["chat", "stream"],
                                "context_limit": 4096,
                                "max_depth": 2,
                                "workspace_scope": "/work",
                                "architecture": "agent.v1",
                            },
                        }
                    ]
                },
            )
            return
        if path == "/api/v1/sessions/s-1/workspace":
            query = parse_qs(urlsplit(self.path).query)
            requested = (query.get("path") or ["."])[0] or "."
            entries = FakeRuntime.workspace_entries
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "root": "/work",
                    "path": requested,
                    "entries": entries if requested == "." else [entries[0]],
                    "count": len(entries) if requested == "." else 1,
                },
            )
            return
        if path == "/api/v1/sessions/s-1/workspace/file":
            query = parse_qs(urlsplit(self.path).query)
            requested = (query.get("path") or [""])[0]
            if not requested:
                self._json(
                    400, {"code": "invalid_path", "message": "path query parameter is required"}
                )
                return
            content = FakeRuntime.workspace_content
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "root": "/work",
                    "path": requested,
                    "size": len(content.encode()),
                    "encoding": "utf-8",
                    "sha256": FakeRuntime.workspace_sha,
                    "content": content,
                    "text": content,
                },
            )
            return
        if path == "/api/v1/sessions/s-1":
            self._json(
                200,
                {
                    "id": "s-1",
                    "session_id": "s-1",
                    "role": "role-dev",
                    "role_rev": 1,
                    "profile": {
                        "tools": ["echo"],
                        "capabilities": ["chat", "stream"],
                        "context_limit": 4096,
                        "max_depth": 2,
                        "workspace_scope": "/work",
                        "architecture": "agent.v1",
                    },
                },
            )
            return
        if path == "/api/v1/capabilities":
            self._json(
                200,
                {
                    "api_version": "1",
                    "capabilities": ["health", "sessions", "profiles", "models", "tools"],
                    "models": [
                        {
                            "key": "echo",
                            "provider_id": "echo",
                            "model": "echo",
                            "vision": False,
                            "tools": ["echo"],
                        }
                    ],
                    "tools": [{"name": "echo"}],
                },
            )
            return
        if path == "/api/v1/roles":
            self._json(200, {"roles": [{"id": "role-dev", "rev": 1}]})
            return
        if path == "/api/v1/model-settings":
            self._json(
                200,
                {
                    "configured": True,
                    "model": "m1",
                    "provider": "http",
                    "url": "http://127.0.0.1:9999/…",
                    "url_configured": True,
                    "api_key_set": True,
                    "timeout": 5,
                    "context_window": 4096,
                    "max_output": 512,
                    "tokenizer": "heuristic",
                    "tools": ["echo"],
                    "description_model": "desc/desc-1",
                    "description_max_chars": 80,
                    "description_timeout": 2.5,
                    "description_configured": True,
                    "dyn_summary_model": "summary/summary-1",
                    "dyn_summary_max_chars": 800,
                    "dyn_summary_timeout": 30,
                    "dyn_summary_configured": True,
                    "tool_max_result_tokens": 4000,
                    "saved": True,
                    "applied": False,
                    "restart_required": True,
                },
            )
            return
        if path.startswith("/api/v1/blobs/"):
            self._bytes(200, b"fake-png", "image/png")
            return
        if path == "/api/v1/archives":
            card = dict(FakeRuntime.archive_card)
            self._json(
                200,
                {
                    "archives": [card],
                    "items": [card],
                    "cards": [card],
                    "count": 1,
                    "total": 1,
                    "limit": 20,
                    "offset": 0,
                },
            )
            return
        if path == "/api/v1/archives/arc-imported":
            self._json(
                200,
                {
                    "archive_id": "arc-imported",
                    "id": "arc-imported",
                    "title": "Imported archive",
                    "primary_type_id": "hellen.session",
                    "type_id": "hellen.session",
                    "status": "active",
                    "owner": "alice",
                    "tags": [],
                    "favorite": False,
                    "object_count": 1,
                    "storage_bytes": 0,
                    "updated_at": "2026-12-26T00:00:10+00:00",
                    "rev": 1,
                },
            )
            return
        if path == "/api/v1/archives/arc-other":
            self._json(
                200,
                {
                    "archive_id": "arc-other",
                    "id": "arc-other",
                    "title": "Other archive",
                    "primary_type_id": "hellen.session",
                    "type_id": "hellen.session",
                    "status": "active",
                    "owner": "alice",
                    "tags": [],
                    "favorite": False,
                    "object_count": 1,
                    "storage_bytes": 0,
                    "updated_at": "2026-12-26T00:00:11+00:00",
                    "rev": 1,
                },
            )
            return
        if path == "/api/v1/archives/arc-other/entities":
            entity = {
                "id": "ext-parent",
                "kind": "hellen.session",
                "archive_id": "arc-other",
                "rev": 1,
                "deleted": False,
                "updated_at": "2026-12-26T00:00:11+00:00",
                "facets": {"text": [{"kind": "text", "value": "external parent"}]},
            }
            self._json(
                200,
                {
                    "archive_id": "arc-other",
                    "entities": [entity],
                    "items": [entity],
                    "count": 1,
                    "total": 1,
                    "limit": 50,
                    "offset": 0,
                    "include_deleted": False,
                },
            )
            return
        if path == "/api/v1/archives/arc-other/entities/ext-parent/graph":
            self._json(
                200,
                {
                    "archive_id": "arc-other",
                    "id": "ext-parent",
                    "entity_id": "ext-parent",
                    "kind": "hellen.session",
                    "object_ref": "hellen://archive/arc-other/entity/ext-parent",
                    "ref": "hellen://archive/arc-other/entity/ext-parent",
                    "parents": [],
                    "children": [],
                    "parent_count": 0,
                    "children_count": 0,
                    "counts": {"parents": 0, "children": 0},
                },
            )
            return
        if path in {
            "/api/v1/archives/arc-1/entities/scoped-1/graph",
            "/api/v1/archives/arc-1/entities/scoped-ref/graph",
        }:
            graph_entity_id = path.split("/")[-2]
            ref_parent = "hellen://archive/arc-1/entity/scoped-ref"
            ref_child = "hellen://archive/arc-1/entity/scoped-2"
            ref_self = f"hellen://archive/arc-1/entity/{graph_entity_id}"
            self._json(
                200,
                {
                    "archive_id": "arc-1",
                    "id": graph_entity_id,
                    "entity_id": graph_entity_id,
                    "kind": "hellen.session",
                    "object_ref": ref_self,
                    "ref": ref_self,
                    "parents": (
                        [
                            {
                                "id": "scoped-ref",
                                "kind": "hellen.session",
                                "archive_id": "arc-1",
                                "object_ref": ref_parent,
                                "ref": ref_parent,
                            }
                        ]
                        if graph_entity_id == "scoped-1"
                        else [
                            {
                                "id": "ext-parent",
                                "kind": "hellen.session",
                                "archive_id": "arc-other",
                                "object_ref": "hellen://archive/arc-other/entity/ext-parent",
                                "ref": "hellen://archive/arc-other/entity/ext-parent",
                            }
                        ]
                    ),
                    "children": [
                        {
                            "id": "scoped-2",
                            "kind": "hellen.session",
                            "archive_id": "arc-1",
                            "rev": 1,
                            "deleted": False,
                            "object_ref": ref_child,
                            "ref": ref_child,
                            "facets": {},
                        }
                    ],
                    "parent_count": 1,
                    "children_count": 1,
                    "counts": {"parents": 1, "children": 1},
                },
            )
            return
        if path == "/api/v1/archives/arc-1/entities":
            deleted = "scoped-1" in FakeRuntime.archive_deleted
            self._json(
                200,
                {
                    "archive_id": "arc-1",
                    "entities": [
                        {
                            "id": "scoped-1",
                            "kind": "hellen.session",
                            "archive_id": "arc-1",
                            "rev": 2 if deleted else 1,
                            "deleted": deleted,
                            "updated_at": "2026-12-26T00:00:00+00:00",
                            "facets": {"text": [{"kind": "text", "value": "needle"}]},
                        },
                        {
                            "id": "scoped-ref",
                            "kind": "hellen.session",
                            "archive_id": "arc-1",
                            "rev": 1,
                            "deleted": False,
                            "updated_at": "2026-12-26T00:00:00+00:00",
                            "facets": {"text": [{"kind": "text", "value": "referenced"}]},
                        },
                        {
                            "id": "scoped-2",
                            "kind": "hellen.session",
                            "archive_id": "arc-1",
                            "rev": 1,
                            "deleted": False,
                            "updated_at": "2026-12-26T00:00:00+00:00",
                            "facets": {"text": [{"kind": "text", "value": "child entity"}]},
                        },
                    ],
                    "items": [
                        {
                            "id": "scoped-1",
                            "kind": "hellen.session",
                            "archive_id": "arc-1",
                            "rev": 1,
                            "deleted": False,
                            "updated_at": "2026-12-26T00:00:00+00:00",
                            "facets": {"text": [{"kind": "text", "value": "needle"}]},
                        }
                    ],
                    "ids": ["scoped-1"],
                    "count": 1,
                    "total": 1,
                    "limit": 10,
                    "offset": 0,
                    "include_deleted": True,
                },
            )
            return
        if path == "/api/v1/archives/arc-1/export":
            self._json(
                200,
                {
                    "format": "hellen.archive.bundle",
                    "version": 1,
                    "archive_id": "arc-1",
                    "entities": [{"id": "scoped-1", "kind": "hellen.session"}],
                    "artifacts": [],
                },
            )
            return
        if path == "/api/v1/archives/arc-1":
            self._json(200, dict(FakeRuntime.archive_card))
            return
        if path == "/api/v1/entities/s-1":
            self._json(
                200,
                {
                    "id": "s-1",
                    "kind": "hellen.agent.session",
                    "address": "hellen://axis/entity/s-1",
                    "rev": 1,
                    "readonly": True,
                    "facets": {"text": [{"kind": "text", "value": "hello"}]},
                },
            )
            return
        if path == "/api/v1/entities":
            self._json(
                200,
                {
                    "api_version": "1",
                    "ids": ["s-1"],
                    "total": 1,
                    "limit": 50,
                    "offset": 0,
                    "entities": [{"id": "s-1", "kind": "hellen.agent.session", "rev": 1}],
                },
            )
            return
        if path == "/api/v1/agents":
            self._json(
                200,
                {
                    "agents": [
                        {
                            "agent_id": "ag-1",
                            "session_id": "s-1",
                            "status": "running",
                            "mode": "subagent",
                            "role": "role-dev",
                        }
                    ]
                },
            )
            return
        if path == "/api/v1/sessions/s-1/range-summaries":
            self._json(200, {"session_id": "s-1", "summaries": []})
            return
        if path == "/api/v1/sessions/s-1/history" or path == "/api/v1/sessions/s-1/read":
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "profile": {
                        "tools": ["echo"],
                        "capabilities": ["chat", "stream"],
                        "context_limit": 4096,
                        "max_depth": 2,
                        "workspace_scope": "/work",
                        "architecture": "agent.v1",
                    },
                    "turns": [
                        {
                            "id": "t-1",
                            "author": "user",
                            "text": "hello",
                            "created_at": "now",
                            "sender_participant_id": "user",
                            "target_participant_id": "alice",
                            "status": "complete",
                            "finish_reason": "stop",
                        },
                        {
                            "id": "t-2",
                            "author": "agent",
                            "text": "echo: hello",
                            "created_at": "now",
                            "sender_participant_id": "agent",
                            "target_participant_id": "user",
                            "status": "partial",
                            "finish_reason": "max_output",
                            "error_code": "limit",
                        },
                    ],
                },
            )
            return
        if path == "/api/v1/sessions/s-1/line":
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "turns": [
                        {"id": "t-1", "author": "user", "text": "hello", "created_at": "now"},
                        {
                            "id": "t-2",
                            "author": "agent",
                            "text": "echo: hello",
                            "created_at": "now",
                        },
                    ],
                },
            )
            return
        if path == "/api/v1/sessions/s-1/shell-jobs":
            job = {
                "id": "job-1",
                "job_id": "job-1",
                "session_id": "s-1",
                "owner": "shared",
                "status": "completed",
                "command": "echo hi",
                "cwd": "/work",
                "exit_code": 0,
                "timed_out": False,
                "truncated": False,
                "error": None,
                "error_code": None,
                "created_at": "2026-12-26T00:00:00+00:00",
                "started_at": "2026-12-26T00:00:00+00:00",
                "finished_at": "2026-12-26T00:00:01+00:00",
            }
            self._json(200, {"session_id": "s-1", "owner": "shared", "jobs": [job], "count": 1})
            return
        if path == "/api/v1/sessions/s-1/shell-jobs/job-1/output":
            self._json(
                200,
                {
                    "id": "job-1",
                    "job_id": "job-1",
                    "status": "completed",
                    "exit_code": 0,
                    "stdout": "job-output\n",
                    "stderr": "job-err\n",
                    "offset": 0,
                    "limit": 4,
                    "truncated": True,
                },
            )
            return
        if path == "/api/v1/sessions/s-1/notes":
            note = {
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
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "notes": [note],
                    "items": [note],
                    "count": 1,
                    "active_only": True,
                },
            )
            return
        if path == "/api/v1/sessions/s-1/compactions":
            item = {
                "id": "cmp-1",
                "checkpoint_id": "cmp-1",
                "session_id": "s-1",
                "owner": "shared",
                "participant_id": None,
                "status": "active",
                "sealed": True,
                "is_sealed": True,
                "turn_ids": ["t-1", "t-2"],
                "tip": "t-2",
                "source_hash": "sha256:abc",
                "text": "compaction summary",
                "created_at": "2026-12-26T00:00:00+00:00",
            }
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "compactions": [item],
                    "checkpoints": [item],
                    "items": [item],
                },
            )
            return
        if path == "/api/v1/sessions/s-1/invocations":
            invocation_item: dict[str, Any] = {
                "invocation_id": "inv-1",
                "session_id": "s-1",
                "from_participant_id": "alice",
                "target_participant_id": "bob",
                "status": "completed",
                "hop": 1,
                "chain": ["alice", "bob"],
                "error": None,
                "error_code": None,
                "user_turn_id": "t-1",
                "agent_turn_id": "t-2",
                "exchange_id": "ex-1",
                "response_text": "done",
            }
            self._json(
                200,
                {"session_id": "s-1", "invocations": [invocation_item], "items": [invocation_item]},
            )
            return
        if path == "/api/v1/sessions/s-1/participants":
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "participants": [
                        {
                            "participant_id": "user",
                            "kind": "user",
                            "display_name": "User",
                            "status": "active",
                            "implicit": True,
                        },
                        {
                            "participant_id": "alice",
                            "kind": "agent",
                            "display_name": "Alice",
                            "status": "active",
                            "role_id": "role-assistant",
                        },
                        {
                            "participant_id": "bob",
                            "kind": "agent",
                            "display_name": "Bob",
                            "status": "disabled",
                        },
                    ],
                    "items": [],
                },
            )
            return
        if path == "/api/v1/sessions/s-1/inbox":
            status = "queued"
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "items": [
                        {
                            "id": "m1",
                            "message_id": "m1",
                            "session_id": "s-1",
                            "status": status,
                            "actor": "user",
                            "text": "queued input",
                            "attachments": [],
                        }
                    ],
                    "inbox": [
                        {
                            "id": "m1",
                            "message_id": "m1",
                            "session_id": "s-1",
                            "status": status,
                            "actor": "user",
                            "text": "queued input",
                            "attachments": [],
                        }
                    ],
                },
            )
            return
        if path == "/api/v1/sessions/s-1/steps":
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "steps": [
                        {
                            "iteration": 1,
                            "description": "Check archive",
                            "description_source": "agent",
                            "status": "partial",
                            "error_code": "phase_partial",
                            "tool_call": {"id": "c1", "name": "archive", "arguments": {}},
                            "tool_result": {
                                "call_id": "c1",
                                "name": "archive",
                                "ok": True,
                                "status": "partial",
                                "error_code": "phase_partial",
                                "output": {"total": 1},
                            },
                        },
                        {
                            "kind": "user_input",
                            "iteration": 2,
                            "status": "delivered",
                            "message_id": "m1",
                            "inbox_id": "i1",
                            "actor": "user",
                            "text": "injected input",
                            "input": None,
                            "attachments": [],
                        },
                    ],
                },
            )
            return
        if path == "/api/v1/approvals":
            self._json(
                200,
                {
                    "approvals": [
                        {
                            "id": "approval_1",
                            "status": "pending",
                            "tool_name": "workspace.write",
                            "tool_call_id": "call-1",
                            "input_hash": "sha256:abc",
                        },
                        {
                            "id": "approval_denied",
                            "status": "denied",
                            "decided_by": "user:denier",
                            "reason": "no",
                        },
                    ]
                },
            )
            return
        if path == "/api/v1/approvals/approval_1":
            self._json(
                200,
                {
                    "id": "approval_1",
                    "status": "pending",
                    "tool_name": "workspace.write",
                    "tool_call_id": "call-1",
                    "input_hash": "sha256:abc",
                    "decided_by": None,
                    "reason": None,
                },
            )
            return
        self._json(404, {"code": "not_found", "message": "fake runtime"})

    def do_POST(self) -> None:  # noqa: N802
        FakeRuntime.auth.append(self.headers.get("Authorization"))
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        FakeRuntime.posts.append({"path": self.path, "body": body})
        path = urlsplit(self.path).path
        if path.endswith("/messages/stream"):
            payload = (
                b"event: message.start\n"
                b'data: {"type":"message.start","turn":{"id":"t-1","author":"user",'
                b'"text":"hello"}}\n\n'
                b"event: message.user_input\n"
                b'data: {"type":"message.user_input","kind":"user_input","message_id":"m1",'
                b'"status":"delivered","text":"injected input","step":{"kind":"user_input",'
                b'"message_id":"m1","text":"injected input"}}\n\n'
                b"event: message.delta\n"
                b'data: {"type":"message.delta","text":"echo: "}\n\n'
                b"event: message.tool_call\n"
                b'data: {"type":"message.tool_call","tool_call":{"id":"c1","name":"archive",'
                b'"description":"Check archive","description_source":"agent"}}\n\n'
                b"event: message.tool_result\n"
                b'data: {"type":"message.tool_result","tool_call":{"id":"c1","name":"archive"},'
                b'"tool_result":{"call_id":"c1","ok":true,"status":"partial",'
                b'"error_code":"phase_partial","output":{"blob_ref":'
                b'{"sha256":"' + b"b" * 64 + b'","media_type":"image/png","size":2}}}\n\n'
                b"event: message.delta\n"
                b'data: {"type":"message.delta","text":"hello"}\n\n'
                b"event: message.done\n"
                b'data: {"type":"message.done","turn":{"id":"t-2","author":"agent",'
                b'"text":"echo: hello","status":"partial","finish_reason":"max_output",'
                b'"error_code":"limit"},"frame_id":"sha256:test"}\n\n'
            )
            self._stream(payload)
            return
        if path == "/api/v1/archives/arc-1/similar":
            self._json(
                200,
                {
                    "archive_id": "arc-1",
                    "hits": [
                        {"id": "scoped-1", "archive_id": "arc-1", "score": 0.8},
                        {"id": "scoped-2", "archive_id": "arc-1", "score": 0.4},
                    ],
                    "items": [
                        {"id": "scoped-1", "archive_id": "arc-1", "score": 0.8},
                        {"id": "scoped-2", "archive_id": "arc-1", "score": 0.4},
                    ],
                    "count": 2,
                    "model": "clip@1",
                    "k": 10,
                },
            )
            return
        if path == "/api/v1/archives/arc-no-embedding/similar":
            self._json(
                409,
                {"code": "embedding_missing", "message": "entity has no embedding artifact"},
            )
            return
        if path == "/api/v1/archives/arc-1/entities/scoped-1/restore":
            FakeRuntime.archive_deleted.discard("scoped-1")
            entity = {
                "id": "scoped-1",
                "kind": "hellen.session",
                "archive_id": "arc-1",
                "rev": 3,
                "deleted": False,
                "updated_at": "2026-12-26T00:00:06+00:00",
                "facets": {"text": [{"kind": "text", "value": "needle"}]},
            }
            self._json(200, {**entity, "entity": dict(entity)})
            return
        if path == "/api/v1/archives/arc-1/entities/scoped-deleted/restore":
            entity = {
                "id": "scoped-deleted",
                "kind": "hellen.session",
                "archive_id": "arc-1",
                "rev": 4,
                "deleted": False,
                "updated_at": "2026-12-26T00:00:06+00:00",
                "facets": {"text": [{"kind": "text", "value": "restored"}]},
            }
            self._json(200, {**entity, "entity": dict(entity)})
            return
        if path == "/api/v1/archives/arc-1/stats/refresh":
            card = {
                "archive_id": "arc-1",
                "id": "arc-1",
                "title": "Alpha archive",
                "primary_type_id": "hellen.session",
                "status": "active",
                "owner": "alice",
                "tags": ["work", "notes"],
                "favorite": True,
                "object_count": 9,
                "storage_bytes": 5000,
                "updated_at": "2026-12-26T00:00:08+00:00",
                "rev": 5,
            }
            FakeRuntime.archive_card = dict(card)
            self._json(200, {**card, "card": dict(card), "archive": dict(card)})
            return
        if path == "/api/v1/archives/arc-empty/stats/refresh":
            self._json(409, {"code": "archive_empty", "message": "archive has no active entities"})
            return
        if path in {"/api/v1/query", "/api/v1/archives/query"}:
            archives = body.get("archives", [])
            if not isinstance(archives, list) or not archives:
                self._json(400, {"code": "bad_request", "message": "archives required"})
                return
            if "forbidden" in archives:
                self._json(403, {"code": "forbidden", "message": "archive is not allowed"})
                return
            if "missing" in archives:
                self._json(404, {"code": "archive_not_found", "message": "archive not found"})
                return
            include_deleted = bool(body.get("include_deleted", False))
            q = body.get("q")
            kind = body.get("kind")
            items = []
            if (
                "arc-1" in archives
                and q in (None, "", "needle", "scoped")
                and kind in (None, "", "session", "hellen.session")
            ):
                items.append(
                    {
                        "id": "scoped-1",
                        "kind": "hellen.session",
                        "archive_id": "arc-1",
                        "rev": 1,
                        "deleted": "scoped-1" in FakeRuntime.archive_deleted,
                        "updated_at": "2026-12-26T00:00:00+00:00",
                        "facets": {"text": [{"kind": "text", "value": "needle"}]},
                        "object_ref": "hellen://archive/arc-1/entity/scoped-1",
                        "ref": "hellen://archive/arc-1/entity/scoped-1",
                    }
                )
            if (
                "arc-other" in archives
                and q in (None, "", "needle", "external", "ext-parent")
                and kind in (None, "", "session", "hellen.session")
            ):
                items.append(
                    {
                        "id": "ext-parent",
                        "kind": "hellen.session",
                        "archive_id": "arc-other",
                        "rev": 1,
                        "deleted": False,
                        "updated_at": "2026-12-26T00:00:11+00:00",
                        "facets": {"text": [{"kind": "text", "value": "external parent"}]},
                        "object_ref": "hellen://archive/arc-other/entity/ext-parent",
                        "ref": "hellen://archive/arc-other/entity/ext-parent",
                    }
                )
            if not include_deleted:
                items = [item for item in items if not item["deleted"]]
            limit = int(body.get("limit", 50))
            offset = int(body.get("offset", 0))
            page = items[offset : offset + limit]
            self._json(
                200,
                {
                    "archives": archives,
                    "items": page,
                    "entities": page,
                    "count": len(page),
                    "total": len(items),
                    "limit": limit,
                    "offset": offset,
                    "include_deleted": include_deleted,
                    "kind": kind,
                    "q": q,
                },
            )
            return
        if path == "/api/v1/archives/import":
            target = str(body.get("target_archive_id", "")).strip()
            if not target:
                self._json(400, {"code": "bad_request", "message": "target archive_id is required"})
                return
            if target == "busy":
                self._json(
                    409, {"code": "archive_not_empty", "message": "target archive is not empty"}
                )
                return
            self._json(
                201,
                {
                    "archive_id": target,
                    "target_archive_id": target,
                    "source_archive_id": "arc-1",
                    "entity_count": 1,
                },
            )
            return
        if path == "/api/v1/archives":
            archive_id = str(body.get("archive_id", "")).strip()
            if not archive_id:
                self._json(400, {"code": "bad_request", "message": "archive_id is required"})
                return
            card = {
                "archive_id": archive_id,
                "id": archive_id,
                "title": body.get("title", ""),
                "primary_type_id": body.get("primary_type_id", ""),
                "type_id": body.get("primary_type_id", ""),
                "status": body.get("status", "active"),
                "owner": body.get("owner"),
                "tags": body.get("tags", []),
                "favorite": bool(body.get("favorite")),
                "object_count": 0,
                "storage_bytes": 0,
                "updated_at": "2026-12-26T00:00:01+00:00",
                "rev": 1,
            }
            self._json(201, {**card, "card": dict(card), "archive": dict(card)})
            return
        if path == "/api/v1/archives/arc-1/restore":
            card = {
                "archive_id": "arc-1",
                "id": "arc-1",
                "title": "Alpha archive",
                "primary_type_id": "hellen.session",
                "status": "active",
                "owner": "alice",
                "tags": ["work", "notes"],
                "favorite": True,
                "object_count": 3,
                "storage_bytes": 2048,
                "updated_at": "2026-12-26T00:00:02+00:00",
                "rev": 4,
            }
            self._json(200, {**card, "card": dict(card), "archive": dict(card)})
            return
        if path == "/api/v1/entities":
            self._json(405, {"code": "readonly", "message": "archive readonly"})
            return
        if path == "/api/v1/sessions/s-1/workspace/move":
            source = str(body.get("source_path", ""))
            destination = str(body.get("destination_path", ""))
            if destination == "exists.txt":
                self._json(
                    409,
                    {
                        "code": "destination_exists",
                        "message": "workspace destination already exists",
                    },
                )
                return
            source_name = source.rsplit("/", 1)[-1]
            destination_name = destination.rsplit("/", 1)[-1]
            for entry in FakeRuntime.workspace_entries:
                if entry["name"] == source_name:
                    entry["name"] = destination_name
                    break
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "root": "/work",
                    "source": source,
                    "destination": destination,
                    "source_path": source,
                    "destination_path": destination,
                },
            )
            return
        if path == "/api/v1/sessions/s-1/shell-jobs/job-1/kill":
            self._json(200, {"id": "job-1", "job_id": "job-1", "status": "killed"})
            return
        if path == "/api/v1/sessions/s-1/shell-jobs/job-2/kill":
            self._json(
                409,
                {"code": "shell_job_not_running", "message": "job is not running"},
            )
            return
        if path == "/api/v1/sessions/s-1/notes":
            text = str(body.get("text", "")).strip()
            if not text:
                self._json(400, {"code": "bad_request", "message": "text is required"})
                return
            note = {
                "id": "note-2",
                "note_id": "note-2",
                "session_id": "s-1",
                "text": text,
                "author": body.get("author", "user"),
                "owner": body.get("owner", "shared"),
                "visibility": "participant"
                if str(body.get("owner", "")).startswith("participant:")
                else "shared",
                "supersedes": body.get("supersedes"),
                "created_at": "2026-12-26T00:00:01+00:00",
                "updated_at": "2026-12-26T00:00:01+00:00",
            }
            self._json(201, {**note, "note": dict(note), "item": dict(note)})
            return
        if path == "/api/v1/sessions/s-1/notes/note-1/revise":
            note = {
                "id": "note-3",
                "note_id": "note-3",
                "session_id": "s-1",
                "text": body.get("text"),
                "author": body.get("author", "user"),
                "owner": body.get("owner", "shared"),
                "visibility": "shared",
                "supersedes": "note-1",
                "created_at": "2026-12-26T00:00:02+00:00",
                "updated_at": "2026-12-26T00:00:02+00:00",
            }
            self._json(201, {**note, "note": dict(note), "item": dict(note)})
            return
        if path == "/api/v1/sessions/s-1/compactions":
            if not str(body.get("text", "")).strip():
                self._json(400, {"code": "bad_request", "message": "text is required"})
                return
            item = {
                "id": "cmp-2",
                "checkpoint_id": "cmp-2",
                "session_id": "s-1",
                "owner": body.get("owner") or "shared",
                "status": "active",
                "sealed": True,
                "turn_ids": ["t-1"],
                "tip": "t-1",
                "source_hash": "sha256:def",
                "text": body.get("text"),
                "created_at": "2026-12-26T00:00:01+00:00",
            }
            self._json(201, {**item, "checkpoint": dict(item), "compaction": dict(item)})
            return
        if path == "/api/v1/sessions/s-1/invocations":
            invocation_item: dict[str, Any] = {
                "invocation_id": "inv-1",
                "session_id": "s-1",
                "from_participant_id": "alice",
                "target_participant_id": "bob",
                "status": "completed",
                "hop": 1,
                "chain": ["alice", "bob"],
                "error": None,
                "error_code": None,
                "user_turn_id": "t-1",
                "agent_turn_id": "t-2",
                "exchange_id": "ex-1",
                "response_text": "done",
            }
            self._json(
                200,
                {"session_id": "s-1", "invocations": [invocation_item], "items": [invocation_item]},
            )
            return
        if path == "/api/v1/sessions/s-1/participants":
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "participants": [
                        {
                            "participant_id": "user",
                            "kind": "user",
                            "display_name": "User",
                            "status": "active",
                            "implicit": True,
                        },
                        {
                            "participant_id": "alice",
                            "kind": "agent",
                            "display_name": "Alice",
                            "status": "active",
                            "role_id": "role-assistant",
                        },
                        {
                            "participant_id": "bob",
                            "kind": "agent",
                            "display_name": "Bob",
                            "status": "disabled",
                        },
                    ],
                    "items": [],
                },
            )
            return
        if path == "/api/v1/sessions/s-1/inbox":
            message_id = body.get("message_id")
            inbox_payload = {
                "id": message_id,
                "message_id": message_id,
                "session_id": "s-1",
                "status": "queued",
                "actor": "user",
                "text": body.get("text"),
                "attachments": body.get("attachments", []),
            }
            self._json(201, {**inbox_payload, "item": dict(inbox_payload)})
            return
        if path == "/api/v1/sessions/s-1/inbox/m1/cancel":
            self._json(
                200,
                {
                    "id": "m1",
                    "message_id": "m1",
                    "session_id": "s-1",
                    "status": "cancelled",
                    "item": {"message_id": "m1", "status": "cancelled"},
                },
            )
            return
        if path == "/api/v1/blobs":
            if body.get("media_type") == "bad/type":
                self._json(400, {"code": "bad_request", "message": "bad media"})
                return
            if body.get("media_type") == "too/large":
                self._json(413, {"code": "blob_too_large", "message": "too large"})
                return
            self._json(
                201,
                {
                    "sha256": "a" * 64,
                    "media_type": body.get("media_type"),
                    "size": 2,
                },
            )
            return
        if path == "/api/v1/roles":
            if body.get("id") == "role-denied":
                self._json(403, {"code": "forbidden", "message": "scope roles.write required"})
                return
            self._json(201, {**body, "kind": "role", "rev": 1})
            return
        if path == "/api/v1/sessions":
            if body.get("role") == "role-approval" and not body.get("approval_id"):
                self._json(
                    409,
                    {
                        "code": "approval_required",
                        "message": "approval required",
                        "approval_id": "approval_1",
                    },
                )
                return
            self._json(
                201,
                {
                    "id": "s-2",
                    "session_id": "s-2",
                    "role": "role-dev",
                    "role_rev": 1,
                    "cwd": body.get("cwd"),
                    "project": body.get("project"),
                    "context_mode": "dynamic",
                    "created_at": "2026-12-08T00:00:00+00:00",
                },
            )
            return
        if path == "/api/v1/approvals/approval_1/approve":
            self._json(200, {"id": "approval_1", "status": "approved"})
            return
        if path == "/api/v1/approvals/approval_denied/deny":
            self._json(
                200,
                {
                    "id": "approval_denied",
                    "status": "denied",
                    "decided_by": "user:denier",
                    "reason": body.get("reason", ""),
                },
            )
            return
        if path == "/api/v1/approvals/approval_conflict/approve":
            self._json(
                409,
                {"code": "approval_already_decided", "message": "already decided"},
            )
            return
        if path == "/api/v1/sessions/s-1/line":
            tip = body.get("tip") or body.get("turn_id")
            self._json(200, {"session_id": "s-1", "tip": tip, "line_tip": tip})
            return
        if path == "/api/v1/sessions/s-1/range-summaries":
            self._json(
                200,
                {
                    "summary": {
                        "id": "sum-1",
                        "text": "summary",
                        "turns": body.get("turns", []),
                        "ratio": body.get("ratio"),
                    }
                },
            )
            return
        if path == "/api/v1/sessions/s-1/messages":
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "user_turn": {"id": "t-1", "author": "user", "text": body.get("text")},
                    "agent_turn": {
                        "id": "t-2",
                        "author": "agent",
                        "text": f"echo: {body.get('text')}",
                    },
                    "frame_id": "sha256:test",
                },
            )
            return
        self._json(404, {"code": "not_found", "message": "fake runtime"})

    def do_PATCH(self) -> None:  # noqa: N802
        FakeRuntime.auth.append(self.headers.get("Authorization"))
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        path = urlsplit(self.path).path
        if path == "/api/v1/archives/arc-1":
            if body.get("expected_rev") != 2:
                self._json(409, {"code": "archive_conflict", "message": "rev conflict"})
                return
            card = {
                "archive_id": "arc-1",
                "id": "arc-1",
                "title": body.get("title", "Alpha archive"),
                "primary_type_id": body.get("primary_type_id", "hellen.session"),
                "status": body.get("status", "active"),
                "owner": body.get("owner", "alice"),
                "tags": body.get("tags", []),
                "favorite": bool(body.get("favorite")),
                "object_count": 3,
                "storage_bytes": 2048,
                "updated_at": "2026-12-26T00:00:03+00:00",
                "rev": 3,
            }
            self._json(200, {**card, "card": dict(card), "archive": dict(card)})
            return
        if path == "/api/v1/archives/arc-1/stats":
            card = {
                "archive_id": "arc-1",
                "id": "arc-1",
                "title": "Alpha archive",
                "primary_type_id": "hellen.session",
                "status": "active",
                "owner": "alice",
                "tags": ["work", "notes"],
                "favorite": True,
                "object_count": body.get("object_count", 0),
                "storage_bytes": body.get("storage_bytes", 0),
                "updated_at": "2026-12-26T00:00:04+00:00",
                "rev": 4,
            }
            self._json(200, {**card, "card": dict(card), "archive": dict(card)})
            return
        if path == "/api/v1/sessions/s-1/notes/note-1":
            note = {
                "id": "note-1",
                "note_id": "note-1",
                "session_id": "s-1",
                "text": body.get("text"),
                "author": "user",
                "owner": "shared",
                "visibility": "shared",
                "supersedes": None,
                "created_at": "2026-12-26T00:00:00+00:00",
                "updated_at": "2026-12-26T00:00:03+00:00",
            }
            self._json(200, {**note, "note": dict(note), "item": dict(note)})
            return
        self._json(404, {"code": "not_found", "message": "fake runtime"})

    def do_DELETE(self) -> None:  # noqa: N802
        FakeRuntime.auth.append(self.headers.get("Authorization"))
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        path = urlsplit(self.path).path
        if path == "/api/v1/sessions/s-1/workspace/file":
            query = parse_qs(urlsplit(self.path).query)
            requested = (query.get("path") or [""])[0]
            name = requested.rsplit("/", 1)[-1]
            FakeRuntime.workspace_entries = [
                entry for entry in FakeRuntime.workspace_entries if entry["name"] != name
            ]
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "root": "/work",
                    "path": requested,
                    "deleted": True,
                },
            )
            return
        if path == "/api/v1/archives/arc-1/entities/scoped-1":
            FakeRuntime.archive_deleted.add("scoped-1")
            if body.get("expected_rev") != 1:
                self._json(409, {"code": "entity_conflict", "message": "rev conflict"})
                return
            entity = {
                "id": "scoped-1",
                "kind": "hellen.session",
                "archive_id": "arc-1",
                "rev": 2,
                "deleted": True,
                "updated_at": "2026-12-26T00:00:07+00:00",
                "facets": {"text": [{"kind": "text", "value": "needle"}]},
            }
            self._json(200, {**entity, "entity": dict(entity), "status": "deleted"})
            return
        if path == "/api/v1/archives/arc-1/entities/scoped-ref":
            self._json(
                409,
                {"code": "reference_in_use", "message": "entity is referenced"},
            )
            return
        if path == "/api/v1/archives/arc-1":
            if body.get("expected_rev") != 3:
                self._json(409, {"code": "archive_conflict", "message": "rev conflict"})
                return
            card = {
                "archive_id": "arc-1",
                "id": "arc-1",
                "title": "Alpha archive",
                "primary_type_id": "hellen.session",
                "status": "deleted",
                "owner": "alice",
                "tags": ["work", "notes"],
                "favorite": True,
                "object_count": 3,
                "storage_bytes": 2048,
                "updated_at": "2026-12-26T00:00:05+00:00",
                "rev": 4,
            }
            self._json(200, {**card, "card": dict(card), "archive": dict(card)})
            return
        self._json(404, {"code": "not_found", "message": "fake runtime"})

    def do_PUT(self) -> None:  # noqa: N802
        FakeRuntime.auth.append(self.headers.get("Authorization"))
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        path = urlsplit(self.path).path
        if path == "/api/v1/sessions/s-1/workspace/file":
            query = parse_qs(urlsplit(self.path).query)
            requested = (query.get("path") or ["notes.txt"])[0] or "notes.txt"
            content = str(body.get("content", ""))
            if FakeRuntime.workspace_conflict_next:
                FakeRuntime.workspace_conflict_next = False
                self._json(
                    409,
                    {"code": "sha256_conflict", "message": "workspace file sha256 conflict"},
                )
                return
            expected = body.get("expected_sha256")
            if expected is not None and expected != FakeRuntime.workspace_sha:
                self._json(
                    409,
                    {"code": "sha256_conflict", "message": "workspace file sha256 conflict"},
                )
                return
            name = requested.rsplit("/", 1)[-1]
            if not any(entry["name"] == name for entry in FakeRuntime.workspace_entries):
                FakeRuntime.workspace_entries.append(
                    {
                        "name": name,
                        "type": "file",
                        "size": len(content.encode()),
                        "readable": True,
                    }
                )
            FakeRuntime.workspace_content = content
            FakeRuntime.workspace_sha = "c" * 64
            self._json(
                200,
                {
                    "session_id": "s-1",
                    "root": "/work",
                    "path": requested,
                    "size": len(content.encode()),
                    "sha256": FakeRuntime.workspace_sha,
                    "encoding": "utf-8",
                    "created": False,
                },
            )
            return
        if path.startswith("/api/v1/roles/"):
            self._json(200, {**body, "id": path.rsplit("/", 1)[-1], "kind": "role", "rev": 2})
            return
        if path == "/api/v1/model-settings":
            if body.get("model") == "forbidden":
                self._json(403, {"code": "forbidden", "message": "scope model.write required"})
                return
            if body.get("description_max_chars") == 0:
                self._json(
                    400,
                    {"code": "bad_request", "message": "description_max_chars must be positive"},
                )
                return
            if body.get("dyn_summary_max_chars") == 0:
                self._json(
                    400,
                    {"code": "bad_request", "message": "dyn_summary_max_chars must be positive"},
                )
                return
            if body.get("tool_max_result_tokens") == 0:
                self._json(
                    400,
                    {"code": "bad_request", "message": "tool_max_result_tokens must be positive"},
                )
                return
            description_model = body.get("description_model")
            dyn_summary_model = body.get("dyn_summary_model")
            self._json(
                200,
                {
                    **body,
                    "configured": True,
                    "provider": "http",
                    "url_configured": True,
                    "api_key_set": True,
                    "description_max_chars": body.get("description_max_chars", 120),
                    "description_timeout": body.get("description_timeout", 5.0),
                    "description_configured": bool(description_model),
                    "dyn_summary_max_chars": body.get("dyn_summary_max_chars", 800),
                    "dyn_summary_timeout": body.get("dyn_summary_timeout", 30.0),
                    "dyn_summary_configured": bool(dyn_summary_model),
                    "tool_max_result_tokens": body.get("tool_max_result_tokens", 4000),
                    "saved": True,
                    "applied": False,
                    "restart_required": True,
                },
            )
            return
        self._json(404, {"code": "not_found", "message": "fake runtime"})

    def _stream(self, payload: bytes) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("X-Hellen-Api", "1")
        self.send_header("Connection", "close")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _bytes(self, status: int, data: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _json(self, status: int, body: dict[str, Any]) -> None:
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


def start(server: ThreadingHTTPServer) -> threading.Thread:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return thread


def get(port: int, path: str) -> tuple[int, dict[str, str], bytes]:
    try:
        with urlopen(f"http://127.0.0.1:{port}{path}", timeout=5) as response:  # noqa: S310
            return response.status, dict(response.headers), response.read()
    except HTTPError as error:
        return error.code, dict(error.headers), error.read()


def post(port: int, path: str, body: dict[str, Any]) -> tuple[int, dict[str, str], bytes]:
    request = Request(
        f"http://127.0.0.1:{port}{path}",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=5) as response:
            return response.status, dict(response.headers), response.read()
    except HTTPError as error:
        return error.code, dict(error.headers), error.read()


def test_static_health_and_assets(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, headers, body = get(port, "/")
    assert status == 200
    assert "text/html" in headers["Content-Type"]
    assert b"archive-panel" in body and b"agent-panel" in body

    status, headers, body = get(port, "/static/panels.js")
    assert status == 200
    assert "javascript" in headers["Content-Type"]
    assert b"class Panel" in body

    status, _, body = get(port, "/health")
    assert status == 200
    assert json.loads(body)["status"] == "ok"


def test_proxy_archive_entities_and_etag(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]
    status, headers, body = get(port, "/api/v1/entities?kind=session&text=hello")
    assert status == 200
    assert headers["X-Hellen-Api"] == "1"
    assert json.loads(body)["total"] == 1
    assert FakeRuntime.seen[-1] == ("/api/v1/entities?kind=session&text=hello", "1")
    assert FakeRuntime.auth[-1] == "Bearer secret"

    status, _, body = get(port, "/api/v1/entities/s-1")
    assert status == 200
    assert json.loads(body)["id"] == "s-1"


def test_runtime_sessions_and_chat_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, headers, body = get(port, "/api/v1/sessions")
    assert status == 200
    assert headers["X-Hellen-Api"] == "1"
    assert json.loads(body)["sessions"][0]["id"] == "s-1"
    assert FakeRuntime.seen[-1] == ("/api/v1/sessions", "1")
    assert FakeRuntime.auth[-1] == "Bearer secret"

    status, _, body = get(port, "/api/v1/sessions/s-1")
    assert status == 200
    assert json.loads(body)["profile"]["context_limit"] == 4096

    status, _, body = get(port, "/api/v1/sessions/s-1/history")
    assert status == 200
    assert len(json.loads(body)["turns"]) == 2
    assert json.loads(body)["profile"]["architecture"] == "agent.v1"
    status, _, body = get(port, "/api/v1/sessions/s-1/line")
    assert status == 200
    assert json.loads(body)["turns"][0]["id"] == "t-1"
    status, _, body = get(port, "/api/v1/sessions/s-1/read")
    assert status == 200
    status, _, body = get(port, "/api/v1/sessions/s-1/steps?turn_id=t-2")
    assert status == 200
    steps = json.loads(body)["steps"]
    assert steps[0]["status"] == "partial"
    assert steps[0]["error_code"] == "phase_partial"
    assert steps[1]["kind"] == "user_input"
    assert steps[1]["message_id"] == "m1"
    assert FakeRuntime.seen[-1][0].endswith("/api/v1/sessions/s-1/steps?turn_id=t-2")

    status, _, body = get(port, "/api/v1/agents")
    assert status == 200
    assert json.loads(body)["agents"][0]["agent_id"] == "ag-1"

    status, _, body = post(port, "/api/v1/sessions", {"role": "role-dev", "cwd": "/new"})
    assert status == 201
    assert json.loads(body)["id"] == "s-2"
    status, _, body = post(port, "/api/v1/sessions/s-1/messages", {"text": "hello"})
    assert status == 200
    assert json.loads(body)["agent_turn"]["text"] == "echo: hello"
    assert FakeRuntime.posts[-1] == {
        "path": "/api/v1/sessions/s-1/messages",
        "body": {"text": "hello"},
    }


def test_runtime_approval_flow(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = post(port, "/api/v1/sessions", {"role": "role-approval", "cwd": "/work"})
    assert status == 409
    blocked = json.loads(body)
    assert blocked["code"] == "approval_required"
    assert blocked["approval_id"] == "approval_1"

    status, _, body = get(port, "/api/v1/approvals/approval_1")
    assert status == 200
    assert json.loads(body)["tool_name"] == "workspace.write"

    status, _, body = get(port, "/api/v1/approvals")
    assert status == 200
    listed = json.loads(body)["approvals"]
    assert [item["id"] for item in listed] == ["approval_1", "approval_denied"]

    status, _, body = post(
        port,
        "/api/v1/approvals/approval_denied/deny",
        {"reason": "no"},
    )
    assert status == 200
    assert json.loads(body)["reason"] == "no"

    status, _, body = post(port, "/api/v1/approvals/approval_conflict/approve", {})
    assert status == 409
    assert json.loads(body)["code"] == "approval_already_decided"

    status, _, body = post(port, "/api/v1/approvals/approval_1/approve", {})
    assert status == 200
    assert json.loads(body)["status"] == "approved"

    status, _, body = post(
        port,
        "/api/v1/sessions",
        {"role": "role-approval", "cwd": "/work", "approval_id": "approval_1"},
    )
    assert status == 201
    assert json.loads(body)["id"] == "s-2"


def test_runtime_stream_and_events_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(
            "POST",
            "/api/v1/sessions/s-1/messages/stream",
            body=json.dumps({"text": "hello"}),
            headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        )
        response = connection.getresponse()
        assert response.status == 200
        assert (response.getheader("Content-Type") or "").startswith("text/event-stream")
        body = response.read().decode()
    finally:
        connection.close()
    assert "event: message.start" in body
    assert "event: message.done" in body
    assert "message.delta" in body
    assert "message.tool_call" in body
    assert "message.tool_result" in body
    assert "blob_ref" in body
    assert "description_source" in body
    assert "partial" in body
    assert "error_code" in body
    assert "message.user_input" in body

    status, headers, events_body = get(port, "/api/v1/events")
    assert status == 200
    assert headers["X-Hellen-Api"] == "1"
    assert b"event: approval.created" in events_body
    assert b"event: session.user_input.queued" in events_body
    assert b"event: session.participant.invocation.queued" in events_body
    assert b"event: session.compaction.created" in events_body
    assert b"event: session.note.created" in events_body
    assert b"event: archive.card.updated" in events_body


def test_roles_line_and_range_summaries(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = get(port, "/api/v1/roles")
    assert status == 200
    assert json.loads(body)["roles"][0]["id"] == "role-dev"

    status, _, body = post(port, "/api/v1/sessions/s-1/line", {"tip": "t-1"})
    assert status == 200
    assert json.loads(body)["tip"] == "t-1"

    status, _, body = get(port, "/api/v1/sessions/s-1/range-summaries")
    assert status == 200
    assert json.loads(body)["summaries"] == []

    status, _, body = post(
        port,
        "/api/v1/sessions/s-1/range-summaries",
        {"turns": ["t-1", "t-2"], "ratio": 0.5},
    )
    assert status == 200
    assert json.loads(body)["summary"]["id"] == "sum-1"


def test_roles_editor_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = post(
        port,
        "/api/v1/roles",
        {"id": "role-dev", "model": "echo", "tools": ["echo"]},
    )
    assert status == 201
    assert json.loads(body)["id"] == "role-dev"

    status, _, body = post(
        port,
        "/api/v1/roles",
        {"id": "role-denied", "model": "echo"},
    )
    assert status == 403
    assert json.loads(body)["code"] == "forbidden"

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/roles/role-dev",
        data=json.dumps({"id": "role-dev", "model": "echo-2"}).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="PUT",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        updated = json.load(response)
    assert updated["model"] == "echo-2"


def test_model_settings_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, headers, body = get(port, "/api/v1/model-settings")
    assert status == 200
    assert headers["X-Hellen-Api"] == "1"
    payload = json.loads(body)
    assert payload["restart_required"] is True
    assert payload["api_key_set"] is True
    assert payload["description_model"] == "desc/desc-1"
    assert payload["description_max_chars"] == 80
    assert payload["description_timeout"] == 2.5
    assert payload["description_configured"] is True
    assert payload["dyn_summary_model"] == "summary/summary-1"
    assert payload["dyn_summary_max_chars"] == 800
    assert payload["dyn_summary_timeout"] == 30
    assert payload["dyn_summary_configured"] is True
    assert payload["tool_max_result_tokens"] == 4000
    assert "api_key" not in payload
    assert FakeRuntime.auth[-1] == "Bearer secret"

    # PUT is the actual model-settings method.
    request = Request(
        f"http://127.0.0.1:{port}/api/v1/model-settings",
        data=json.dumps(
            {
                "model": "m3",
                "description_model": "desc/desc-2",
                "description_max_chars": 64,
                "description_timeout": 1.5,
                "dyn_summary_model": "summary/summary-2",
                "dyn_summary_max_chars": 640,
                "dyn_summary_timeout": 20,
                "tool_max_result_tokens": 1200,
            }
        ).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="PUT",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        updated = json.load(response)
    assert updated["model"] == "m3"
    assert updated["description_model"] == "desc/desc-2"
    assert updated["description_max_chars"] == 64
    assert updated["description_timeout"] == 1.5
    assert updated["description_configured"] is True
    assert updated["dyn_summary_model"] == "summary/summary-2"
    assert updated["dyn_summary_max_chars"] == 640
    assert updated["dyn_summary_timeout"] == 20
    assert updated["dyn_summary_configured"] is True
    assert updated["tool_max_result_tokens"] == 1200


def test_blob_upload_download_and_message_attachments(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = post(
        port,
        "/api/v1/blobs",
        {"media_type": "image/png", "data_base64": "aGk="},
    )
    assert status == 201
    uploaded = json.loads(body)
    assert uploaded["sha256"] == "a" * 64
    assert uploaded["media_type"] == "image/png"

    status, headers, body = get(port, "/api/v1/blobs/" + "a" * 64)
    assert status == 200
    assert headers["Content-Type"] == "image/png"
    assert body == b"fake-png"

    status, _, body = post(
        port,
        "/api/v1/blobs",
        {"media_type": "too/large", "data_base64": "aGk="},
    )
    assert status == 413
    assert json.loads(body)["code"] == "blob_too_large"

    status, _, body = post(
        port,
        "/api/v1/sessions/s-1/messages",
        {
            "text": "with image",
            "attachments": [{"sha256": uploaded["sha256"], "media_type": "image/png", "size": 2}],
        },
    )
    assert status == 200
    assert FakeRuntime.posts[-1]["body"]["attachments"][0]["sha256"] == uploaded["sha256"]


def test_inbox_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = get(port, "/api/v1/sessions/s-1/invocations")
    assert status == 200
    invocations = json.loads(body)["invocations"]
    assert invocations[0]["invocation_id"] == "inv-1"
    assert invocations[0]["from_participant_id"] == "alice"
    assert invocations[0]["target_participant_id"] == "bob"
    assert invocations[0]["hop"] == 1
    assert invocations[0]["exchange_id"] == "ex-1"

    status, _, body = get(port, "/api/v1/sessions/s-1/participants")
    assert status == 200
    participants = json.loads(body)["participants"]
    assert [item["participant_id"] for item in participants] == ["user", "alice", "bob"]
    assert participants[2]["status"] == "disabled"

    status, _, body = get(port, "/api/v1/sessions/s-1/history")
    assert status == 200
    turns = json.loads(body)["turns"]
    assert turns[0]["sender_participant_id"] == "user"
    assert turns[0]["target_participant_id"] == "alice"
    assert turns[1]["status"] == "partial"
    assert turns[1]["finish_reason"] == "max_output"
    assert turns[1]["error_code"] == "limit"

    status, _, body = get(port, "/api/v1/sessions/s-1/inbox?status=queued")
    assert status == 200
    assert json.loads(body)["items"][0]["message_id"] == "m1"

    status, _, body = post(
        port,
        "/api/v1/sessions/s-1/inbox",
        {"message_id": "m2", "text": "queue me"},
    )
    assert status == 201
    assert json.loads(body)["status"] == "queued"

    status, _, body = post(port, "/api/v1/sessions/s-1/inbox/m1/cancel", {})
    assert status == 200
    assert json.loads(body)["status"] == "cancelled"


def test_compactions_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = get(port, "/api/v1/sessions/s-1/compactions")
    assert status == 200
    compactions = json.loads(body)["compactions"]
    assert compactions[0]["owner"] == "shared"
    assert compactions[0]["sealed"] is True
    assert compactions[0]["turn_ids"] == ["t-1", "t-2"]
    assert compactions[0]["tip"] == "t-2"
    assert compactions[0]["source_hash"] == "sha256:abc"

    status, _, body = post(
        port,
        "/api/v1/sessions/s-1/compactions",
        {"text": "new summary", "prefix": 1, "owner": "shared"},
    )
    assert status == 201
    created = json.loads(body)
    assert created["id"] == "cmp-2"
    assert created["text"] == "new summary"

    status, _, body = post(port, "/api/v1/sessions/s-1/compactions", {"text": " "})
    assert status == 400
    assert json.loads(body)["code"] == "bad_request"


def test_shell_jobs_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = get(port, "/api/v1/sessions/s-1/shell-jobs?status=completed&owner=shared")
    assert status == 200
    jobs = json.loads(body)["jobs"]
    assert jobs[0]["id"] == "job-1"
    assert jobs[0]["status"] == "completed"
    assert jobs[0]["command"] == "echo hi"
    assert jobs[0]["cwd"] == "/work"
    assert jobs[0]["exit_code"] == 0
    assert jobs[0]["truncated"] is False

    status, _, body = get(
        port,
        "/api/v1/sessions/s-1/shell-jobs/job-1/output?offset=0&limit=4",
    )
    assert status == 200
    output = json.loads(body)
    assert output["stdout"] == "job-output\n"
    assert output["stderr"] == "job-err\n"
    assert output["truncated"] is True

    status, _, body = post(port, "/api/v1/sessions/s-1/shell-jobs/job-1/kill", {})
    assert status == 200
    assert json.loads(body)["status"] == "killed"

    status, _, body = post(port, "/api/v1/sessions/s-1/shell-jobs/job-2/kill", {})
    assert status == 409
    assert json.loads(body)["code"] == "shell_job_not_running"


def test_archives_catalog_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = get(
        port,
        "/api/v1/archives?owner=alice&status=active&favorite=true&title=Alpha&sort_by=title&order=asc&limit=20&offset=0",
    )
    assert status == 200
    archives = json.loads(body)["archives"]
    assert archives[0]["archive_id"] == "arc-1"
    assert archives[0]["title"] == "Alpha archive"
    assert archives[0]["type_id"] == "hellen.session"
    assert archives[0]["favorite"] is True
    assert archives[0]["object_count"] == 3
    assert archives[0]["storage_bytes"] == 2048

    status, _, body = get(
        port,
        "/api/v1/archives/arc-1/entities?kind=session&q=needle&include_deleted=true&limit=10&offset=0",
    )
    assert status == 200
    scoped = json.loads(body)
    assert scoped["archive_id"] == "arc-1"
    assert scoped["entities"][0]["archive_id"] == "arc-1"
    assert scoped["include_deleted"] is True
    assert FakeRuntime.seen[-1][0].endswith(
        "/api/v1/archives/arc-1/entities?kind=session&q=needle&include_deleted=true&limit=10&offset=0"
    )

    status, _, body = get(port, "/api/v1/archives/arc-1")
    assert status == 200
    assert json.loads(body)["rev"] == 2

    status, _, body = post(
        port,
        "/api/v1/archives",
        {
            "archive_id": "arc-2",
            "title": "Beta",
            "primary_type_id": "acme.notes",
            "owner": "bob",
            "tags": ["x"],
        },
    )
    assert status == 201
    assert json.loads(body)["archive_id"] == "arc-2"

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/archives/arc-1",
        data=json.dumps({"expected_rev": 2, "title": "Renamed"}).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="PATCH",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        updated = json.load(response)
    assert updated["title"] == "Renamed"
    assert updated["rev"] == 3

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/archives/arc-1/stats",
        data=json.dumps({"expected_rev": 3, "object_count": 7, "storage_bytes": 4096}).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="PATCH",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        stats = json.load(response)
    assert stats["object_count"] == 7
    assert stats["storage_bytes"] == 4096

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/archives/arc-1",
        data=json.dumps({"expected_rev": 3}).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="DELETE",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        deleted = json.load(response)
    assert deleted["status"] == "deleted"

    status, _, body = post(
        port,
        "/api/v1/archives/arc-1/entities/scoped-deleted/restore",
        {"expected_rev": 3},
    )
    assert status == 200
    restored_entity = json.loads(body)
    assert restored_entity["id"] == "scoped-deleted"
    assert restored_entity["archive_id"] == "arc-1"
    assert restored_entity["deleted"] is False

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/archives/arc-1/entities/scoped-1",
        data=json.dumps({"expected_rev": 1}).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="DELETE",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        deleted_entity = json.load(response)
    assert deleted_entity["id"] == "scoped-1"
    assert deleted_entity["deleted"] is True
    assert deleted_entity["entity"]["archive_id"] == "arc-1"

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/archives/arc-1/entities/scoped-ref",
        data=json.dumps({"expected_rev": 1}).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="DELETE",
    )
    with pytest.raises(HTTPError) as exc:
        urlopen(request, timeout=5)
    assert exc.value.code == 409
    conflict = json.loads(exc.value.read().decode("utf-8"))
    assert conflict["code"] == "reference_in_use"

    status, _, body = post(
        port,
        "/api/v1/archives/arc-1/stats/refresh",
        {"expected_rev": 4},
    )
    assert status == 200
    refreshed = json.loads(body)
    assert refreshed["archive_id"] == "arc-1"
    assert refreshed["object_count"] == 9
    assert refreshed["storage_bytes"] == 5000
    assert refreshed["rev"] == 5

    status, _, body = get(port, "/api/v1/archives/arc-1/export")
    assert status == 200
    exported = json.loads(body)
    assert exported["format"] == "hellen.archive.bundle"
    assert exported["archive_id"] == "arc-1"
    assert exported["entities"][0]["id"] == "scoped-1"

    status, _, body = post(
        port,
        "/api/v1/archives/import",
        {"bundle": exported, "target_archive_id": "arc-imported"},
    )
    assert status == 201
    imported = json.loads(body)
    assert imported["target_archive_id"] == "arc-imported"
    assert imported["entity_count"] == 1

    status, _, body = post(
        port,
        "/api/v1/archives/import",
        {"bundle": exported, "target_archive_id": "busy"},
    )
    assert status == 409
    assert json.loads(body)["code"] == "archive_not_empty"

    status, _, body = post(
        port,
        "/api/v1/archives/arc-1/similar",
        {"entity_id": "scoped-1", "k": 10, "exclude_source": True},
    )
    assert status == 200
    similar = json.loads(body)
    assert similar["archive_id"] == "arc-1"
    assert similar["hits"][0] == {"id": "scoped-1", "archive_id": "arc-1", "score": 0.8}
    assert similar["hits"][1]["archive_id"] == "arc-1"

    status, _, body = post(
        port,
        "/api/v1/archives/arc-no-embedding/similar",
        {"entity_id": "scoped-1"},
    )
    assert status == 409
    assert json.loads(body)["code"] == "embedding_missing"

    status, _, body = post(
        port,
        "/api/v1/archives/arc-empty/stats/refresh",
        {},
    )
    assert status == 409
    assert json.loads(body)["code"] == "archive_empty"

    status, _, body = post(
        port,
        "/api/v1/archives/arc-1/restore",
        {"expected_rev": 4},
    )
    assert status == 200
    assert json.loads(body)["status"] == "active"


def test_notes_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = get(port, "/api/v1/sessions/s-1/notes?owner=shared&active_only=1")
    assert status == 200
    notes = json.loads(body)["notes"]
    assert notes[0]["id"] == "note-1"
    assert notes[0]["author"] == "user"
    assert notes[0]["visibility"] == "shared"

    status, _, body = post(
        port,
        "/api/v1/sessions/s-1/notes",
        {"text": "new note", "author": "agent", "owner": "shared"},
    )
    assert status == 201
    assert json.loads(body)["note"]["author"] == "agent"

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/sessions/s-1/notes/note-1?owner=shared",
        data=json.dumps({"text": "edited"}).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="PATCH",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        updated = json.load(response)
    assert updated["text"] == "edited"

    status, _, body = post(
        port,
        "/api/v1/sessions/s-1/notes/note-1/revise",
        {"text": "revised", "author": "agent", "owner": "shared"},
    )
    assert status == 201
    assert json.loads(body)["supersedes"] == "note-1"


def test_workspace_proxy(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]

    status, _, body = get(port, "/api/v1/sessions/s-1/workspace")
    assert status == 200
    listed = json.loads(body)
    assert listed["session_id"] == "s-1"
    assert listed["root"] == "/work"
    assert listed["path"] == "."
    assert listed["entries"][0]["name"] == "notes.txt"
    assert listed["entries"][2]["type"] == "symlink"
    assert listed["entries"][2]["readable"] is False

    status, _, body = get(port, "/api/v1/sessions/s-1/workspace?path=subdir")
    assert status == 200
    sub = json.loads(body)
    assert sub["path"] == "subdir"
    assert [entry["name"] for entry in sub["entries"]] == ["notes.txt"]

    status, _, body = get(
        port,
        "/api/v1/sessions/s-1/workspace/file?path=notes.txt",
    )
    assert status == 200
    file_payload = json.loads(body)
    assert file_payload["path"] == "notes.txt"
    assert file_payload["encoding"] == "utf-8"
    assert file_payload["sha256"] == "b" * 64
    assert file_payload["content"] == "Hello\nмир\n"
    assert file_payload["text"] == "Hello\nмир\n"

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/sessions/s-1/workspace/file?path=notes.txt",
        data=json.dumps({"content": "updated", "expected_sha256": "b" * 64}).encode(),
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="PUT",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        written = json.load(response)
    assert written["path"] == "notes.txt"
    assert written["sha256"] == "c" * 64
    assert written["created"] is False

    request = Request(
        f"http://127.0.0.1:{port}/api/v1/sessions/s-1/workspace/file?path=old.txt",
        data=b"{}",
        headers={"Content-Type": "application/json", "X-Hellen-Api": "1"},
        method="DELETE",
    )
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        deleted = json.load(response)
    assert deleted["path"] == "old.txt"
    assert deleted["deleted"] is True

    status, _, body = post(
        port,
        "/api/v1/sessions/s-1/workspace/move",
        {"source_path": "old.txt", "destination_path": "new.txt"},
    )
    assert status == 200
    moved = json.loads(body)
    assert moved["source_path"] == "old.txt"
    assert moved["destination_path"] == "new.txt"

    status, _, body = post(
        port,
        "/api/v1/sessions/s-1/workspace/move",
        {"source_path": "old.txt", "destination_path": "exists.txt"},
    )
    assert status == 409
    assert json.loads(body)["code"] == "destination_exists"


def test_readonly_and_unknown(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("POST", "/api/v1/entities", body=b"{}")
        response = connection.getresponse()
        assert response.status == 405
        assert json.loads(response.read())["code"] == "readonly"
    finally:
        connection.close()

    status, _, _ = get(port, "/api/v1/missing")
    assert status == 404


def test_static_traversal_is_rejected(ui: Any) -> None:
    server, _ = ui
    port = server.server_address[1]
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("GET", "/static/../pyproject.toml")
        response = connection.getresponse()
        assert response.status == 404
        response.read()
    finally:
        connection.close()
