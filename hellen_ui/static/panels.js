import { getEntity, listEntities } from "./api.js";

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
    this.session = null;
  }

  async mount(root, context) {
    await super.mount(root, context);
    this.root.innerHTML = `
      <div class="panel-head">
        <h2>Агент</h2>
        <span class="badge readonly">readonly</span>
      </div>
      <div id="agent-session" class="muted">Сессия не выбрана</div>
      <div class="notice">
        Рантайм агента ещё не подключён. Панель уже отделена контрактом
        <code>Panel</code>: сюда придёт чат, approvals и управление сессией.
      </div>
      <div class="composer">
        <textarea id="agent-input" disabled placeholder="Чат появится после подключения hellen-agent"></textarea>
        <button disabled>Отправить</button>
      </div>
    `;
  }

  setSession(entity) {
    if (!this.root) return;
    const label = this.root.querySelector("#agent-session");
    if (entity.kind !== "session") {
      this.session = null;
      label.textContent = `Выбран ${entity.kind} · ${entity.id}; выберите session`;
      return;
    }
    this.session = entity;
    const role = facetText(entity, "role", 120);
    label.textContent = `Сессия ${entity.id}${role ? ` · роль ${role}` : ""}`;
  }
}
