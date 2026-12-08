import {
  approveAgentApproval,
  createAgentSession,
  getAgentTurns,
  getEntity,
  listAgentRoles,
  listAgentSessions,
  listEntities,
  streamAgentMessage,
} from "./api.js";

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
      <div id="agent-approval" class="notice" hidden>
        <span id="agent-approval-text"></span>
        <button type="button" id="agent-approve">Одобрить и создать</button>
      </div>
      <div id="agent-sessions" class="session-list"></div>
      <div id="agent-session" class="muted">Сессия не выбрана</div>
      <div id="agent-error" class="error" hidden></div>
      <div id="agent-messages" class="messages" aria-live="polite"></div>
      <div class="composer">
        <textarea id="agent-input" disabled placeholder="Выберите сессию"></textarea>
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
    this.root.querySelector("#agent-send").addEventListener("click", () => {
      void this.send();
    });
    this.root.querySelector("#agent-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void this.send();
      }
    });
    await this.loadRoles();
    await this.loadSessions();
  }

  async loadRoles() {
    const select = this.root.querySelector("#agent-role");
    select.replaceChildren();
    try {
      const payload = await listAgentRoles();
      const roles = payload.roles ?? [];
      if (roles.length === 0) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "нет ролей";
        select.append(option);
        select.disabled = true;
        return;
      }
      for (const role of roles) {
        const option = document.createElement("option");
        option.value = role.id;
        option.textContent = `${role.id} · rev=${role.rev}`;
        select.append(option);
      }
    } catch (problem) {
      this.showError(`Роли недоступны: ${problem.message ?? problem}`);
    }
  }

  showApproval(approvalId) {
    const box = this.root.querySelector("#agent-approval");
    box.hidden = false;
    this.root.querySelector("#agent-approval-text").textContent =
      `Требуется одобрение: ${approvalId}`;
  }

  hideApproval() {
    const box = this.root.querySelector("#agent-approval");
    box.hidden = true;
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
      await this.selectSession(payload.session);
    } catch (problem) {
      const approvalId = problem.payload?.error?.approval_id;
      if (approvalId) {
        this.pending = { role, cwd, approvalId };
        this.showApproval(approvalId);
        return;
      }
      this.showError(`Сессия не создана: ${problem.message ?? problem}`);
    }
  }

  async approveAndCreate() {
    if (!this.pending) return;
    const button = this.root.querySelector("#agent-approve");
    button.disabled = true;
    this.showError("");
    try {
      await approveAgentApproval(this.pending.approvalId);
      const payload = await createAgentSession({
        role: this.pending.role,
        cwd: this.pending.cwd,
        approvalId: this.pending.approvalId,
      });
      this.hideApproval();
      this.pending = null;
      await this.loadSessions();
      await this.selectSession(payload.session);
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
    } catch (problem) {
      this.showError(`Рантайм недоступен: ${problem.message ?? problem}`);
    }
  }

  async selectSession(value) {
    const id = typeof value === "string" ? value : value?.id;
    if (!id) return;
    if (typeof value === "object" && value.kind && value.kind !== "session") {
      this.showError(`Выбран ${value.kind}; выберите session`);
      return;
    }
    this.current = id;
    this.showError("");
    this.root.querySelector("#agent-session").textContent = `Сессия ${id}`;
    const input = this.root.querySelector("#agent-input");
    const send = this.root.querySelector("#agent-send");
    input.disabled = false;
    send.disabled = false;
    input.placeholder = "Сообщение агенту";
    await this.loadTurns();
  }

  async loadTurns() {
    if (!this.current) return;
    const messages = this.root.querySelector("#agent-messages");
    messages.replaceChildren();
    try {
      const payload = await getAgentTurns(this.current);
      for (const turn of payload.turns ?? []) {
        messages.append(this.message(turn));
      }
      messages.scrollTop = messages.scrollHeight;
    } catch (problem) {
      this.showError(`История недоступна: ${problem.message ?? problem}`);
    }
  }

  message(turn) {
    const row = document.createElement("article");
    row.className = `message ${turn.author}`;
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = `${turn.author} · ${turn.created_at}`;
    const text = document.createElement("div");
    text.className = "message-text";
    text.textContent = turn.text;
    row.append(meta, text);
    if (turn.frame_id) {
      const frame = document.createElement("div");
      frame.className = "meta";
      frame.textContent = `frame ${turn.frame_id}`;
      row.append(frame);
    }
    return row;
  }

  async send() {
    if (!this.current || this.busy) return;
    const input = this.root.querySelector("#agent-input");
    const send = this.root.querySelector("#agent-send");
    const text = input.value.trim();
    if (!text) return;

    this.busy = true;
    input.disabled = true;
    send.disabled = true;
    this.showError("");
    const messages = this.root.querySelector("#agent-messages");
    let agentRow = null;
    let agentText = null;
    let frameLine = null;

    try {
      await streamAgentMessage(this.current, text, (event) => {
        if (event.type === "user") {
          messages.append(this.message(event.turn));
        } else if (event.type === "delta") {
          if (agentRow === null) {
            agentRow = document.createElement("article");
            agentRow.className = "message agent";
            const meta = document.createElement("div");
            meta.className = "meta";
            meta.textContent = "agent · streaming";
            agentText = document.createElement("div");
            agentText.className = "message-text";
            agentRow.append(meta, agentText);
            messages.append(agentRow);
          }
          agentText.textContent += event.text;
        } else if (event.type === "done") {
          if (agentRow !== null) {
            frameLine = document.createElement("div");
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
      });
      input.value = "";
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

  setSession(entity) {
    void this.selectSession(entity);
  }
}
