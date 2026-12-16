"""tau/gamma: статический бандл — панели, API-контракт, readonly."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

STATIC = Path(__file__).resolve().parents[2] / "hellen_ui" / "static"


def read(name: str) -> str:
    return (STATIC / name).read_text(encoding="utf-8")


def test_index_has_both_panels() -> None:
    index = read("index.html")
    assert 'id="archive-panel"' in index
    assert 'id="agent-panel"' in index
    assert "/static/app.js" in index
    assert "http://" not in index and "https://" not in index


def test_panel_contract_and_readonly() -> None:
    panels = read("panels.js")
    assert "export class Panel" in panels
    assert "export class ArchivePanel extends Panel" in panels
    assert "export class AgentPanel extends Panel" in panels
    assert "readonly" in panels
    assert "streamAgentMessage" in panels
    assert "streamAgentMessage" in read("api.js")
    assert "messages/stream" in read("api.js")
    assert "createAgentSession" in read("api.js")
    assert "createAgentSession" in panels
    assert "agent-create" in panels
    assert "agent-approval" in panels
    assert "event.usage" in panels
    assert "approveAgentApproval" in panels
    assert "approveAgentApproval" in read("api.js")
    assert "/api/v1/sessions" in read("api.js")
    assert "X-Hellen-Api" in read("api.js")
    assert "/runtime/api/v1" not in read("api.js")
    assert "X-Agent-Api" not in read("api.js")


def test_api_client_declares_version() -> None:
    api = read("api.js")
    assert "X-Hellen-Api" in api
    assert "X-Agora-Api" not in api
    assert "/api/v1/entities" in api
    assert "/api/v1/capabilities" in api
    assert "subscribeRuntimeEvents" in api
    assert "fetch(" in api
    assert "EventSource" in api


def test_line_and_range_summary_controls() -> None:
    panels = read("panels.js")
    api = read("api.js")
    assert "getAgentLine" in panels and "getAgentLine" in api
    assert "setAgentLineTip" in panels and "setAgentLineTip" in api
    assert "createAgentRangeSummary" in panels and "createAgentRangeSummary" in api
    assert "listAgentRangeSummaries" in panels
    assert "range-summaries" in api
    assert "agent-range-tools" in panels
    assert "summarizeSelection" in panels
    assert "agent-context" in panels
    assert "getAgentRead" in api
    assert "getAgentSteps" in api
    assert "/api/v1/roles" in api
    assert "listAgentRoles" in panels
    assert "tool_call" in api
    assert "tool_result" in api
    assert "tool_call" in panels
    assert "tool_result" in panels
    assert "toolRows" in panels
    assert "agent.created" in panels
    assert "agent.status" in panels
    assert "agent.result" in panels
    assert "session.created" in panels
    assert "session.message_sent" in panels
    assert "approval.created" in panels
    assert "approval.decided" in panels
    assert "updateAgent" in panels
    assert "listAgents" in panels
    assert "/api/v1/agents" in api
    assert "stepsByTurn" in panels
    assert "toolStepsElement" in panels
    assert "getAgentSteps" in panels
    assert "scheduleSessionsReload" in panels
    assert "scheduleTurnsReload" in panels
    assert "scheduleReload" in panels
    assert "debounce" in api and "debounce" in panels
    assert "getAgentApproval" in api
    assert "approvalMetaLines" in api and "approvalDecisionLine" in api
    assert "loadApprovalDetails" in panels
    assert "tool_name" in panels
    assert "tool_call_id" in panels
    assert "input_hash" in panels
    assert "decided_by" in panels
    assert "reason" in api
    assert "createRole" in api and "updateRole" in api
    assert "createRole" in panels and "updateRole" in panels
    assert "role-editor" in panels
    assert "role-editor-select" in panels
    assert "role-form" in panels
    assert "role-id" in panels
    assert "role-model" in panels
    assert "role-tools" in panels
    assert "role-max-depth" in panels
    assert "role-interrupt" in panels
    assert "role-budget-turns" in panels
    assert "role-budget-tokens" in panels
    assert "role-persona" in panels
    assert "role-cwd" in panels
    assert "role-version" in panels
    assert "role-extends" in panels
    assert "roleErrorText" in panels
    assert "problem?.status === 403" in panels
    assert "getModelSettings" in api and "updateModelSettings" in api
    assert "model-settings" in panels
    assert "model-settings-form" in panels
    assert "model-url" in panels
    assert "model-name" in panels
    assert "model-api-key" in panels
    assert "model-api-key-clear" in panels
    assert "model-timeout" in panels
    assert "model-context-window" in panels
    assert "model-max-output" in panels
    assert "model-tokenizer" in panels
    assert "model-tools" in panels
    assert "model-settings-status" in panels
    assert "restart_required" in panels
    assert "api_key_set" in panels
    assert "modelErrorText" in panels
    assert "uploadBlob" in api and "uploadBlob" in panels
    assert "blobUrl" in api and "blobUrl" in panels
    assert "agent-file" in panels
    assert "agent-attachments" in panels
    assert "pendingAttachments" in panels
    assert "MAX_ATTACHMENT_BYTES" in panels
    assert "attachmentErrorText" in panels
    assert "clearAttachments" in panels
    assert "attachments" in api and "attachments" in panels
    assert "blob_too_large" in panels
    assert "extractImageRefs" in panels
    assert "imageRefsElement" in panels
    assert "appendImageRefs" in panels
    assert "tool-images" in panels
    assert "blob://" in panels
    assert "message.tool_result" in api
    assert "archivePanel.handleRuntimeEvent" in read("app.js")


def test_chat_first_shell_and_click_guard() -> None:
    index = read("index.html")
    app = read("app.js")
    panels = read("panels.js")
    assert 'data-view="chat"' in index
    assert 'data-view="archive"' in index
    assert "switchView" in app
    assert 'entity.kind !== "session"' in app
    assert "chatView.hidden" in app
    assert "this.selecting" in panels
    assert "problem?.status === 429" in panels
    assert "Слишком много запросов" in panels


def test_js_sse_tests() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    result = subprocess.run(
        [node, "--test", str(Path(__file__).with_name("test_sse.mjs"))],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
