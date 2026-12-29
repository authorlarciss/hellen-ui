import { getCapabilities, subscribeRuntimeEvents } from "./api.js";
import { AgentPanel, ArchivePanel, EditorPanel, SettingsPanel, isSessionKind } from "./panels.js";

const statusEl = document.querySelector("#status");
const toastEl = document.querySelector("#toast");
let toastTimer = null;

const MODES = ["agent", "archive", "editor", "settings"];
const SCREENS = {
  agent: "chat-screen",
  archive: "archive-screen",
  editor: "editor-screen",
  settings: "settings-screen",
};
const RAILS = {
  agent: "rail-agent",
  archive: "rail-archive",
  editor: "rail-editor",
};

const state = { mode: "agent" };

let baseStatus = { text: "подключаюсь к runtime…", tone: "idle" };
let statusTimer = null;

function paintStatus(text, tone) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.title = text;
  statusEl.dataset.tone = tone;
}

/* Базовый статус — возможности runtime; временные сообщения панелей не затирают его навсегда. */
function setStatus(text, tone = "idle") {
  if (statusTimer) window.clearTimeout(statusTimer);
  statusTimer = null;
  baseStatus = { text, tone };
  paintStatus(text, tone);
}

function setTransientStatus(text) {
  paintStatus(text, "idle");
  if (statusTimer) window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => {
    statusTimer = null;
    paintStatus(baseStatus.text, baseStatus.tone);
  }, 6000);
}

function showToast(message, tone = "bad") {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.dataset.tone = tone;
  toastEl.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
  }, 6000);
}

window.addEventListener("unhandledrejection", (event) => {
  showToast(event.reason?.message ?? String(event.reason));
});

const agentPanel = new AgentPanel();
const archivePanel = new ArchivePanel();
const editorPanel = new EditorPanel();
const settingsPanel = new SettingsPanel();

/* Переключение режимов: одна оболочка, три режима + настройки вне режимов. */
function setMode(mode) {
  if (!MODES.includes(mode)) return;
  state.mode = mode;
  for (const name of MODES) {
    const screen = document.getElementById(SCREENS[name]);
    if (screen) screen.hidden = name !== mode;
  }
  for (const [name, id] of Object.entries(RAILS)) {
    const rail = document.getElementById(id);
    if (rail) rail.hidden = name !== mode;
  }
  /* Правая колонка параметров остаётся видимой во всех режимах;
     mode-specific секции переключаются классами body (см. style.css). */
  document.body.classList.toggle("agent-mode", mode === "agent");
  document.body.classList.toggle("archive-mode", mode === "archive");
  document.body.classList.toggle("editor-mode", mode === "editor");
  document.body.classList.toggle("settings-mode", mode === "settings");
  for (const button of document.querySelectorAll("[data-mode]")) {
    const active = button.dataset.mode === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  }
  const settingsButton = document.querySelector("#settings-link");
  if (settingsButton) {
    const active = mode === "settings";
    settingsButton.classList.toggle("active", active);
    settingsButton.setAttribute("aria-pressed", String(active));
  }
  if (mode === "agent") {
    agentPanel.onShow();
  } else if (mode === "archive") {
    void archivePanel.load();
  } else if (mode === "editor") {
    void editorPanel.onShow();
  }
}

const context = {
  status: (text) => setTransientStatus(text),
  toast: (message) => showToast(message),
  onError: (message) => showToast(message),
  rail: {
    agent: document.querySelector("#rail-agent"),
    archive: document.querySelector("#rail-archive"),
    editor: document.querySelector("#rail-editor"),
  },
  /* Правая колонка «Параметры» — отдельный столбец оболочки. */
  session: {
    body: document.querySelector("#session-body"),
  },
  onOpenSession: (entity) => {
    if (!isSessionKind(entity?.kind)) return;
    setMode("agent");
    agentPanel.setSession(entity);
  },
  archivePanel,
  editorPanel,
  getCurrentSessionId: () => agentPanel.current,
  onRolesChanged: () => {
    void agentPanel.refreshRoles();
  },
};

document.querySelector("#new-chat").addEventListener("click", () => {
  setMode("agent");
  agentPanel.startSetup();
});

document.querySelector("#settings-link").addEventListener("click", () => {
  setMode(state.mode === "settings" ? "agent" : "settings");
});

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => setMode(button.dataset.mode));
}

await archivePanel.mount(document.querySelector("#archive-panel"), context);
await agentPanel.mount(document.querySelector("#agent-panel"), context);
await editorPanel.mount(document.querySelector("#editor-panel"), context);
await settingsPanel.mount(document.querySelector("#settings-panel"), context);

setMode("agent");

getCapabilities()
  .then((payload) => {
    const capabilities = payload?.capabilities ?? [];
    const models = (payload?.models ?? []).length;
    const tools = (payload?.tools ?? []).length;
    setStatus(
      `runtime: ${capabilities.length} возможностей · моделей ${models} · инструментов ${tools}`,
      "ok",
    );
    settingsPanel.setCapabilities(payload);
    agentPanel.setCapabilities(payload);
  })
  .catch((problem) => {
    setStatus(`runtime недоступен: ${problem?.message ?? problem}`, "bad");
  });

subscribeRuntimeEvents((event) => {
  if (event.type === "approval.created") setMode("agent");
  agentPanel.handleRuntimeEvent(event);
  archivePanel.handleRuntimeEvent(event);
});

window.__hellenAppReady = true;
