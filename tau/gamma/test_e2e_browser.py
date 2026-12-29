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
