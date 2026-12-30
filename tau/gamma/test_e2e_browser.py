"""Opt-in Firefox E2E via geckodriver WebDriver HTTP (stdlib only).

Runs only when geckodriver and Firefox are installed; otherwise skipped.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest

from tau.gamma.e2e_browser import GeckoDriver, find_firefox, find_geckodriver

GECKODRIVER = find_geckodriver()
FIREFOX = find_firefox()

pytestmark = pytest.mark.skipif(
    GECKODRIVER is None or FIREFOX is None,
    reason="geckodriver or firefox is not installed (set HELLEN_GECKODRIVER)",
)


@pytest.fixture(scope="module")
def browser() -> Iterator[GeckoDriver]:
    if GECKODRIVER is None or FIREFOX is None:
        pytest.skip("geckodriver or firefox is not installed")
    with GeckoDriver(GECKODRIVER, FIREFOX) as driver:
        yield driver


def _base_url(ui: Any) -> str:
    server, _ = ui
    return f"http://127.0.0.1:{server.server_address[1]}"


def _open_app(browser: GeckoDriver, ui: Any) -> None:
    browser.navigate(_base_url(ui) + "/")
    browser.wait_for(
        "window.__hellenAppReady === true && "
        "document.querySelector('#agent-messages') !== null && "
        "document.querySelector('#editor-panel .editor-head') !== null"
    )


def test_page_loads(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    browser.wait_for("document.readyState === 'complete'")
    title = browser.execute("return document.title;")
    assert title == "Hellen"
    browser.wait_for("document.querySelector('#archive-panel') !== null")


def test_archive_mode_catalog_and_scoped_entities(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    browser.execute(
        "const button = document.querySelector('[data-mode=\"archive\"]');"
        "if (!button) return false; button.click(); return true;"
    )
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    card_text = browser.execute(
        "return document.querySelector('.archive-catalog-card')?.textContent || '';"
    )
    assert "Alpha archive" in str(card_text)

    browser.execute(
        "const card = document.querySelector('.archive-catalog-card');"
        "if (!card) return false; card.click(); return true;"
    )
    browser.wait_for(
        "document.querySelector('#archive-object-scope')?.textContent?.includes('arc-1')"
    )
    browser.wait_for("document.querySelector('#archive-list')?.textContent?.includes('scoped-1')")


def test_editor_mode_workspace_list_and_read_file(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    browser.execute(
        "const button = document.querySelector('[data-mode=\"editor\"]');"
        "if (!button) return false; button.click(); return true;"
    )
    browser.wait_for("document.querySelector('#editor-session')?.options?.length > 0")
    browser.wait_for(
        "document.querySelectorAll('#editor-workspace-list .workspace-entry').length > 0"
    )
    clicked = browser.execute(
        "const rows = Array.from("
        "document.querySelectorAll('#editor-workspace-list .workspace-entry'));"
        "const row = rows.find((item) => item.dataset.entryName === 'notes.txt');"
        "if (!row) return false; row.click(); return true;"
    )
    assert clicked is True
    browser.wait_for("document.querySelector('#editor-file-content')?.value?.includes('Hello')")
    path = browser.execute("return document.querySelector('#editor-file-path')?.textContent || '';")
    assert "notes.txt" in str(path)


def _click_js(selector: str) -> str:
    return (
        "const node = document.querySelector(" + repr(selector) + ");"
        "if (!node) return false; node.click(); return true;"
    )


def test_mode_switching_keeps_right_panel_visible(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    for mode, screen_selector, context_selector in (
        ("archive", "#archive-catalog-section", "#archive-context-section"),
        ("editor", "#editor-panel", "#editor-context-section"),
        ("agent", "#agent-messages", "#agent-params"),
    ):
        clicked = browser.execute(
            "const button = document.querySelector("
            + repr(f'[data-mode="{mode}"]')
            + "); if (!button) return false; button.click(); return true;"
        )
        assert clicked is True
        browser.wait_for(
            "document.querySelector('#session-panel')?.getBoundingClientRect().width > 0 && "
            f"document.querySelector({repr(screen_selector)}) !== null && "
            f"document.querySelector({repr(context_selector)}) !== null && "
            f"getComputedStyle(document.querySelector({repr(context_selector)})).display !== 'none'"
        )


def test_archive_entity_detail_delete_restore_and_similar(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    assert browser.execute(_click_js(".archive-catalog-card")) is True
    browser.wait_for(
        "document.querySelector('#archive-object-scope')?.textContent?.includes('arc-1')"
    )
    browser.wait_for(
        "document.querySelector('.archive-card[data-entity-id=\"scoped-1\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-card[data-entity-id="scoped-1"]')) is True
    browser.wait_for(
        "document.querySelector('#archive-detail h3')?.textContent?.includes('scoped-1')"
    )
    browser.wait_for("document.querySelector('#archive-detail-delete') !== null")
    assert browser.execute(_click_js("#archive-detail-delete")) is True
    browser.wait_for("document.querySelector('#archive-detail-restore') !== null")
    assert browser.execute(_click_js("#archive-detail-restore")) is True
    browser.wait_for("document.querySelector('#archive-detail-delete') !== null")
    browser.wait_for(
        "document.querySelector('#archive-graph')?.textContent?.includes('parents: 1')"
    )
    browser.wait_for(
        "document.querySelector('#archive-graph')?.textContent?.includes('children: 1')"
    )
    assert browser.execute(_click_js("#archive-similar")) is True
    browser.wait_for("document.querySelectorAll('.archive-similar-hit').length > 0")
    hits = browser.execute(
        "return document.querySelector('#archive-similar-results')?.textContent || '';"
    )
    assert "scoped-2" in str(hits)
    assert "score:" in str(hits)


def test_archive_entity_delete_conflict_message(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    assert browser.execute(_click_js(".archive-catalog-card")) is True
    browser.wait_for(
        "document.querySelector('.archive-card[data-entity-id=\"scoped-ref\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-card[data-entity-id="scoped-ref"]')) is True
    browser.wait_for("document.querySelector('#archive-detail-delete') !== null")
    assert browser.execute(_click_js("#archive-detail-delete")) is True
    browser.wait_for(
        "document.querySelector('#archive-error')?.textContent?.includes('reference_in_use')"
    )


def test_editor_edit_save_and_sha_conflict_reload(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="editor"]')) is True
    browser.wait_for("document.querySelector('#editor-session')?.options?.length > 0")
    browser.wait_for(
        "document.querySelectorAll('#editor-workspace-list .workspace-entry').length > 0"
    )
    assert (
        browser.execute(
            "const row = Array.from("
            "document.querySelectorAll('#editor-workspace-list .workspace-entry'))"
            ".find((item) => item.dataset.entryName === 'notes.txt');"
            "if (!row) return false; row.click(); return true;"
        )
        is True
    )
    browser.wait_for("document.querySelector('#editor-file-content')?.value?.includes('Hello')")

    edit_script = (
        "const area = document.querySelector('#editor-file-content');"
        "if (!area) return false;"
        "area.value = arguments[0];"
        "area.dispatchEvent(new Event('input', { bubbles: true }));"
        "return true;"
    )
    assert browser.execute(edit_script, ["edited by e2e"]) is True
    browser.wait_for("document.querySelector('#editor-file-dirty')?.hidden === false")
    browser.wait_for("document.querySelector('#editor-save')?.disabled === false")
    assert browser.execute(_click_js("#editor-save")) is True
    browser.wait_for("document.querySelector('#editor-file-dirty')?.hidden === true")
    browser.wait_for(
        "document.querySelector('#editor-file-meta')?.textContent?.includes('sha256: cccccccccccc')"
    )

    assert browser.execute(edit_script, ["conflict edit"]) is True
    browser.wait_for("document.querySelector('#editor-file-dirty')?.hidden === false")
    _, runtime = ui
    runtime.RequestHandlerClass.workspace_conflict_next = True
    assert browser.execute(_click_js("#editor-save")) is True
    browser.wait_for(
        "document.querySelector('#editor-error')?.textContent?.includes('sha256_conflict')"
    )
    browser.wait_for("document.querySelector('#editor-file-content')?.value === 'edited by e2e'")
    browser.wait_for("document.querySelector('#editor-file-dirty')?.hidden === true")


def test_editor_rename_and_delete(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="editor"]')) is True
    browser.wait_for("document.querySelector('#editor-session')?.options?.length > 0")
    browser.wait_for(
        "document.querySelector('.workspace-entry[data-entry-name=\"notes.txt\"]') !== null"
    )
    assert browser.execute(_click_js('.workspace-entry[data-entry-name="notes.txt"]')) is True
    browser.wait_for("document.querySelector('#editor-file-content')?.value?.includes('Hello')")

    assert (
        browser.execute(
            "const input = document.querySelector('#editor-rename-name');"
            "if (!input) return false; input.value = 'renamed.txt';"
            "input.dispatchEvent(new Event('input', { bubbles: true })); return true;"
        )
        is True
    )
    assert browser.execute(_click_js("#editor-rename")) is True
    browser.wait_for(
        "document.querySelector('#editor-file-path')?.textContent?.includes('renamed.txt')"
    )
    browser.wait_for(
        "document.querySelector('.workspace-entry[data-entry-name=\"renamed.txt\"]') !== null"
    )
    browser.wait_for(
        "document.querySelector('.workspace-entry[data-entry-name=\"notes.txt\"]') === null"
    )

    browser.wait_for("document.querySelector('#editor-delete-entry')?.disabled === false")
    assert browser.execute(_click_js("#editor-delete-entry")) is True
    browser.wait_for(
        "document.querySelector('.workspace-entry[data-entry-name=\"renamed.txt\"]') === null"
    )
    browser.wait_for(
        "document.querySelector('#editor-file-path')?.textContent === 'файл не открыт'"
    )


def test_archive_stats_refresh_button(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    assert browser.execute(_click_js(".archive-catalog-card")) is True
    browser.wait_for("document.querySelector('#archive-catalog-editor')?.hidden === false")
    browser.execute(
        "const details = document.querySelector('.archive-stats-wrap');"
        "if (details) details.open = true; return Boolean(details);"
    )
    assert browser.execute(_click_js("#archive-stats-refresh")) is True
    browser.wait_for("document.querySelector('#archive-context')?.textContent?.includes('9')")


def test_archive_import_form_success_and_error(
    browser: GeckoDriver,
    ui: Any,
    tmp_path: Any,
) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    bundle_path = tmp_path / "bundle.json"
    bundle_path.write_text(
        '{"format":"hellen.archive.bundle","version":1,"archive_id":"arc-1",'
        '"entities":[],"artifacts":[]}',
        encoding="utf-8",
    )
    element_id = browser.find_element("#archive-import-file")
    browser.send_keys(element_id, str(bundle_path))
    assert (
        browser.execute(
            "const input = document.querySelector('#archive-import-target');"
            "if (!input) return false; input.value = 'busy'; return true;"
        )
        is True
    )
    assert (
        browser.execute(
            "const form = document.querySelector('#archive-import-form');"
            "if (!form) return false; form.requestSubmit(); return true;"
        )
        is True
    )
    browser.wait_for(
        "document.querySelector('#archive-catalog-error')?.textContent?.includes('archive_not_empty')"
    )
    assert (
        browser.execute(
            "const input = document.querySelector('#archive-import-target');"
            "if (!input) return false; input.value = 'arc-imported'; return true;"
        )
        is True
    )
    assert (
        browser.execute(
            "const form = document.querySelector('#archive-import-form');"
            "if (!form) return false; form.requestSubmit(); return true;"
        )
        is True
    )
    browser.wait_for(
        "document.querySelector('#archive-editor-title')?.textContent?.includes('Imported archive')"
    )


def test_archive_graph_click_opens_entity_detail(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    assert browser.execute(_click_js(".archive-catalog-card")) is True
    browser.wait_for(
        "document.querySelector('.archive-card[data-entity-id=\"scoped-1\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-card[data-entity-id="scoped-1"]')) is True
    browser.wait_for(
        "document.querySelector('#archive-detail h3')?.textContent?.includes('scoped-1')"
    )
    browser.wait_for(
        "document.querySelector('.archive-graph-ref[data-entity-id=\"scoped-ref\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-graph-ref[data-entity-id="scoped-ref"]')) is True
    browser.wait_for(
        "document.querySelector('#archive-detail h3')?.textContent?.includes('scoped-ref')"
    )
    browser.wait_for(
        "document.querySelector('.archive-graph-ref[data-entity-id=\"scoped-2\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-graph-ref[data-entity-id="scoped-2"]')) is True
    browser.wait_for(
        "document.querySelector('#archive-detail h3')?.textContent?.includes('scoped-2')"
    )


def test_similar_hit_click_opens_entity_detail(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    assert browser.execute(_click_js(".archive-catalog-card")) is True
    browser.wait_for(
        "document.querySelector('.archive-card[data-entity-id=\"scoped-1\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-card[data-entity-id="scoped-1"]')) is True
    browser.wait_for("document.querySelector('#archive-similar') !== null")
    assert browser.execute(_click_js("#archive-similar")) is True
    browser.wait_for(
        "document.querySelector('.archive-similar-hit[data-entity-id=\"scoped-2\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-similar-hit[data-entity-id="scoped-2"]')) is True
    browser.wait_for(
        "document.querySelector('#archive-detail h3')?.textContent?.includes('scoped-2')"
    )


def test_editor_new_file_creates_empty_and_opens(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="editor"]')) is True
    browser.wait_for("document.querySelector('#editor-session')?.options?.length > 0")
    browser.wait_for(
        "document.querySelectorAll('#editor-workspace-list .workspace-entry').length > 0"
    )
    assert (
        browser.execute(
            "const input = document.querySelector('#editor-new-name');"
            "if (!input) return false; input.value = 'new-empty.txt'; return true;"
        )
        is True
    )
    assert browser.execute(_click_js("#editor-new-file")) is True
    browser.wait_for(
        "document.querySelector('.workspace-entry[data-entry-name=\"new-empty.txt\"]') !== null"
    )
    browser.wait_for(
        "document.querySelector('#editor-file-path')?.textContent?.includes('new-empty.txt')"
    )
    browser.wait_for("document.querySelector('#editor-file-content')?.value === ''")


def test_archive_export_download_initiated(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    assert browser.execute(_click_js(".archive-catalog-card")) is True
    browser.wait_for("document.querySelector('#archive-catalog-editor')?.hidden === false")
    assert (
        browser.execute(
            "window.__hellenDownload = null;"
            "window.__hellenCreateObjectURL = URL.createObjectURL;"
            "window.__hellenRevokeObjectURL = URL.revokeObjectURL;"
            "window.__hellenAnchorClick = HTMLAnchorElement.prototype.click;"
            "URL.createObjectURL = function(blob) {"
            "  window.__hellenDownload = {"
            "    href: 'blob:hellen-e2e',"
            "    size: blob.size,"
            "    type: blob.type"
            "  };"
            "  return 'blob:hellen-e2e';"
            "};"
            "URL.revokeObjectURL = function() {};"
            "HTMLAnchorElement.prototype.click = function() {"
            "  if (this.download) {"
            "    window.__hellenDownload = {"
            "      ...(window.__hellenDownload || {}),"
            "      download: this.download,"
            "      linkHref: this.href"
            "    };"
            "    return;"
            "  }"
            "  return window.__hellenAnchorClick.apply(this, arguments);"
            "};"
            "return true;"
        )
        is True
    )
    browser.wait_for("document.querySelector('#archive-export') !== null")
    assert browser.execute(_click_js("#archive-export")) is True
    browser.wait_for("window.__hellenDownload?.download === 'arc-1.hellen-archive.json'")
    download = browser.execute("return window.__hellenDownload;")
    assert isinstance(download, dict)
    assert download["href"] == "blob:hellen-e2e"
    assert download["linkHref"] == "blob:hellen-e2e"
    assert download["type"] == "application/json"
    assert int(download["size"]) > 0
    browser.wait_for("document.querySelector('#status')?.textContent?.includes('экспортирован')")


def test_editor_new_file_creates_and_saves(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="editor"]')) is True
    browser.wait_for("document.querySelector('#editor-session')?.options?.length > 0")
    browser.wait_for(
        "document.querySelectorAll('#editor-workspace-list .workspace-entry').length > 0"
    )
    assert (
        browser.execute(
            "const input = document.querySelector('#editor-new-name');"
            "if (!input) return false; input.value = 'new-save.txt'; return true;"
        )
        is True
    )
    assert browser.execute(_click_js("#editor-new-file")) is True
    browser.wait_for(
        "document.querySelector('.workspace-entry[data-entry-name=\"new-save.txt\"]') !== null"
    )
    browser.wait_for(
        "document.querySelector('#editor-file-path')?.textContent?.includes('new-save.txt')"
    )
    browser.wait_for("document.querySelector('#editor-file-content')?.value === ''")
    assert (
        browser.execute(
            "const area = document.querySelector('#editor-file-content');"
            "if (!area) return false; area.value = 'new file content';"
            "area.dispatchEvent(new Event('input', { bubbles: true })); return true;"
        )
        is True
    )
    browser.wait_for("document.querySelector('#editor-file-dirty')?.hidden === false")
    assert browser.execute(_click_js("#editor-save")) is True
    browser.wait_for("document.querySelector('#editor-file-dirty')?.hidden === true")
    browser.wait_for(
        "document.querySelector('#editor-file-meta')?.textContent?.includes('sha256: cccccccccccc')"
    )
    _, runtime = ui
    assert runtime.RequestHandlerClass.workspace_content == "new file content"


def test_archive_graph_cross_archive_click(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    assert browser.execute(_click_js(".archive-catalog-card")) is True
    browser.wait_for(
        "document.querySelector('.archive-card[data-entity-id=\"scoped-1\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-card[data-entity-id="scoped-1"]')) is True
    browser.wait_for(
        "document.querySelector('.archive-graph-ref[data-entity-id=\"scoped-ref\"]') !== null"
    )
    assert browser.execute(_click_js('.archive-graph-ref[data-entity-id="scoped-ref"]')) is True
    browser.wait_for(
        "document.querySelector('#archive-detail h3')?.textContent?.includes('scoped-ref')"
    )
    browser.wait_for(
        "document.querySelector('.archive-graph-ref[data-entity-id=\"ext-parent\"]') !== null"
    )
    ref_text = browser.execute(
        "return document.querySelector("
        "'.archive-graph-ref[data-entity-id=\"ext-parent\"]')?.textContent || '';"
    )
    assert "arc-other" in str(ref_text)
    assert browser.execute(_click_js('.archive-graph-ref[data-entity-id="ext-parent"]')) is True
    browser.wait_for(
        "document.querySelector('#archive-detail h3')?.textContent?.includes('ext-parent')"
    )
    browser.wait_for(
        "document.querySelector('#archive-context')?.textContent?.includes('arc-other')"
    )


def test_archive_cross_archive_query_opens_entity(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js('[data-mode="archive"]')) is True
    browser.wait_for("document.querySelectorAll('.archive-catalog-card').length > 0")
    assert (
        browser.execute(
            "const q = document.querySelector('#archive-query-q');"
            "const archives = document.querySelector('#archive-query-archives');"
            "if (!q || !archives) return false;"
            "q.value = 'needle';"
            "archives.value = 'arc-1, arc-other';"
            "document.querySelector('#archive-query-form').requestSubmit();"
            "return true;"
        )
        is True
    )
    browser.wait_for("document.querySelectorAll('.archive-query-hit').length >= 2")
    text = browser.execute(
        "return document.querySelector('#archive-query-results')?.textContent || '';"
    )
    assert "arc-other" in str(text)
    assert "ext-parent" in str(text)
    assert browser.execute(_click_js('.archive-query-hit[data-entity-id="ext-parent"]')) is True
    browser.wait_for(
        "document.querySelector('#archive-detail h3')?.textContent?.includes('ext-parent')"
    )
    browser.wait_for(
        "document.querySelector('#archive-context')?.textContent?.includes('arc-other')"
    )


def test_agent_mode_select_session_and_send_message(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    browser.wait_for("document.querySelector('.chat-item[data-session-id=\"s-1\"]') !== null")
    assert browser.execute(_click_js('.chat-item[data-session-id="s-1"]')) is True
    browser.wait_for("document.querySelector('#agent-input')?.disabled === false")
    assert (
        browser.execute(
            "const input = document.querySelector('#agent-input');"
            "if (!input) return false; input.value = 'hello';"
            "input.dispatchEvent(new Event('input', { bubbles: true })); return true;"
        )
        is True
    )
    assert browser.execute(_click_js("#agent-send")) is True
    browser.wait_for(
        "document.querySelector('#agent-messages')?.textContent?.includes('echo: hello')"
    )
    browser.wait_for(
        "document.querySelector('#agent-messages .message.user')?.textContent?.includes('hello')"
    )
    browser.wait_for(
        "document.querySelector('#agent-messages .message.agent')"
        "?.textContent?.includes('echo: hello')"
    )
    _, runtime = ui
    assert any(
        str(item.get("path", "")).endswith("/api/v1/sessions/s-1/messages/stream")
        for item in runtime.RequestHandlerClass.posts
    )


def test_settings_mode_right_panel_and_forms_loaded(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    assert browser.execute(_click_js("#settings-link")) is True
    browser.wait_for("document.querySelector('#settings-screen')?.hidden === false")
    browser.wait_for("document.querySelector('#session-panel')?.getBoundingClientRect().width > 0")
    browser.wait_for(
        "document.querySelector('#settings-context-section') !== null && "
        "getComputedStyle(document.querySelector('#settings-context-section')).display !== 'none'"
    )
    browser.wait_for(
        "document.querySelector('#role-editor-select')?.options?.length > 0 && "
        "document.querySelector('#role-editor-select')?.value === 'role-dev'"
    )
    browser.wait_for(
        "document.querySelector('#model-settings-form') !== null && "
        "document.querySelector('#model-name')?.value === 'm1'"
    )
    browser.wait_for(
        "document.querySelector('#model-settings-status')"
        "?.textContent?.includes('configured: true')"
    )


def test_notes_panel_create_note(browser: GeckoDriver, ui: Any) -> None:
    _open_app(browser, ui)
    browser.wait_for("document.querySelector('#note-create-form') !== null")
    assert (
        browser.execute(
            "const input = document.querySelector('#note-create-text');"
            "if (!input) return false; input.value = 'e2e note';"
            "input.dispatchEvent(new Event('input', { bubbles: true })); return true;"
        )
        is True
    )
    assert (
        browser.execute(
            "const form = document.querySelector('#note-create-form');"
            "if (!form) return false; form.requestSubmit(); return true;"
        )
        is True
    )
    browser.wait_for("document.querySelector('#session-notes')?.textContent?.includes('e2e note')")
