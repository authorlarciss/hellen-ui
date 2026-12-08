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

const context = {
  status: setStatus,
  onSelect: (entity) => agentPanel.setSession(entity),
  onError: showToast,
};

await archivePanel.mount(document.querySelector("#archive-panel"), context);
await agentPanel.mount(document.querySelector("#agent-panel"), context);

void archivePanel.load();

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
