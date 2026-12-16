import {
  approvalDecisionLine,
  approvalMetaLines,
  approveAgentApproval,
  blobUrl,
  createAgentRangeSummary,
  createAgentSession,
  createRole,
  debounce,
  getAgentApproval,
  getAgentLine,
  getModelSettings,
  getAgentSteps,
  getAgentTurns,
  getEntity,
  listAgentApprovals,
  listAgentRangeSummaries,
  listAgentRoles,
  listAgentSessions,
  listAgents,
  listEntities,
  setAgentLineTip,
  streamAgentMessage,
  updateModelSettings,
  updateRole,
  uploadBlob,
} from "./api.js";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
    reader.readAsDataURL(file);
  });
}

const KIND_OPTIONS = [
  ["", "все виды"],
  ["session", "session"],
  ["turn", "turn"],
  ["turn_summary", "turn_summary"],
  ["pin", "pin"],
  ["effect", "effect"],
  ["role", "role"],
  ["policy", "policy"],
];

function facetValue(value) {
  if (value == null) return "";
  if (value.kind === "reference") return `→ ${value.target}`;
  if (value.kind === "measurable") {
    return value.unit ? `${value.value} ${value.unit}` : String(value.value);
  }
  return String(value.value ?? "");
}

function facetText(entity, axis, limit = 120) {
  const values = entity.facets?.[axis] ?? [];
  const text = values.map(facetValue).join(", ");
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function badge(text, className = "badge") {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  return span;
}

function formatToolValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function extractImageRefs(value) {
  const found = new Map();
  const seen = new Set();
  const add = (ref) => {
    if (!ref?.sha256 || seenRef(ref.sha256)) return;
    found.set(ref.sha256, ref);
  };
  const seenSha = new Set();
  const seenRef = (sha) => {
    if (seenSha.has(sha)) return true;
    seenSha.add(sha);
    return false;
  };
  const visit = (node, depth = 0) => {
    if (node === null || node === undefined || depth > 8) return;
    if (typeof node === "string") {
      const text = node.trim();
      if (!text) return;
      if (text.startsWith("blob://")) {
        const sha = text.slice("blob://".length).split(/[/?#]/)[0];
        if (sha) add({ sha256: sha, media_type: "image/*", size: null });
        return;
      }
      if (
        (text.startsWith("{") && text.endsWith("}")) ||
        (text.startsWith("[") && text.endsWith("]"))
      ) {
        try {
          visit(JSON.parse(text), depth + 1);
        } catch {
          // plain text output is not image metadata
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    const candidates = [];
    if (node.blob_ref && typeof node.blob_ref === "object") {
      candidates.push(node.blob_ref);
    }
    candidates.push(node);
    for (const candidate of candidates) {
      const sha = typeof candidate.sha256 === "string" ? candidate.sha256 : null;
      let uriSha = null;
      if (typeof candidate.uri === "string" && candidate.uri.startsWith("blob://")) {
        uriSha = candidate.uri.slice("blob://".length).split(/[/?#]/)[0] || null;
      }
      const mediaType =
        typeof candidate.media_type === "string" ? candidate.media_type : null;
      const finalSha = sha || uriSha;
      if (
        finalSha &&
        ((mediaType && mediaType.toLowerCase().startsWith("image/")) ||
          (!mediaType && uriSha))
      ) {
        add({
          sha256: finalSha,
          media_type: mediaType || "image/*",
          size: typeof candidate.size === "number" ? candidate.size : null,
        });
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "blob_ref" || key === "data_base64") continue;
      if (value && typeof value === "object") visit(value, depth + 1);
    }
  };
  visit(value);
  return [...found.values()];
}

export class Panel {
  constructor({ id, title }) {
    this.id = id;
    this.title = title;
    this.root = null;
    this.context = null;
  }

  async mount(root, context) {
    this.root = root;
    this.context = context;
  }

  destroy() {
    this.root = null;
    this.context = null;
  }
}

export class ArchivePanel extends Panel {
  constructor() {
    super({ id: "archive", title: "Архив" });
    this.state = { kind: "", text: "", limit: 50, offset: 0 };
    this.selected = null;
    this.dirty = false;
    this.scheduleReload = debounce(() => {
      if (this.root && !this.root.hidden) void this.load();
    }, 250);
  }

  async mount(root, context) {
    await super.mount(root, context);
    this.root.innerHTML = `
      <div class="panel-head">
        <h2>Архив</h2>
        <span id="archive-total" class="muted"></span>
      </div>
      <form id="archive-filters" class="filters">
        <label>Вид
          <select id="archive-kind">
            ${KIND_OPTIONS.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
          </select>
        </label>
        <label>Текст
          <input id="archive-text" type="search" placeholder="поиск по text">
        </label>
        <label>Лимит
          <input id="archive-limit" type="number" min="1" max="200" value="50">
        </label>
        <button type="submit">Найти</button>
        <button type="button" id="archive-refresh">Обновить</button>
      </form>
      <div id="archive-error" class="error" hidden></div>
      <div id="archive-list" class="cards" aria-live="polite"></div>
      <div id="archive-detail" class="detail" hidden></div>
    `;

    const url = new URLSearchParams(window.location.search);
    this.state.kind = url.get("kind") || "";
    this.state.text = url.get("text") || "";
    this.state.limit = Number(url.get("limit")) || 50;
    this.root.querySelector("#archive-kind").value = this.state.kind;
    this.root.querySelector("#archive-text").value = this.state.text;
    this.root.querySelector("#archive-limit").value = String(this.state.limit);

    this.root.querySelector("#archive-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.applyFilters();
    });
    this.root.querySelector("#archive-refresh").addEventListener("click", () => {
      void this.load();
    });
  }

  handleRuntimeEvent(event) {
    if (
      event?.type === "session.created" ||
      event?.type === "session.message_sent" ||
      event?.type === "agent.result"
    ) {
      this.dirty = true;
      this.scheduleReload();
    }
  }

  applyFilters() {
    this.state.kind = this.root.querySelector("#archive-kind").value;
    this.state.text = this.root.querySelector("#archive-text").value.trim();
    this.state.limit = Number(this.root.querySelector("#archive-limit").value) || 50;
    this.state.offset = 0;

    const url = new URLSearchParams();
    if (this.state.kind) url.set("kind", this.state.kind);
    if (this.state.text) url.set("text", this.state.text);
    if (this.state.limit !== 50) url.set("limit", String(this.state.limit));
    const suffix = url.toString();
    window.history.replaceState(null, "", suffix ? `?${suffix}` : window.location.pathname);
    void this.load();
  }

  async load() {
    const error = this.root.querySelector("#archive-error");
    const list = this.root.querySelector("#archive-list");
    error.hidden = true;
    list.replaceChildren();

    try {
      const payload = await listEntities(this.state);
      this.root.querySelector("#archive-total").textContent = `всего: ${payload.total}`;
      const cards = payload.entities ?? [];
      if (cards.length === 0) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent = "Ничего не найдено.";
        list.append(empty);
      }
      for (const entity of cards) {
        list.append(this.card(entity));
      }
      this.context?.status?.(`Агора: ${payload.total} объектов`);
    } catch (problem) {
      error.hidden = false;
      error.textContent = problem.message ?? String(problem);
      this.context?.status?.(`Ошибка Агоры: ${problem.message ?? problem}`);
    }
  }

  card(entity) {
    const article = document.createElement("article");
    article.className = "card";
    article.tabIndex = 0;

    const title = document.createElement("h3");
    title.textContent = `${entity.kind} · ${entity.id}`;

    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = entity.address;

    const summary = document.createElement("div");
    summary.className = "summary";
    const text = facetText(entity, "text");
    const role = facetText(entity, "role", 80);
    const created = facetText(entity, "created_at", 40);
    summary.textContent = text || role || created || "—";

    const badges = document.createElement("div");
    badges.append(badge(entity.readonly ? "readonly" : "writable", "badge readonly"));

    article.append(title, meta, summary, badges);
    article.addEventListener("click", () => {
      void this.select(entity);
    });
    article.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        void this.select(entity);
      }
    });
    return article;
  }

  async select(entity) {
    this.selected = entity;
    this.context?.onSelect?.(entity);
    const detail = this.root.querySelector("#archive-detail");
    detail.hidden = false;
    detail.replaceChildren();
    const heading = document.createElement("h3");
    heading.textContent = `${entity.kind} · ${entity.id}`;
    detail.append(heading);

    try {
      const full = await getEntity(entity.id);
      const list = document.createElement("dl");
      list.append(this.row("address", full.address));
      list.append(this.row("readonly", String(full.readonly)));
      list.append(this.row("rev", String(full.rev)));
      for (const [axis, values] of Object.entries(full.facets ?? {})) {
        list.append(this.row(axis, values.map(facetValue).join(", ")));
      }
      detail.append(list);
    } catch (problem) {
      const error = document.createElement("p");
      error.className = "error";
      error.textContent = problem.message ?? String(problem);
      detail.append(error);
    }
  }

  row(name, value) {
    const dt = document.createElement("dt");
    dt.textContent = name;
    const dd = document.createElement("dd");
    dd.textContent = value;
    const fragment = document.createDocumentFragment();
    fragment.append(dt, dd);
    return fragment;
  }
}

export class AgentPanel extends Panel {
  constructor() {
    super({ id: "agent", title: "Агент" });
    this.current = null;
    this.busy = false;
    this.pending = null;
    this.line = null;
    this.lineTurns = [];
    this.selecting = false;
    this.lastLoadError = false;
    this.allTurns = [];
    this.selected = new Set();
    this.summaries = [];
    this.agents = new Map();
    this.roles = [];
    this.editingRoleId = null;
    this.modelSettings = null;
    this.pendingAttachments = [];
    this.stepsByTurn = new Map();
    this.approvalInfo = null;
    this.scheduleSessionsReload = debounce(() => {
      if (this.root) void this.loadSessions();
    }, 250);
    this.scheduleTurnsReload = debounce(() => {
      if (this.current && !this.busy) void this.loadTurns();
    }, 250);
    this.threshold = 12000;
  }

  async mount(root, context) {
    await super.mount(root, context);
    this.root.innerHTML = `
      <div class="panel-head">
        <h2>Агент</h2>
        <span class="badge runtime">runtime</span>
      </div>
      <form id="agent-create" class="filters">
        <label>Роль
          <select id="agent-role"></select>
        </label>
        <label>Каталог
          <input id="agent-cwd" value="/work">
        </label>
        <button type="submit">Создать сессию</button>
      </form>
      <section id="role-editor" class="role-editor">
        <div class="panel-head">
          <h3>Роли</h3>
          <button type="button" id="role-new">Новая роль</button>
        </div>
        <label>Роль
          <select id="role-editor-select"></select>
        </label>
        <form id="role-form">
          <div class="filters">
            <label>ID <input id="role-id" required></label>
            <label>Model <input id="role-model" required></label>
            <label>Version <input id="role-version" value="1"></label>
            <label>Max depth <input id="role-max-depth" type="number" min="0" value="0"></label>
            <label class="checkbox">Interrupt <input id="role-interrupt" type="checkbox" checked></label>
          </div>
          <div class="filters">
            <label>Budget turns <input id="role-budget-turns" type="number" min="1"></label>
            <label>Budget tokens <input id="role-budget-tokens" type="number" min="1"></label>
            <label>CWD <input id="role-cwd"></label>
            <label>Extends <input id="role-extends"></label>
          </div>
          <label>Tools (через запятую) <textarea id="role-tools" rows="2"></textarea></label>
          <label>Persona <textarea id="role-persona" rows="3"></textarea></label>
          <div id="role-editor-error" class="error" hidden></div>
          <button type="submit" id="role-save">Создать роль</button>
        </form>
      </section>
      <section id="model-settings" class="model-settings">
        <div class="panel-head">
          <h3>Model settings</h3>
          <button type="button" id="model-refresh">Обновить</button>
        </div>
        <div id="model-settings-status" class="meta"></div>
        <div id="model-settings-error" class="error" hidden></div>
        <form id="model-settings-form">
          <div class="filters">
            <label>URL <input id="model-url" type="url"></label>
            <label>Model <input id="model-name"></label>
            <label>API key <input id="model-api-key" type="password" autocomplete="off"></label>
            <label class="checkbox">Очистить API key <input id="model-api-key-clear" type="checkbox"></label>
          </div>
          <div class="filters">
            <label>Timeout <input id="model-timeout" type="number" step="any" min="0"></label>
            <label>Context window <input id="model-context-window" type="number" min="1"></label>
            <label>Max output <input id="model-max-output" type="number" min="1"></label>
            <label>Tokenizer <input id="model-tokenizer"></label>
          </div>
          <label>Tools (через запятую; true/false — все/без) <textarea id="model-tools" rows="2"></textarea></label>
          <div id="model-restart" class="notice" hidden>Настройки сохранены, требуется перезапуск runtime.</div>
          <button type="submit" id="model-save">Сохранить модель</button>
        </form>
      </section>
      <div id="agent-approval" class="notice" hidden>
        <div id="agent-approval-text"></div>
        <div id="agent-approval-meta" class="meta" hidden></div>
        <div id="agent-approval-decision" class="meta" hidden></div>
        <button type="button" id="agent-approve">Одобрить</button>
      </div>
      <div id="agent-sessions" class="session-list"></div>
      <div class="panel-head"><h3>Агенты</h3><span id="agent-agents-count" class="muted"></span></div>
      <div id="agent-agents" class="session-list"></div>
      <div id="agent-session" class="muted">Сессия не выбрана</div>
      <div id="agent-context" class="notice" hidden></div>
      <div class="filters" id="agent-range-tools">
        <label>Сжатие, %
          <input id="agent-ratio" type="number" min="1" max="90" value="30">
        </label>
        <label>Порог, символов
          <input id="agent-threshold" type="number" min="100" value="12000">
        </label>
        <button type="button" id="agent-summarize" disabled>Сжать выбранное</button>
        <button type="button" id="agent-clear-selection">Сброс</button>
        <span id="agent-selection" class="muted">диапазон не выбран</span>
      </div>
      <div id="agent-summaries" class="session-list"></div>
      <div id="agent-error" class="error" hidden></div>
      <div id="agent-messages" class="messages" aria-live="polite"></div>
      <div id="agent-attachments" class="attachments" hidden></div>
      <div class="composer">
        <textarea id="agent-input" disabled placeholder="Выберите сессию"></textarea>
        <label class="file-pick">Изображение
          <input id="agent-file" type="file" accept="image/*" multiple disabled>
        </label>
        <button id="agent-send" disabled>Отправить</button>
      </div>
    `;
    this.root.querySelector("#agent-create").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.createSession();
    });
    this.root.querySelector("#agent-approve").addEventListener("click", () => {
      void this.approveAndCreate();
    });
    this.root.querySelector("#agent-summarize").addEventListener("click", () => {
      void this.summarizeSelection();
    });
    this.root.querySelector("#agent-clear-selection").addEventListener("click", () => {
      this.clearSelection();
    });
    this.root.querySelector("#agent-threshold").addEventListener("input", () => {
      this.threshold = Number(this.root.querySelector("#agent-threshold").value) || 12000;
      this.updateContext();
    });
    this.root.querySelector("#agent-send").addEventListener("click", () => {
      void this.send();
    });
    this.root.querySelector("#agent-file").addEventListener("change", (event) => {
      void this.uploadSelectedFiles(event.target.files);
    });
    this.root.querySelector("#agent-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void this.send();
      }
    });
    this.root.querySelector("#role-new").addEventListener("click", () => this.startNewRole());
    this.root.querySelector("#role-editor-select").addEventListener("change", (event) => {
      const id = event.target.value;
      if (id) this.selectRoleForEdit(id);
    });
    this.root.querySelector("#role-form").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.saveRole();
    });
    this.root.querySelector("#model-refresh").addEventListener("click", () => {
      void this.loadModelSettings();
    });
    this.root.querySelector("#model-settings-form").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.saveModelSettings();
    });
    await this.loadRoles();
    await this.loadSessions();
    await this.loadAgents();
    await this.loadModelSettings();
  }

  async loadAgents() {
    try {
      const payload = await listAgents();
      const agents = payload.agents ?? [];
      this.agents = new Map(
        agents
          .filter((agent) => agent?.agent_id)
          .map((agent) => [agent.agent_id, agent]),
      );
      this.renderAgents();
    } catch (problem) {
      this.context?.status?.(`Агенты недоступны: ${problem.message ?? problem}`);
    }
  }

  async loadRoles() {
    try {
      const payload = await listAgentRoles();
      this.roles = payload.roles ?? [];
      this.renderRoleSelectors();
      if (this.editingRoleId && this.roles.some((role) => role.id === this.editingRoleId)) {
        this.selectRoleForEdit(this.editingRoleId);
      } else if (this.roles.length > 0) {
        this.selectRoleForEdit(this.roles[0].id);
      } else {
        this.startNewRole();
      }
    } catch (problem) {
      this.showError(`Роли недоступны: ${problem.message ?? problem}`);
      this.showRoleError(this.roleErrorText(problem));
    }
  }

  renderRoleSelectors() {
    const select = this.root.querySelector("#agent-role");
    const editor = this.root.querySelector("#role-editor-select");
    const current = select.value;
    const currentEditor = this.editingRoleId ?? editor.value;
    select.replaceChildren();
    editor.replaceChildren();
    if (this.roles.length === 0) {
      for (const box of [select, editor]) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "нет ролей";
        box.append(option);
      }
      select.disabled = true;
      return;
    }
    select.disabled = false;
    for (const role of this.roles) {
      const option = document.createElement("option");
      option.value = role.id;
      option.textContent = `${role.id} · rev=${role.rev}`;
      select.append(option);
      const editOption = option.cloneNode(true);
      editor.append(editOption);
    }
    if (current && this.roles.some((role) => role.id === current)) {
      select.value = current;
    }
    if (currentEditor && this.roles.some((role) => role.id === currentEditor)) {
      editor.value = currentEditor;
    }
  }

  startNewRole() {
    this.editingRoleId = null;
    const editor = this.root.querySelector("#role-editor-select");
    if (editor) editor.value = "";
    this.showRoleError("");
    const values = {
      "role-id": "",
      "role-model": "echo",
      "role-version": "1",
      "role-max-depth": "0",
      "role-budget-turns": "",
      "role-budget-tokens": "",
      "role-cwd": "",
      "role-extends": "",
      "role-tools": "",
      "role-persona": "",
    };
    for (const [id, value] of Object.entries(values)) {
      const input = this.root.querySelector(`#${id}`);
      if (input) input.value = value;
    }
    const interrupt = this.root.querySelector("#role-interrupt");
    if (interrupt) interrupt.checked = true;
    const save = this.root.querySelector("#role-save");
    if (save) save.textContent = "Создать роль";
    const idInput = this.root.querySelector("#role-id");
    if (idInput) idInput.disabled = false;
  }

  selectRoleForEdit(roleId) {
    const role = this.roles.find((item) => item.id === roleId);
    if (!role) return;
    this.editingRoleId = role.id;
    const editor = this.root.querySelector("#role-editor-select");
    if (editor) editor.value = role.id;
    this.showRoleError("");
    this.fillRoleForm(role);
    const save = this.root.querySelector("#role-save");
    if (save) save.textContent = "Сохранить роль";
    const idInput = this.root.querySelector("#role-id");
    if (idInput) idInput.disabled = true;
  }

  fillRoleForm(role) {
    const set = (id, value) => {
      const input = this.root.querySelector(`#${id}`);
      if (input) input.value = value ?? "";
    };
    set("role-id", role.id);
    set("role-model", role.model ?? "echo");
    set("role-version", role.role_version ?? "1");
    set("role-max-depth", role.max_depth ?? 0);
    set("role-budget-turns", role.budget_turns ?? "");
    set("role-budget-tokens", role.budget_tokens ?? "");
    set("role-cwd", role.cwd ?? "");
    set("role-extends", role.extends ?? "");
    set("role-tools", (role.tools ?? []).join(", "));
    set("role-persona", role.persona ?? "");
    const interrupt = this.root.querySelector("#role-interrupt");
    if (interrupt) interrupt.checked = Boolean(role.interrupt);
  }

  readRoleForm() {
    const value = (id) => this.root.querySelector(`#${id}`)?.value.trim() ?? "";
    const integer = (id, fallback = null) => {
      const raw = value(id);
      if (raw === "") return fallback;
      const number = Number(raw);
      if (!Number.isInteger(number)) {
        throw new Error(`${id} должен быть целым числом`);
      }
      return number;
    };
    const tools = value("role-tools")
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const id = value("role-id");
    const model = value("role-model");
    if (!id) throw new Error("role id обязателен");
    if (!model) throw new Error("role model обязателен");
    return {
      id,
      model,
      tools,
      max_depth: integer("role-max-depth", 0),
      interrupt: Boolean(this.root.querySelector("#role-interrupt")?.checked),
      budget_turns: integer("role-budget-turns"),
      budget_tokens: integer("role-budget-tokens"),
      persona: value("role-persona"),
      cwd: value("role-cwd"),
      role_version: value("role-version") || "1",
      extends: value("role-extends") || null,
    };
  }

  async saveRole() {
    this.showRoleError("");
    try {
      const body = this.readRoleForm();
      const saved = this.editingRoleId
        ? await updateRole(this.editingRoleId, body)
        : await createRole(body);
      this.editingRoleId = saved?.id ?? body.id;
      await this.loadRoles();
      this.context?.status?.(`роль ${this.editingRoleId} сохранена`);
    } catch (problem) {
      this.showRoleError(this.roleErrorText(problem));
    }
  }

  roleErrorText(problem) {
    if (problem?.status === 403) {
      return `Нет прав на изменение ролей: ${problem.message ?? problem}`;
    }
    if (problem?.status === 400) {
      return `Ошибка валидации роли: ${problem.message ?? problem}`;
    }
    return `Роль не сохранена: ${problem.message ?? problem}`;
  }

  showRoleError(message) {
    const error = this.root?.querySelector("#role-editor-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async loadModelSettings() {
    this.showModelError("");
    try {
      const settings = await getModelSettings();
      this.applyModelSettings(settings);
    } catch (problem) {
      this.showModelError(this.modelErrorText(problem));
    }
  }

  applyModelSettings(settings) {
    this.modelSettings = settings ?? {};
    const set = (id, value) => {
      const input = this.root.querySelector(`#${id}`);
      if (input) input.value = value ?? "";
    };
    const url = this.root.querySelector("#model-url");
    if (url) {
      url.value = "";
      url.placeholder = settings?.url_configured
        ? `configured: ${settings.url ?? "redacted"}`
        : "https://…/v1/chat/completions";
    }
    set("model-name", settings?.model ?? "");
    set("model-timeout", settings?.timeout ?? "");
    set("model-context-window", settings?.context_window ?? "");
    set("model-max-output", settings?.max_output ?? "");
    set("model-tokenizer", settings?.tokenizer ?? "");
    set("model-tools", Array.isArray(settings?.tools)
      ? settings.tools.join(", ")
      : typeof settings?.tools === "boolean"
        ? String(settings.tools)
        : "");
    const key = this.root.querySelector("#model-api-key");
    if (key) {
      key.value = "";
      key.placeholder = settings?.api_key_set ? "установлен — оставьте пустым" : "не установлен";
    }
    const clear = this.root.querySelector("#model-api-key-clear");
    if (clear) clear.checked = false;
    const status = this.root.querySelector("#model-settings-status");
    if (status) {
      status.textContent = [
        `configured: ${Boolean(settings?.configured)}`,
        `model: ${settings?.model ?? "—"}`,
        `provider: ${settings?.provider ?? "—"}`,
        `url_configured: ${Boolean(settings?.url_configured)}`,
        `api_key_set: ${Boolean(settings?.api_key_set)}`,
        `saved: ${Boolean(settings?.saved)}`,
        `applied: ${Boolean(settings?.applied)}`,
        `restart_required: ${Boolean(settings?.restart_required)}`,
      ].join(" · ");
    }
    const restart = this.root.querySelector("#model-restart");
    if (restart) restart.hidden = !settings?.restart_required;
  }

  readModelSettings() {
    const text = (id) => this.root.querySelector(`#${id}`)?.value.trim() ?? "";
    const positive = (id) => {
      const raw = text(id);
      if (raw === "") return null;
      const number = Number(raw);
      if (!Number.isFinite(number) || number <= 0) {
        throw new Error(`${id} должен быть положительным числом`);
      }
      return number;
    };
    const integer = (id) => {
      const raw = text(id);
      if (raw === "") return null;
      const number = Number(raw);
      if (!Number.isInteger(number) || number < 1) {
        throw new Error(`${id} должен быть положительным целым`);
      }
      return number;
    };
    const toolsRaw = text("model-tools");
    let tools;
    if (toolsRaw.toLowerCase() === "true") tools = true;
    else if (toolsRaw.toLowerCase() === "false") tools = false;
    else tools = toolsRaw.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
    const body = {
      model: text("model-name") || null,
      timeout: positive("model-timeout"),
      context_window: integer("model-context-window"),
      max_output: integer("model-max-output"),
      tokenizer: text("model-tokenizer") || null,
      tools,
    };
    const url = text("model-url");
    if (url) body.url = url;
    const clear = Boolean(this.root.querySelector("#model-api-key-clear")?.checked);
    const key = text("model-api-key");
    if (clear) body.api_key = "";
    else if (key) body.api_key = key;
    return body;
  }

  async saveModelSettings() {
    this.showModelError("");
    try {
      const body = this.readModelSettings();
      const saved = await updateModelSettings(body);
      this.applyModelSettings(saved);
      this.context?.status?.(
        saved?.restart_required
          ? "Настройки модели сохранены; требуется перезапуск runtime"
          : "Настройки модели сохранены",
      );
    } catch (problem) {
      this.showModelError(this.modelErrorText(problem));
    }
  }

  modelErrorText(problem) {
    if (problem?.status === 403) {
      return `Нет прав на изменение настроек модели: ${problem.message ?? problem}`;
    }
    if (problem?.status === 400) {
      return `Ошибка валидации настроек модели: ${problem.message ?? problem}`;
    }
    return `Настройки модели не сохранены: ${problem.message ?? problem}`;
  }

  showModelError(message) {
    const error = this.root?.querySelector("#model-settings-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  showApproval(approvalId, info = {}) {
    const box = this.root?.querySelector("#agent-approval");
    if (!box) return;
    const previous =
      this.approvalInfo?.approvalId === approvalId ? this.approvalInfo : {};
    this.approvalInfo = { ...previous, ...info, approvalId };
    if (info.sessionId && !this.approvalInfo.session_id) {
      this.approvalInfo.session_id = info.sessionId;
    }
    this.renderApproval();
    if (!this.approvalInfo.detailsLoaded && !this.hasApprovalMetadata(this.approvalInfo)) {
      void this.loadApprovalDetails(approvalId);
    }
  }

  hasApprovalMetadata(data) {
    return Boolean(data?.tool_name || data?.tool_call_id || data?.input_hash);
  }

  async loadApprovalDetails(approvalId) {
    if (!approvalId) return;
    let detail = null;
    try {
      detail = await getAgentApproval(approvalId);
    } catch {
      try {
        const list = await listAgentApprovals();
        detail = (list.approvals ?? []).find((item) => item.id === approvalId) ?? null;
      } catch (problem) {
        this.context?.status?.(`approval metadata недоступны: ${problem.message ?? problem}`);
      }
    }
    if (this.approvalInfo?.approvalId !== approvalId) return;
    if (this.approvalInfo.detailsLoaded) return;
    this.approvalInfo = {
      ...this.approvalInfo,
      ...(detail ?? {}),
      approvalId,
      detailsLoaded: true,
    };
    this.renderApproval();
  }

  renderApproval() {
    const box = this.root?.querySelector("#agent-approval");
    const info = this.approvalInfo;
    if (!box || !info) return;
    box.hidden = false;
    const decided = Boolean(info.decided_by || (info.status && info.status !== "pending"));
    const text = this.root.querySelector("#agent-approval-text");
    text.textContent = decided
      ? `Одобрение ${info.status ?? "decided"}: ${info.approvalId}`
      : `Требуется одобрение: ${info.approvalId}`;
    const meta = this.root.querySelector("#agent-approval-meta");
    const metaText = approvalMetaLines(info).join(" · ");
    meta.textContent = metaText;
    meta.hidden = metaText === "";
    const decision = this.root.querySelector("#agent-approval-decision");
    const decisionText = approvalDecisionLine(info);
    decision.textContent = decisionText;
    decision.hidden = decisionText === "";
    const button = this.root.querySelector("#agent-approve");
    if (button) {
      button.textContent = this.pending?.role && this.pending?.cwd
        ? "Одобрить и создать"
        : "Одобрить";
      button.hidden = decided;
    }
  }

  hideApproval() {
    const box = this.root?.querySelector("#agent-approval");
    if (box) box.hidden = true;
    this.approvalInfo = null;
  }

  async createSession() {
    const role = this.root.querySelector("#agent-role").value;
    const cwd = this.root.querySelector("#agent-cwd").value.trim();
    if (!role || !cwd) {
      this.showError("Нужны роль и каталог");
      return;
    }
    this.showError("");
    this.hideApproval();
    this.pending = null;
    try {
      const payload = await createAgentSession({ role, cwd });
      await this.loadSessions();
      await this.selectSession(payload?.session ?? payload);
    } catch (problem) {
      const approvalId =
        problem.approvalId ??
        problem.payload?.approval_id ??
        problem.payload?.error?.approval_id;
      if (approvalId) {
        this.pending = { role, cwd, approvalId };
        this.showApproval(approvalId);
        return;
      }
      this.showError(`Сессия не создана: ${problem.message ?? problem}`);
    }
  }

  async approveAndCreate() {
    const pending = this.pending;
    const approvalId = pending?.approvalId ?? this.approvalInfo?.approvalId;
    if (!approvalId) return;
    const button = this.root.querySelector("#agent-approve");
    button.disabled = true;
    this.showError("");
    try {
      const approval = await approveAgentApproval(approvalId);
      if (approval && typeof approval === "object") {
        this.showApproval(approvalId, approval);
      }
      if (pending?.role && pending?.cwd) {
        const payload = await createAgentSession({
          role: pending.role,
          cwd: pending.cwd,
          approvalId,
        });
        await this.loadSessions();
        await this.selectSession(payload?.session ?? payload);
      } else if (this.current && !this.busy) {
        await this.loadTurns();
      }
      this.hideApproval();
      this.pending = null;
    } catch (problem) {
      this.showError(`Одобрение не удалось: ${problem.message ?? problem}`);
    } finally {
      button.disabled = false;
    }
  }

  showError(message) {
    const error = this.root?.querySelector("#agent-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async loadSessions() {
    this.showError("");
    const list = this.root.querySelector("#agent-sessions");
    list.replaceChildren();
    try {
      const payload = await listAgentSessions();
      const sessions = payload.sessions ?? [];
      if (sessions.length === 0) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent = "Сессий нет. Создайте через hellen-agent CLI.";
        list.append(empty);
        return;
      }
      for (const session of sessions) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "session-button";
        button.textContent = `${session.id} · ${session.role} · rev=${session.role_rev ?? "—"}`;
        button.addEventListener("click", () => {
          void this.selectSession(session);
        });
        list.append(button);
      }
      if (!this.current) {
        await this.selectSession(sessions[0]);
      }
    } catch (problem) {
      this.showError(this.errorText("Рантайм недоступен", problem));
    }
  }

  async selectSession(value) {
    const id = typeof value === "string" ? value : value?.id;
    if (!id) return;
    if (typeof value === "object" && value.kind && value.kind !== "session") {
      return;
    }
    if (this.selecting) return;
    if (this.current === id && !this.lastLoadError) return;
    this.selecting = true;
    this.current = id;
    this.lastLoadError = false;
    this.showError("");
    this.root.querySelector("#agent-session").textContent = `Сессия ${id}`;
    const input = this.root.querySelector("#agent-input");
    const send = this.root.querySelector("#agent-send");
    const file = this.root.querySelector("#agent-file");
    input.disabled = false;
    send.disabled = false;
    if (file) file.disabled = false;
    input.placeholder = "Сообщение агенту";
    try {
      await this.loadTurns();
    } finally {
      this.selecting = false;
    }
  }

  async loadTurns() {
    if (!this.current) return;
    const messages = this.root.querySelector("#agent-messages");
    messages.replaceChildren();
    this.clearSelection();
    try {
      const [linePayload, turnsPayload, summariesPayload] = await Promise.all([
        getAgentLine(this.current),
        getAgentTurns(this.current),
        listAgentRangeSummaries(this.current).catch(() => ({ summaries: [] })),
      ]);
      this.allTurns = turnsPayload.turns ?? [];
      this.summaries = summariesPayload.summaries ?? [];
      const byId = new Map(this.allTurns.map((turn) => [turn.id, turn]));
      const lineTurns = (linePayload.turns ?? [])
        .map((item) => (typeof item === "string" ? byId.get(item) : item))
        .filter(Boolean);
      this.lineTurns = lineTurns;
      this.line = {
        ...linePayload,
        turns: lineTurns.map((turn) => turn.id),
      };
      const stepEntries = await Promise.all(
        lineTurns
          .filter((turn) => turn.author === "agent")
          .map(async (turn) => {
            try {
              const payload = await getAgentSteps(this.current, turn.id);
              return [turn.id, payload.steps ?? []];
            } catch {
              return [turn.id, []];
            }
          }),
      );
      this.stepsByTurn = new Map(stepEntries);
      if (lineTurns.length === 0) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent = "В линии пока нет сообщений.";
        messages.append(empty);
      }
      lineTurns.forEach((turn, index) => {
        messages.append(this.message(turn, index));
      });
      this.renderSummaries();
      this.updateContext();
      messages.scrollTop = messages.scrollHeight;
    } catch (problem) {
      this.lastLoadError = true;
      this.showError(this.errorText("История недоступна", problem));
    }
  }

  errorText(prefix, problem) {
    if (problem?.status === 429) {
      return "Слишком много запросов. Подожди пару секунд.";
    }
    return `${prefix}: ${problem?.message ?? problem}`;
  }

  message(turn, index = 0) {
    const row = document.createElement("article");
    row.className = `message ${turn.author}`;
    row.dataset.turnId = turn.id;

    const meta = document.createElement("div");
    meta.className = "meta";
    const select = document.createElement("input");
    select.type = "checkbox";
    select.className = "range-select";
    select.checked = this.selected.has(turn.id);
    select.addEventListener("change", () => {
      if (select.checked) this.selected.add(turn.id);
      else this.selected.delete(turn.id);
      this.updateSelection();
    });
    meta.append(select, ` ${index + 1}. ${turn.author} · ${turn.created_at}`);

    const text = document.createElement("div");
    text.className = "message-text";
    text.textContent = turn.text;

    row.append(meta, text);
    const attachments = this.attachmentsElement(turn.attachments);
    if (attachments) row.append(attachments);
    if (turn.frame_id) {
      const frame = document.createElement("div");
      frame.className = "meta";
      frame.textContent = `frame ${turn.frame_id}`;
      row.append(frame);
    }

    const steps = this.stepsByTurn.get(turn.id) ?? [];
    if (steps.length > 0) {
      row.append(this.toolStepsElement(steps));
    }

    const siblings = this.allTurns.filter((item) => item.parent_id === turn.parent_id);
    if (siblings.length > 1) {
      const branches = document.createElement("div");
      branches.className = "meta";
      branches.append("ветки: ");
      siblings.forEach((sibling, branchIndex) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "session-button";
        button.textContent = sibling.id === turn.id ? `● ${branchIndex + 1}` : `${branchIndex + 1}`;
        button.title = sibling.text.slice(0, 120);
        button.addEventListener("click", () => {
          void this.setTip(sibling.id);
        });
        branches.append(button, " ");
      });
      row.append(branches);
    }
    return row;
  }

  attachmentsElement(attachments) {
    const refs = Array.isArray(attachments) ? attachments : [];
    if (refs.length === 0) return null;
    const box = document.createElement("div");
    box.className = "attachments";
    for (const ref of refs) {
      if (!ref?.sha256) continue;
      const figure = document.createElement("figure");
      figure.className = "attachment";
      const mediaType = ref.media_type ?? "application/octet-stream";
      if (mediaType.startsWith("image/")) {
        const img = document.createElement("img");
        img.src = blobUrl(ref.sha256);
        img.alt = `attachment ${mediaType}`;
        img.loading = "lazy";
        img.addEventListener("error", () => figure.classList.add("failed"));
        figure.append(img);
      } else {
        const link = document.createElement("a");
        link.href = blobUrl(ref.sha256);
        link.textContent = mediaType;
        figure.append(link);
      }
      const caption = document.createElement("figcaption");
      caption.textContent = `${mediaType} · ${ref.size ?? "?"} B · ${ref.sha256.slice(0, 12)}`;
      figure.append(caption);
      box.append(figure);
    }
    return box.childElementCount > 0 ? box : null;
  }

  attachmentRefs() {
    return this.pendingAttachments.map((item) => ({
      sha256: item.sha256,
      media_type: item.media_type,
      size: item.size,
    }));
  }

  async uploadSelectedFiles(files) {
    if (!this.current || !files || files.length === 0) return;
    const input = this.root.querySelector("#agent-file");
    this.showError("");
    for (const file of files) {
      if (!file.type.startsWith("image/")) {
        this.showError(`Файл ${file.name}: поддерживаются только изображения`);
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        this.showError(`Файл ${file.name} больше 10 МБ`);
        continue;
      }
      try {
        this.context?.status?.(`загрузка ${file.name}…`);
        const uploaded = await uploadBlob({
          mediaType: file.type,
          dataBase64: await fileToBase64(file),
        });
        if (!this.pendingAttachments.some((item) => item.sha256 === uploaded.sha256)) {
          this.pendingAttachments.push({
            sha256: uploaded.sha256,
            media_type: uploaded.media_type,
            size: uploaded.size,
            name: file.name,
          });
        }
        this.renderAttachments();
        this.context?.status?.(`изображение прикреплено: ${file.name}`);
      } catch (problem) {
        this.showError(`Загрузка ${file.name} не удалась: ${this.attachmentErrorText(problem)}`);
      }
    }
    if (input) input.value = "";
  }

  attachmentErrorText(problem) {
    if (problem?.status === 413 || problem?.code === "blob_too_large") {
      return "файл слишком большой";
    }
    if (problem?.status === 403) {
      return "нет прав на загрузку файла";
    }
    if (problem?.status === 400) {
      return `некорректный файл: ${problem.message ?? problem}`;
    }
    return problem?.message ?? String(problem);
  }

  renderAttachments() {
    const box = this.root?.querySelector("#agent-attachments");
    if (!box) return;
    box.replaceChildren();
    box.hidden = this.pendingAttachments.length === 0;
    for (const attachment of this.pendingAttachments) {
      const item = document.createElement("div");
      item.className = "attachment";
      const img = document.createElement("img");
      img.src = blobUrl(attachment.sha256);
      img.alt = attachment.name ?? attachment.media_type;
      img.loading = "lazy";
      const caption = document.createElement("span");
      caption.textContent = `${attachment.name ?? attachment.media_type} · ${attachment.size} B`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = "Убрать вложение";
      remove.addEventListener("click", () => {
        this.pendingAttachments = this.pendingAttachments.filter(
          (entry) => entry.sha256 !== attachment.sha256,
        );
        this.renderAttachments();
      });
      item.append(img, caption, remove);
      box.append(item);
    }
  }

  clearAttachments() {
    this.pendingAttachments = [];
    this.renderAttachments();
    const input = this.root?.querySelector("#agent-file");
    if (input) input.value = "";
  }

  appendImageRefs(container, refs) {
    for (const ref of refs) {
      const figure = document.createElement("figure");
      figure.className = "tool-image";
      const img = document.createElement("img");
      img.src = blobUrl(ref.sha256);
      img.alt = `tool image ${ref.media_type}`;
      img.loading = "lazy";
      img.addEventListener("error", () => figure.classList.add("failed"));
      const caption = document.createElement("figcaption");
      caption.textContent =
        `${ref.media_type}${ref.size != null ? ` · ${ref.size} B` : ""} · ` +
        `${ref.sha256.slice(0, 12)}`;
      figure.append(img, caption);
      container.append(figure);
    }
  }

  imageRefsElement(refs) {
    if (!refs || refs.length === 0) return null;
    const box = document.createElement("div");
    box.className = "tool-images";
    this.appendImageRefs(box, refs);
    return box;
  }

  toolStepsElement(steps) {
    const box = document.createElement("div");
    box.className = "tool-steps";
    for (const step of steps) {
      const call = step.tool_call ?? {};
      const result = step.tool_result ?? {};
      const ok = result.ok !== false;
      const row = document.createElement("div");
      row.className = "tool-step";
      row.classList.toggle("failed", !ok);
      const header = document.createElement("div");
      header.className = "meta";
      header.textContent = `tool ${result.name || call.name || "?"} · ${ok ? "ok" : "error"}`;
      const body = document.createElement("div");
      body.className = "message-text";
      const value = ok ? result.output : result.error ?? result.output;
      body.textContent = formatToolValue(value);
      row.append(header, body);
      const images = this.imageRefsElement(extractImageRefs(value));
      if (images) row.append(images);
      box.append(row);
    }
    return box;
  }

  async setTip(turnId) {
    if (!this.current) return;
    this.showError("");
    try {
      await setAgentLineTip(this.current, turnId);
      await this.loadTurns();
    } catch (problem) {
      this.showError(`Ветка не выбрана: ${problem.message ?? problem}`);
    }
  }

  clearSelection() {
    this.selected.clear();
    this.root?.querySelectorAll(".range-select").forEach((box) => {
      box.checked = false;
    });
    this.updateSelection();
  }

  updateSelection() {
    const count = this.selected.size;
    const label = this.root?.querySelector("#agent-selection");
    const button = this.root?.querySelector("#agent-summarize");
    if (label) {
      label.textContent = count === 0 ? "диапазон не выбран" : `выбрано: ${count}`;
    }
    if (button) button.disabled = count === 0;
  }

  updateContext() {
    const box = this.root?.querySelector("#agent-context");
    if (!box) return;
    const lineTurns = this.lineTurns ?? [];
    const chars = lineTurns.reduce(
      (total, turn) => total + (turn.text?.length ?? 0),
      0,
    );
    if (chars >= this.threshold) {
      box.hidden = false;
      box.textContent =
        `Контекст линии: ${chars} символов, порог ${this.threshold}. ` +
        "Выберите непрерывный диапазон и сожмите — автоматически не сжимается.";
    } else {
      box.hidden = true;
      box.textContent = "";
    }
  }

  renderSummaries() {
    const list = this.root?.querySelector("#agent-summaries");
    if (!list) return;
    list.replaceChildren();
    for (const summary of this.summaries) {
      const card = document.createElement("article");
      card.className = "card";
      const title = document.createElement("h3");
      title.textContent = `range summary · ${summary.ratio ?? "?"} · ${summary.turns.length} turns`;
      const text = document.createElement("div");
      text.className = "summary";
      text.textContent = summary.text;
      card.append(title, text);
      if (summary.orphaned) {
        const badgeNode = document.createElement("span");
        badgeNode.className = "badge readonly";
        badgeNode.textContent = "orphaned";
        card.append(badgeNode);
      }
      list.append(card);
    }
  }

  async summarizeSelection() {
    if (!this.current || this.busy) return;
    const lineIds = this.line?.turns ?? [];
    const indices = lineIds
      .map((turnId, index) => (this.selected.has(turnId) ? index : -1))
      .filter((index) => index >= 0);
    if (indices.length === 0) {
      this.showError("Выберите диапазон в линии");
      return;
    }
    const start = Math.min(...indices);
    const end = Math.max(...indices);
    if (indices.length !== end - start + 1) {
      this.showError("Диапазон должен быть непрерывным");
      return;
    }
    const ratio = Number(this.root.querySelector("#agent-ratio").value) / 100;
    if (!(ratio > 0 && ratio < 1)) {
      this.showError("Сжатие должно быть от 1 до 90%");
      return;
    }
    const turns = lineIds.slice(start, end + 1);
    this.showError("");
    this.busy = true;
    try {
      await createAgentRangeSummary(this.current, turns, ratio);
      await this.loadTurns();
    } catch (problem) {
      this.showError(`Выжимка не создана: ${problem.message ?? problem}`);
    } finally {
      this.busy = false;
    }
  }

  async send() {
    if (!this.current || this.busy) return;
    const input = this.root.querySelector("#agent-input");
    const send = this.root.querySelector("#agent-send");
    const text = input.value.trim();
    if (!text) return;
    const attachments = this.attachmentRefs();

    this.busy = true;
    input.disabled = true;
    send.disabled = true;
    this.showError("");
    const messages = this.root.querySelector("#agent-messages");
    let agentRow = null;
    let agentText = null;
    const toolRows = new Map();
    let toolSeq = 0;

    const ensureAgentRow = () => {
      if (agentRow !== null) return;
      agentRow = document.createElement("article");
      agentRow.className = "message agent";
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = "agent · streaming";
      agentText = document.createElement("div");
      agentText.className = "message-text";
      agentRow.append(meta, agentText);
      messages.append(agentRow);
    };

    const ensureToolRow = (call = {}, result = {}) => {
      const id = call.id || result.call_id || `tool-${++toolSeq}`;
      let entry = toolRows.get(id);
      if (!entry) {
        const row = document.createElement("article");
        row.className = "message agent tool";
        row.dataset.toolCallId = id;
        const meta = document.createElement("div");
        meta.className = "meta";
        const body = document.createElement("div");
        body.className = "message-text";
        const images = document.createElement("div");
        images.className = "tool-images";
        images.hidden = true;
        row.append(meta, body, images);
        entry = { row, meta, body, images };
        toolRows.set(id, entry);
        messages.append(row);
      }
      return entry;
    };

    try {
      await streamAgentMessage(this.current, text, (event) => {
        if (event.type === "user") {
          messages.append(this.message(event.turn));
        } else if (event.type === "delta") {
          ensureAgentRow();
          agentText.textContent += event.text;
        } else if (event.type === "tool_call") {
          const call = event.tool_call ?? {};
          const entry = ensureToolRow(call);
          entry.meta.textContent = `tool ${call.name ?? "?"} · running`;
          entry.body.textContent = formatToolValue(call.arguments);
          entry.images.replaceChildren();
          entry.images.hidden = true;
          this.context?.status?.(`tool ${call.name ?? "?"}…`);
        } else if (event.type === "tool_result") {
          const result = event.tool_result ?? {};
          const call = event.tool_call ?? {};
          const entry = ensureToolRow(call, result);
          const name = result.name || call.name || "?";
          const ok = result.ok !== false;
          entry.meta.textContent = `tool ${name} · ${ok ? "ok" : "error"}`;
          const value = ok ? result.output : result.error ?? result.output;
          entry.body.textContent = formatToolValue(value);
          entry.images.replaceChildren();
          const refs = extractImageRefs(value);
          if (refs.length > 0) {
            this.appendImageRefs(entry.images, refs);
            entry.images.hidden = false;
          } else {
            entry.images.hidden = true;
          }
          entry.row.classList.toggle("failed", !ok);
          this.context?.status?.(`tool ${name}: ${ok ? "ok" : "error"}`);
        } else if (event.type === "done") {
          ensureAgentRow();
          if (!agentText.textContent && event.turn?.text) {
            agentText.textContent = event.turn.text;
          }
          if (agentRow !== null) {
            const frameLine = document.createElement("div");
            frameLine.className = "meta";
            frameLine.textContent = `frame ${event.frame_id}`;
            agentRow.append(frameLine);
            if (event.usage) {
              const tokens = document.createElement("div");
              tokens.className = "meta";
              tokens.textContent =
                `tokens ${event.usage.total_tokens} ` +
                `(${event.usage.prompt_tokens}+${event.usage.completion_tokens})`;
              agentRow.append(tokens);
            }
          }
        } else if (event.type === "error") {
          throw new Error(event.message || event.code || "stream error");
        }
        messages.scrollTop = messages.scrollHeight;
      }, { attachments });
      input.value = "";
      this.clearAttachments();
      await this.loadTurns();
    } catch (problem) {
      this.showError(`Отправка не удалась: ${problem.message ?? problem}`);
      await this.loadTurns();
    } finally {
      this.busy = false;
      input.disabled = false;
      send.disabled = false;
      input.focus();
    }
  }

  focusComposer() {
    const input = this.root?.querySelector("#agent-input");
    if (input && !input.disabled) input.focus();
  }

  handleRuntimeEvent(event) {
    const type = event?.type;
    const data = event?.data ?? {};
    if (type === "approval.created") {
      const approvalId = data.approval_id ?? data.id;
      if (!approvalId) return;
      this.showApproval(approvalId, {...data, sessionId: data.session_id});
      if (!data.session_id && data.role && data.cwd) {
        this.pending = { role: data.role, cwd: data.cwd, approvalId };
      } else {
        this.pending = null;
      }
      this.context?.status?.(`одобрение: ${approvalId}`);
      return;
    }
    if (type === "approval.decided") {
      const approvalId = data.id ?? data.approval_id;
      if (approvalId) {
        this.showApproval(approvalId, {...data, detailsLoaded: true});
      } else {
        this.hideApproval();
      }
      this.pending = null;
      this.context?.status?.(`одобрение ${approvalId ?? ""} решено`);
      if (this.current && data.session_id === this.current) {
        this.scheduleTurnsReload();
      }
      return;
    }
    if (type === "session.created") {
      const id = data.id ?? data.session_id ?? "";
      this.context?.status?.(`сессия создана: ${id}`);
      this.scheduleSessionsReload();
      return;
    }
    if (type === "session.message_sent") {
      const id = data.session_id ?? "";
      this.context?.status?.(`сообщение сохранено: ${id}`);
      if (id && id === this.current) {
        this.scheduleTurnsReload();
      }
      return;
    }
    if (type === "agent.created" || type === "agent.status" || type === "agent.result") {
      this.updateAgent(data);
    }
  }

  updateAgent(data) {
    const id = data?.agent_id;
    if (!id) return;
    const previous = this.agents.get(id) ?? { agent_id: id };
    const next = { ...previous, ...data };
    if (data?.result && typeof data.result === "object") {
      next.result = data.result;
    }
    this.agents.set(id, next);
    this.renderAgents();
    const status = next.status ?? "unknown";
    this.context?.status?.(`agent ${id}: ${status}`);
  }

  renderAgents() {
    const box = this.root?.querySelector("#agent-agents");
    if (!box) return;
    box.replaceChildren();
    const count = this.root.querySelector("#agent-agents-count");
    if (count) count.textContent = `${this.agents.size}`;
    for (const agent of this.agents.values()) {
      const card = document.createElement("article");
      card.className = "card agent-card";
      const title = document.createElement("h3");
      title.textContent = `${agent.kind ?? agent.mode ?? "agent"} · ${agent.agent_id}`;
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = [
        agent.status ?? "unknown",
        agent.role ? `role=${agent.role}` : "",
        agent.project ? `project=${agent.project}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const result = document.createElement("div");
      result.className = "summary";
      const text = agent.result?.text ?? agent.result?.error ?? agent.report?.text ?? "";
      result.textContent = text || "—";
      card.append(title, meta, result);
      box.append(card);
    }
  }

  setSession(entity) {
    void this.selectSession(entity);
  }
}
