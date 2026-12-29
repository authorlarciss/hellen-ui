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


def test_three_mode_shell_matrix() -> None:
    index = read("index.html")
    css = read("style.css")
    app = read("app.js")
    # матрица: brand | modes, rail per-mode, три режима и настройки вне режимов
    assert 'class="brandcell"' in index
    assert 'class="mode-header"' in index
    for mode in ("agent", "archive", "editor"):
        assert f'data-mode="{mode}"' in index
    assert 'data-mode="settings"' not in index
    assert 'id="rail-agent"' in index
    assert 'id="rail-archive"' in index
    assert 'id="rail-editor"' in index
    assert 'id="chat-screen"' in index
    assert 'id="archive-screen"' in index
    assert 'id="editor-screen"' in index
    assert 'id="settings-screen"' in index
    assert 'id="settings-link"' in index
    assert "data-view=" not in index
    assert "README" not in index
    # переключение режимов и рейла в оболочке
    assert "function setMode" in app
    assert "SCREENS" in app and "RAILS" in app
    assert "archivePanel.load" in app
    assert "agentPanel.startSetup" in app
    # дизайн-система: токены и сетка матрицы
    assert "--rail-w" in css and "--params-w" in css
    assert ".brandcell" in css and ".mode-header" in css
    assert ".session-panel" in css and ".params" in css


def test_prototype_shell_matrix() -> None:
    index = read("index.html")
    css = read("style.css")
    app = read("app.js")
    panels = read("panels.js")

    # 3 колонки: rail | main | session-panel; 3 ряда: header / content / settings
    assert "grid-template-columns: var(--rail-w) minmax(0, 1fr) var(--params-w);" in css
    assert "grid-template-rows: var(--header-h) minmax(0, 1fr) auto;" in css
    assert ".brandcell {" in css and "grid-area: 1 / 1 / 2 / 2;" in css
    assert "grid-area: 1 / 2 / 2 / 3;" in css
    assert "grid-template-columns: repeat(3, minmax(0, 1fr));" in css
    assert "grid-area: 2 / 2 / 4 / 3;" in css
    assert "grid-area: 1 / 3 / 4 / 4;" in css
    assert "grid-area: 2 / 1 / 3 / 2;" in css
    assert "grid-area: 3 / 1 / 4 / 2;" in css

    # разметка: brandcell, 3 вкладки, session-panel отдельным столбцом, settings-cell
    assert '<body class="agent-mode">' in index
    assert 'id="agent-mode-label"' in index
    assert 'id="session-panel"' in index
    assert 'class="session-head"' in index
    assert "<h3>Параметры</h3>" in index
    assert 'id="session-body"' in index
    assert 'class="settings-cell"' in index
    assert index.index("</main>") < index.index('id="session-panel"')
    assert index.index('id="session-panel"') < index.index('class="settings-cell"')
    assert index.index('id="settings-link"') > index.index('class="settings-cell"')
    assert index.index('id="status"') > index.index('class="settings-cell"')
    # настройки больше не в шапке
    assert 'class="mode-side"' not in index
    assert 'class="mode-tabs"' not in index
    # chat-head и переключатель параметров убраны
    assert "chat-head" not in index
    assert "chat-head" not in panels
    assert "params-btn" not in panels
    assert "params-closed" not in panels and "params-closed" not in css
    assert "chat-body" not in css and "chat-body" not in panels

    # все режимы сохраняют grid rail | main | session-panel; скрывается только composer
    assert "body:not(.agent-mode) .composer-wrap { display: none; }" in css
    assert "body:not(.agent-mode) .session-panel," not in css
    assert "body:not(.agent-mode) .mode-header { grid-area: 1 / 2 / 2 / 4; }" not in css
    assert "body:not(.agent-mode) .main { grid-area: 2 / 2 / 4 / 4; }" not in css
    assert "body.archive-mode .mode-only.archive-only" in css
    assert "body.editor-mode .mode-only.editor-only" in css
    assert "body:not(.agent-mode) .params > .params-section:not(.mode-only)" in css
    assert 'document.body.classList.toggle("agent-mode", mode === "agent")' in app
    assert 'document.body.classList.toggle("archive-mode", mode === "archive")' in app
    assert 'document.body.classList.toggle("editor-mode", mode === "editor")' in app
    assert 'document.body.classList.toggle("settings-mode", mode === "settings")' in app
    assert 'id="archive-context-section"' in panels
    assert 'id="archive-context"' in panels
    assert 'id="editor-context-section"' in panels
    assert 'id="editor-context"' in panels
    assert 'id="settings-context-section"' in panels
    assert "renderContextPanel" in panels

    # заголовок чата — динамический title вкладки режима
    assert "renderHead" in panels and "#agent-mode-label" in panels
    assert "Агент: " in panels
    # все params-секции на месте: profile / profile-session / model / context / agents / approval
    for section in (
        'id="session-profile-section"',
        'id="session-profile-params"',
        'id="session-model-section"',
        'id="session-model-params"',
        'id="agent-context"',
        'id="agent-agents"',
        'id="agent-approval"',
        "Контекст и память",
        "Профиль сессии",
        "Модель",
    ):
        assert section in panels
    # сессии примонтированы к колонке параметров, а не внутрь чата
    assert "panelRoot" in panels
    assert 'document.querySelector("#session-body")' in panels
    assert "session: {" in app
    assert "body.archive-mode .mode-only.archive-only" in css


def test_no_fake_window_chrome() -> None:
    index = read("index.html")
    css = read("style.css")
    app = read("app.js")
    for forbidden in ("titlebar", "window-controls", "-webkit-app-region", "app-region"):
        assert forbidden not in index
        assert forbidden not in css
        assert forbidden not in app
    assert "modal" not in index
    assert ".modal" not in css


def test_no_prototype_mock_data() -> None:
    index = read("index.html")
    app = read("app.js")
    panels = read("panels.js")
    for mock in ("Разговор 1", "role-assistant", "branchIndex", "variants"):
        assert mock not in index
        assert mock not in app
        assert mock not in panels
    # настройки нового разговора — форма в ленте, а не модал
    assert "setup-panel" in panels
    assert "renderSetup" in panels
    assert "createSessionFromForm" in panels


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
    assert "description_configured" in panels
    assert "model-description-model" in panels
    assert "model-description-max-chars" in panels
    assert "model-description-timeout" in panels
    assert "model-description-state" in panels
    assert "model-cost-warning" in panels
    assert "renderDescriptionState" in panels
    assert "description_model" in panels
    assert "dyn_summary_configured" in panels
    assert "dyn_summary_model" in panels
    assert "dyn_summary_max_chars" in panels
    assert "dyn_summary_timeout" in panels
    assert "model-dyn-summary-model" in panels
    assert "model-dyn-summary-max-chars" in panels
    assert "model-dyn-summary-timeout" in panels
    assert "model-dyn-summary-state" in panels
    assert "renderDynSummaryState" in panels
    assert "tool_max_result_tokens" in panels
    assert "model-tool-max-result-tokens" in panels
    assert "model-tool-max-result-state" in panels
    assert "renderToolMaxResultState" in panels
    assert "parseToolMaxResultTokens" in panels
    assert "toolMaxResultTokensSupported" in panels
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
    assert "effectiveSessionProfile" in panels
    assert "findModelMetadata" in panels
    assert "formatModelTools" in panels
    assert "session-profile" in panels
    assert "session-profile-params" in panels
    assert "session-profile-source" in panels
    assert "Лимит контекста" in panels
    assert "Область workspace" in panels
    assert "Архитектура" in panels
    assert "Vision" in panels
    assert "Tools модели" in panels
    assert "setCapabilities" in panels
    assert "agentPanel.setCapabilities" in read("app.js")
    assert "approvals-list" in panels
    assert "approval-detail" in panels
    assert "approvals-refresh" in panels
    assert "approval-approve" in panels
    assert "approval-deny" in panels
    assert "loadApprovals" in panels
    assert "selectApproval" in panels
    assert "approveQueueApproval" in panels
    assert "denyQueueApproval" in panels
    assert "approvalErrorMessage" in api
    assert "denyAgentApproval" in panels
    assert "dedupeApprovals" in panels
    assert "scheduleApprovalsReload" in panels
    assert "approvalDetailSeq" in panels
    assert "approvalsLoadSeq" in panels
    assert "approvalLimit" in panels
    assert "approvals-more" in panels
    assert "clearApprovalReason" in panels
    assert "queueSessionInbox" in api and "queueSessionInbox" in panels
    assert "listSessionInbox" in api and "listSessionInbox" in panels
    assert "cancelSessionInbox" in api and "cancelSessionInbox" in panels
    assert "message.user_input" in api
    assert "session.user_input.queued" in api
    assert "session.user_input.delivered" in api
    assert "session.user_input.cancelled" in api
    assert "agent-inbox" in panels
    assert "inbox-queue" in panels
    assert "user-input-step" in panels
    assert "user-input-status" in panels
    assert "queueUserMessage" in panels
    assert "cancelQueuedMessage" in panels
    assert "loadInbox" in panels
    assert "isUserInputStep" in panels
    assert "userInputStatusLabel" in panels
    assert "dedupeInboxItems" in panels
    assert "stepsElement" in panels
    assert "inbox-cancel" in read("style.css")
    assert "listSessionParticipants" in api and "listSessionParticipants" in panels
    assert "session-participants" in panels
    assert "participant-item" in panels
    assert "participant-status" in panels
    assert "participant-id" in panels
    assert "agent-mention" in panels
    assert "mentionPayload" in panels
    assert "participantDisplayName" in panels
    assert "normalizeParticipants" in panels
    assert "effectiveParticipants" in panels
    assert "message-target" in panels
    assert "message-sender-id" in panels
    assert "clearMention" in panels
    assert "status-disabled" in read("style.css")
    assert "mention-pick" in read("style.css")
    assert "listSessionInvocations" in api and "listSessionInvocations" in panels
    assert "session-invocations" in panels
    assert "invocation-item" in panels
    assert "invocation-path" in panels
    assert "invocation-status" in panels
    assert "invocation-error" in panels
    assert "invocation-link" in panels
    assert "message-invocation" in panels
    assert "loadInvocations" in panels
    assert "renderInvocations" in panels
    assert "invocationForTurn" in panels
    assert "session.participant.invocation.queued" in api
    assert "session.participant.invocation.started" in api
    assert "session.participant.invocation.completed" in api
    assert "session.participant.invocation.failed" in api
    assert "invocation-item" in read("style.css")
    assert "message-invocation" in read("style.css")
    assert "listSessionCompactions" in api and "listSessionCompactions" in panels
    assert "createSessionCompaction" in api and "createSessionCompaction" in panels
    assert "session-compactions" in panels
    assert "compaction-item" in panels
    assert "compaction-owner" in panels
    assert "compaction-status" in panels
    assert "compaction-sealed" in panels
    assert "compaction-coverage" in panels
    assert "compaction-tip" in panels
    assert "compaction-hash" in panels
    assert "compaction-created" in panels
    assert "compaction-form" in panels
    assert "compaction-text" in panels
    assert "compaction-prefix" in panels
    assert "loadCompactions" in panels
    assert "renderCompactions" in panels
    assert "createCompaction" in panels
    assert "compactionErrorMessage" in panels
    assert "parseCompactionPrefix" in panels
    assert "scheduleCompactionsReload" in panels
    assert "session.compaction.created" in api
    assert "compaction.created" in api
    assert "session.compaction_created" in api
    assert "listSessionNotes" in api and "listSessionNotes" in panels
    assert "createSessionNote" in api and "createSessionNote" in panels
    assert "updateSessionNote" in api and "updateSessionNote" in panels
    assert "reviseSessionNote" in api and "reviseSessionNote" in panels
    assert "session.note.created" in api
    assert "session.note.updated" in api
    assert "session.note.revised" in api
    assert "session-notes" in panels
    assert "note-create-form" in panels
    assert "note-editor" in panels
    assert "note-item" in panels
    assert "note-visibility" in panels
    assert "scheduleNotesReload" in panels
    assert "normalizeNotes" in panels
    assert "noteVisibilityLabel" in panels
    assert "noteErrorMessage" in panels
    assert "compaction-item" in read("style.css")
    assert "listSessionShellJobs" in api and "listSessionShellJobs" in panels
    assert "getSessionShellJobOutput" in api and "getSessionShellJobOutput" in panels
    assert "killSessionShellJob" in api and "killSessionShellJob" in panels
    assert "session-shell-jobs" in panels
    assert "shell-jobs-owner" in panels
    assert "shell-jobs-status" in panels
    assert "shell-jobs-refresh" in panels
    assert "shell-job-item" in panels
    assert "shell-job-output" in panels
    assert "shell-job-stdout" in panels
    assert "shell-job-stderr" in panels
    assert "shell-job-kill" in panels
    assert "shell-job-output-btn" in panels
    assert "loadShellJobs" in panels
    assert "renderShellJobs" in panels
    assert "loadShellJobOutput" in panels
    assert "killShellJob" in panels
    assert "renderShellJobOwnerOptions" in panels
    assert "normalizeShellJobs" in panels
    assert "shellJobErrorMessage" in panels
    assert "shell-job-output" in read("style.css")
    assert "normalizeTurnStatus" in panels
    assert "resolveTurnLifecycle" in panels
    assert "turnLifecycleElements" in panels
    assert "turn-status" in panels
    assert "turn-finish" in panels
    assert "turn-error-code" in panels
    assert "turn-status-partial" in read("style.css")
    assert "turn-status-failed" in read("style.css")
    assert "finish_reason" in panels
    assert "error_code" in panels
    assert "agent-approval" in panels
    assert "showApproval" in panels
    assert "resolveToolPresentation" in panels
    assert "resolveToolStatus" in panels
    assert "resolveToolErrorCode" in panels
    assert "truncateText" in panels
    assert "description_source" in panels
    assert "tool-primary" in panels
    assert "tool-source" in panels
    assert "source-${presentation.source}" in panels
    assert "source-agent" in read("style.css")
    assert "source-tool" in read("style.css")
    assert "source-generator" in read("style.css")
    assert "source-none" in read("style.css")
    assert "tool-payload" in panels
    assert "toolValueDetails" in panels
    assert "tool-status" in panels
    assert "tool-error-code" in panels
    assert "error_code" in panels
    assert "status-partial" in read("style.css")
    assert "status-unknown" in read("style.css")
    assert "status-error" in read("style.css")
    assert "archivePanel.handleRuntimeEvent" in read("app.js")


def test_chat_first_shell_and_click_guard() -> None:
    index = read("index.html")
    app = read("app.js")
    panels = read("panels.js")
    # чат — режим по умолчанию; архив отдельный режим
    assert 'data-mode="agent" class="active"' in index
    assert 'id="chat-screen" class="screen chat-screen"' in index
    assert 'id="archive-screen" class="screen archive-screen"' in index
    assert "setMode" in app
    assert 'mode === "agent"' in app
    # из архива чат открывает только session
    assert "isSessionKind" in app
    assert "onOpenSession" in app
    assert "isSessionKind" in panels
    assert 'value.endsWith(".session")' in panels
    assert "this.selecting" in panels
    assert "problem?.status === 429" in panels
    assert "Слишком много запросов" in panels
    # настройки не режим и не модал
    assert "settings-screen" in app
    assert "settings-link" in app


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


def test_stage_a_shell_wiring() -> None:
    panels = read("panels.js")
    app = read("app.js")
    assert "export class SettingsPanel extends Panel" in panels
    # чат: параметры в отдельной правой колонке, диапазон в ней же, composer в ленте
    for marker in (
        'id="agent-params"',
        'id="session-params"',
        'id="session-model-params"',
        'id="agent-approval"',
        'id="range-btn"',
        'id="context-pill"',
        'id="agent-messages"',
        'id="agent-agents"',
        "composer-footer",
        "composer-stats",
    ):
        assert marker in panels
    # форма нового разговора в ленте: реальные поля + честные placeholder-поля
    for marker in (
        "new-session-create",
        "agent-cwd",
        "new-project",
        "new-context",
        "cancel-setup",
        "setup-role-hints",
        "disabled",
    ):
        assert marker in panels
    assert "startSetup" in panels
    assert "cancelSetup" in panels
    assert "setupDraft" in panels
    assert "drafts" in panels
    # рейл сессий, без технических id в заголовке
    assert "renderSessions" in panels
    assert "sessionLabel" in panels
    assert "sessionMeta" in panels
    # параметры per chat и настройки вне режимов
    assert "renderParams" in panels
    assert "loadSessionDetail" in panels
    assert "getAgentSession" in panels
    assert "settingsPanel.setCapabilities" in app
    assert "onRolesChanged" in app and "onRolesChanged" in panels
    # архивные сущности: рейл-фильтры + карточки + инспектор
    assert "archive-filters" in panels
    assert "archive-detail" in panels
    assert "archive-card" in panels
    api_js = read("api.js")
    assert "listArchives" in api_js and "listArchives" in panels
    assert "getArchive" in api_js and "getArchive" in panels
    assert "createArchive" in api_js and "createArchive" in panels
    assert "updateArchive" in api_js and "updateArchive" in panels
    assert "deleteArchive" in api_js and "deleteArchive" in panels
    assert "restoreArchive" in api_js and "restoreArchive" in panels
    assert "updateArchiveStats" in api_js and "updateArchiveStats" in panels
    assert "archive-catalog-section" in panels
    assert "archive-catalog-card" in panels
    assert "archive-catalog-filters" in panels
    assert "archive-catalog-editor" in panels
    assert "archive-edit-form" in panels
    assert "archive-delete" in panels and "archive-restore" in panels
    assert "archive-stats-form" in panels
    assert "archive-stats-refresh" in panels
    assert "refreshArchiveStats" in api_js and "refreshArchiveStats" in panels
    assert "recalculateArchiveStats" in panels
    assert "similarArchiveEntities" in api_js and "similarArchiveEntities" in panels
    assert "normalizeSimilarHits" in panels
    assert "findSimilarObjects" in panels
    assert "renderSimilarResults" in panels
    assert "openSimilarHit" in panels
    assert "archive-similar-results" in panels
    assert "archive-similar-hit" in panels
    assert "embedding_missing" in panels
    assert "model_mismatch" in panels
    assert "archive-similar-results" in read("style.css")
    assert "exportArchive" in api_js and "exportArchive" in panels
    assert "importArchive" in api_js and "importArchive" in panels
    assert "exportSelectedArchive" in panels
    assert "importArchiveFromForm" in panels
    assert "archive-export" in panels
    assert "archive-import-form" in panels
    assert "archive-import-file" in panels
    assert "archive-import-target" in panels
    assert "createObjectURL" in panels
    assert "archive_not_empty" in panels
    assert "archive_bundle_error" in panels
    assert "getEntityGraph" in api_js and "getEntityGraph" in panels
    assert "loadEntityGraph" in panels
    assert "renderEntityGraph" in panels
    assert "openGraphEntity" in panels
    assert "archive-graph" in panels
    assert "archive-graph-ref" in panels
    assert "queryArchives" in api_js and "queryArchives" in panels
    assert "normalizeQueryItems" in panels
    assert "queryArchivesFromForm" in panels
    assert "archive-query-section" in panels
    assert "archive-query-form" in panels
    assert "archive-query-results" in panels
    assert "archive-query-hit" in panels
    assert "archive-query-section" in read("style.css")
    assert "Graph · parents:" in panels
    assert "archive-graph" in read("style.css")
    assert "archive_empty" in panels
    assert "expected_rev" in panels
    assert "normalizeArchives" in panels
    assert "archiveErrorMessage" in panels
    assert "formatBytes" in panels
    assert "archive-catalog-card" in read("style.css")
    assert "archive.card.created" in api_js
    assert "archive.card.updated" in api_js
    assert "archive.card.deleted" in api_js
    assert "archive.card.restored" in api_js
    assert "archive.card.stats_updated" in api_js
    assert "scheduleArchiveCatalogReload" in panels
    assert "reloadArchiveCatalogAndSelection" in panels
    assert "listArchiveEntities" in api_js and "listArchiveEntities" in panels
    assert "loadObjectList" in panels
    assert "deselectArchive" in panels
    assert "archive-deselect" in panels
    assert "archive-object-scope" in panels
    assert "archive-include-deleted" in panels
    assert "restoreArchiveEntity" in api_js and "restoreArchiveEntity" in panels
    assert "restoreObject" in panels
    assert "refreshDetailAfterRestore" in panels
    assert "archive-entity-restore" in panels
    assert "deleteArchiveEntity" in api_js and "deleteArchiveEntity" in panels
    assert "deleteObject" in panels
    assert "archive-entity-delete" in panels
    assert "reference_in_use" in panels
    assert "entity_conflict" in panels
    assert "archive-entity-delete" in read("style.css")
    assert "archive-card-wrap" in read("style.css")
    assert "archive-head-meta" in read("style.css")
    assert "listWorkspace" in api_js and "listWorkspace" in panels
    assert "readWorkspaceFile" in api_js and "readWorkspaceFile" in panels
    assert "export class EditorPanel extends Panel" in panels
    assert 'id="editor-panel"' in read("index.html")
    assert "editor-session" in panels
    assert "editor-workspace-list" in panels
    assert "editor-up" in panels
    assert "editor-file-content" in panels
    assert "editor-context" in panels
    assert "workspaceErrorMessage" in panels
    assert "normalizeWorkspaceEntries" in panels
    assert "symlink" in panels
    assert "readable:" in panels
    assert "writeWorkspaceFile" in api_js and "writeWorkspaceFile" in panels
    assert "saveWorkspaceFile" in panels
    assert "createWorkspaceFile" in panels
    assert "editor-save" in panels
    assert "editor-file-dirty" in panels
    assert "editor-new-name" in panels
    assert "editor-new-file" in panels
    assert "sha256_conflict" in panels
    assert "deleteWorkspaceFile" in api_js and "deleteWorkspaceFile" in panels
    assert "moveWorkspaceFile" in api_js and "moveWorkspaceFile" in panels
    assert "deleteSelectedWorkspaceEntry" in panels
    assert "renameSelectedWorkspaceEntry" in panels
    assert "selectedEntry" in panels
    assert "editor-rename-name" in panels
    assert "editor-rename" in panels
    assert "editor-delete-entry" in panels
    assert "destination_exists" in panels
    assert "renderEditorEntryActions" in panels
    assert "workspace-entry[aria-selected" in read("style.css")
    assert "editor-body" in read("style.css")
    assert "editor-file-content" in read("style.css")
    assert "applyFilters" in panels
    assert "replaceState" in panels
