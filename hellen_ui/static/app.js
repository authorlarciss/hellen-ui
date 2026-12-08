import { getProviders } from "./api.js";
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

getProviders()
  .then((payload) => {
    const available = (payload.available ?? []).map((item) => item.name);
    const rejected = (payload.rejected ?? []).length;
    const provider = available[0] ?? "нет";
    setStatus(`провайдер: ${provider}${rejected ? `, отклонено: ${rejected}` : ""}`);
  })
  .catch((problem) => {
    setStatus(`Агора недоступна: ${problem.message ?? problem}`);
  });
