import { getCapabilities, subscribeRuntimeEvents } from "./api.js";
import { AgentPanel, ArchivePanel } from "./panels.js";

const status = document.querySelector("#status");
const toast = document.querySelector("#toast");
let toastTimer = null;

function setStatus(text) {
  if (status) status.textContent = text;
}

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 6000);
}

window.addEventListener("unhandledrejection", (event) => {
  showToast(event.reason?.message ?? String(event.reason));
});

const agentPanel = new AgentPanel();
const archivePanel = new ArchivePanel();

const chatView = document.querySelector("#agent-panel");
const archiveView = document.querySelector("#archive-panel");
const viewButtons = Array.from(document.querySelectorAll("[data-view]"));

function switchView(name) {
  const archive = name === "archive";
  chatView.hidden = archive;
  archiveView.hidden = !archive;
  for (const button of viewButtons) {
    button.classList.toggle("active", button.dataset.view === name);
  }
  if (archive) void archivePanel.load();
  else agentPanel.focusComposer();
}

const context = {
  status: setStatus,
  onSelect: (entity) => {
    if (entity.kind !== "session") return;
    switchView("chat");
    agentPanel.setSession(entity);
  },
  onError: showToast,
};

for (const button of viewButtons) {
  button.addEventListener("click", () => switchView(button.dataset.view));
}

await archivePanel.mount(archiveView, context);
await agentPanel.mount(chatView, context);

switchView("chat");

getCapabilities()
  .then((payload) => {
    const capabilities = payload.capabilities ?? [];
    const models = (payload.models ?? []).length;
    const tools = (payload.tools ?? []).length;
    setStatus(
      `runtime: ${capabilities.length} возможностей · моделей ${models} · инструментов ${tools}`,
    );
  })
  .catch((problem) => {
    setStatus(`runtime недоступен: ${problem.message ?? problem}`);
  });

subscribeRuntimeEvents((event) => {
  if (event.type === "approval.created") {
    switchView("chat");
  }
  agentPanel.handleRuntimeEvent(event);
  archivePanel.handleRuntimeEvent(event);
});
