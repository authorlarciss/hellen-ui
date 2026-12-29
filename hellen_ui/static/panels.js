import {
  approvalDecisionLine,
  approvalErrorMessage,
  approvalMetaLines,
  approveAgentApproval,
  blobUrl,
  cancelSessionInbox,
  createAgentRangeSummary,
  createAgentSession,
  createArchive,
  createSessionCompaction,
  createSessionNote,
  createRole,
  debounce,
  deleteArchive,
  deleteArchiveEntity,
  deleteWorkspaceFile,
  denyAgentApproval,
  exportArchive,
  getAgentApproval,
  getArchive,
  getAgentLine,
  getAgentSession,
  getAgentSteps,
  getAgentTurns,
  getEntityGraph,
  getEntity,
  getModelSettings,
  getSessionShellJobOutput,
  importArchive,
  killSessionShellJob,
  listAgentApprovals,
  listAgentRangeSummaries,
  listAgentRoles,
  listAgentSessions,
  listAgents,
  listArchiveEntities,
  listArchives,
  listEntities,
  listSessionCompactions,
  listSessionInbox,
  listSessionInvocations,
  listSessionNotes,
  listSessionParticipants,
  listSessionShellJobs,
  listWorkspace,
  moveWorkspaceFile,
  queryArchives,
  queueSessionInbox,
  readWorkspaceFile,
  refreshArchiveStats,
  restoreArchive,
  similarArchiveEntities,
  restoreArchiveEntity,
  reviseSessionNote,
  setAgentLineTip,
  streamAgentMessage,
  updateArchive,
  updateArchiveStats,
  updateModelSettings,
  updateRole,
  updateSessionNote,
  uploadBlob,
  writeWorkspaceFile,
} from "./api.js";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const DEFAULT_CWD = "/work";
const DAY = 86400000;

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
  ["", "всё"],
  ["session", "разговоры"],
  ["turn", "сообщения"],
  ["turn_summary", "выжимки"],
  ["pin", "пины"],
  ["effect", "эффекты"],
  ["role", "роли"],
  ["policy", "политики"],
];

/* ── Pure helpers (экспортируются для node-тестов) ───────────────────── */

export function isSessionKind(kind) {
  const value = String(kind ?? "");
  return value === "session" || value.endsWith(".session");
}

export function sessionLabel(session) {
  const role = typeof session?.role === "string" ? session.role.trim() : "";
  return role || "разговор";
}

export function formatContextChars(chars) {
  const value = Number(chars) || 0;
  if (value >= 100000) return `${Math.round(value / 1000)}k симв.`;
  return `${value.toLocaleString("ru-RU")} симв.`;
}

export function timeLabel(iso, now = Date.now()) {
  if (!iso) return "";
  const stamp = Date.parse(iso);
  if (Number.isNaN(stamp)) return "";
  const date = new Date(stamp);
  const today = new Date(now);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (stamp >= start) {
    return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  if (stamp >= start - DAY) return "вчера";
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

export function sessionMeta(session, now = Date.now()) {
  const parts = [];
  const project = typeof session?.project === "string" ? session.project.trim() : "";
  const cwd = typeof session?.cwd === "string" ? session.cwd.trim() : "";
  if (project) parts.push(project);
  else if (cwd) parts.push(cwd.split("/").filter(Boolean).pop() ?? cwd);
  const when = timeLabel(session?.created_at, now);
  if (when) parts.push(when);
  return parts.join(" · ") || "—";
}

const KIND_LABELS = {
  session: "разговор",
  turn: "сообщение",
  turn_summary: "выжимка",
  artifact: "артефакт",
  pin: "пин",
  effect: "эффект",
  role: "роль",
  policy: "политика",
};

export function entityKindLabel(kind) {
  const value = String(kind ?? "");
  const tail = value.includes(".") ? value.split(".").pop() : value;
  return KIND_LABELS[tail] ?? (value || "объект");
}

export function contextModeLabel(value) {
  if (value === "dynamic") return "динамика";
  if (value === "static") return "статика";
  return "—";
}

function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === "string" && item.trim().length > 0);
}

function nullableNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function profileFromRole(role) {
  const depth = Number(role?.max_depth);
  return {
    declared: false,
    source: "legacy",
    tools: stringList(role?.tools),
    capabilities: [],
    context_limit: null,
    max_depth: Number.isFinite(depth) && depth > 0 ? depth : null,
    workspace_scope: null,
    architecture: "",
  };
}

export function effectiveSessionProfile(session, role = null) {
  const raw = session?.profile;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return {
      declared: true,
      source: "profile",
      tools: stringList(raw.tools),
      capabilities: stringList(raw.capabilities),
      context_limit: nullableNumber(raw.context_limit),
      max_depth: nullableNumber(raw.max_depth),
      workspace_scope:
        typeof raw.workspace_scope === "string" && raw.workspace_scope.trim()
          ? raw.workspace_scope
          : null,
      architecture: typeof raw.architecture === "string" ? raw.architecture : "",
    };
  }
  return profileFromRole(role);
}

export function findModelMetadata(capabilities, role) {
  const modelId = typeof role?.model === "string" ? role.model.trim().toLowerCase() : "";
  if (!modelId) return null;
  const models = Array.isArray(capabilities?.models) ? capabilities.models : [];
  return (
    models.find((item) => {
      if (!item || typeof item !== "object") return false;
      return [item.key, item.model, item.provider_id].some(
        (value) =>
          typeof value === "string" && value.trim().toLowerCase() === modelId,
      );
    }) ?? null
  );
}

export function formatModelTools(value) {
  if (Array.isArray(value)) {
    return value.length > 0 ? value.map(String).join(", ") : "—";
  }
  if (typeof value === "boolean") return value ? "включены" : "выключены";
  if (typeof value === "string") return value.trim() || "—";
  if (value && typeof value === "object") return JSON.stringify(value);
  return "—";
}

function sessionStamp(session) {
  const stamp = Date.parse(session?.created_at ?? "");
  return Number.isNaN(stamp) ? null : stamp;
}

function compareSessions(a, b) {
  const left = sessionStamp(a);
  const right = sessionStamp(b);
  if (left !== null && right !== null) return right - left;
  if (left !== null) return -1;
  if (right !== null) return 1;
  return 0;
}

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

const TOOL_DESCRIPTION_LIMIT = 240;
const TOOL_VALUE_LIMIT = 4000;

export function truncateText(value, limit = TOOL_DESCRIPTION_LIMIT) {
  const text = String(value ?? "");
  if (!Number.isFinite(limit) || limit <= 0 || text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1))}…`;
}

export function normalizeDescriptionSource(value) {
  const source = String(value ?? "").trim().toLowerCase();
  if (source === "agent" || source === "tool" || source === "generator" || source === "none") {
    return source;
  }
  return "none";
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function resolveToolPresentation({ step = null, call = null, result = null, event = null } = {}) {
  const toolCall = step?.tool_call ?? call ?? event?.tool_call ?? {};
  const toolResult = step?.tool_result ?? result ?? event?.tool_result ?? {};
  const spec = step?.tool_spec ?? step?.spec ?? toolCall?.spec ?? toolCall?.tool_spec ??
    event?.spec ?? event?.tool_spec ?? toolResult?.spec ?? null;
  const name =
    firstText(toolResult?.name, toolCall?.name, step?.name, event?.name, result?.name) || "tool";
  let description = firstText(
    step?.description,
    toolCall?.description,
    toolResult?.description,
    event?.description,
    result?.description,
  );
  let inferredSource = "";
  if (!description) {
    const specDescription = firstText(spec?.description);
    if (specDescription) {
      description = specDescription;
      inferredSource = "tool";
    }
  }
  const explicitSource =
    step?.description_source ??
    toolCall?.description_source ??
    toolResult?.description_source ??
    event?.description_source ??
    result?.description_source;
  const source = description
    ? normalizeDescriptionSource(explicitSource ?? inferredSource)
    : "none";
  return {
    name: truncateText(name, 120),
    description: truncateText(description || name || "tool", TOOL_DESCRIPTION_LIMIT),
    source,
    hasDescription: Boolean(description),
  };
}

function normalizeToolStatus(value) {
  const status = String(value ?? "").trim().toLowerCase();
  if (status === "ok" || status === "partial" || status === "unknown" || status === "error") {
    return status;
  }
  return "";
}

export function resolveToolStatus({ step = null, call = null, result = null, event = null, pending = false } = {}) {
  const toolResult = step?.tool_result ?? result ?? event?.tool_result ?? {};
  const toolCall = step?.tool_call ?? call ?? event?.tool_call ?? {};
  const rawStatus =
    toolResult?.status ??
    step?.status ??
    toolCall?.status ??
    event?.status ??
    result?.status;
  const normalized = normalizeToolStatus(rawStatus);
  if (normalized) return normalized;
  if (pending) return "unknown";
  if (toolResult?.ok === false || step?.ok === false || result?.ok === false) return "error";
  return "ok";
}

export function resolveToolErrorCode({ step = null, call = null, result = null, event = null } = {}) {
  const toolResult = step?.tool_result ?? result ?? event?.tool_result ?? {};
  const toolCall = step?.tool_call ?? call ?? event?.tool_call ?? {};
  return (
    firstText(
      toolResult?.error_code,
      step?.error_code,
      toolCall?.error_code,
      event?.error_code,
      result?.error_code,
    ) || null
  );
}

export function normalizeTurnStatus(value) {
  const status = String(value ?? "").trim().toLowerCase();
  if (
    status === "complete" ||
    status === "partial" ||
    status === "interrupted" ||
    status === "failed"
  ) {
    return status;
  }
  return "complete";
}

export function resolveTurnLifecycle(source = {}) {
  const turn = source?.turn ?? source ?? {};
  const status = normalizeTurnStatus(turn.status ?? source?.status);
  const finishReason = firstText(turn.finish_reason, source?.finish_reason) || null;
  const errorCode = firstText(turn.error_code, source?.error_code) || null;
  return { status, finishReason, errorCode };
}

export function normalizeParticipants(input) {
  const raw = Array.isArray(input)
    ? input
    : input?.participants ?? input?.items ?? input?.participants_by_id ?? input?.by_id ?? [];
  const values = Array.isArray(raw) ? raw : Object.values(raw ?? {});
  const map = new Map();
  for (const item of values) {
    if (!item || typeof item !== "object") continue;
    const id = item.participant_id ?? item.id;
    if (!id) continue;
    const status = item.status === "disabled" ? "disabled" : "active";
    map.set(id, {
      ...item,
      participant_id: String(id),
      id: String(id),
      kind: item.kind === "user" ? "user" : item.kind === "agent" ? "agent" : String(item.kind ?? "agent"),
      display_name: String(item.display_name ?? id),
      status,
      implicit: Boolean(item.implicit),
    });
  }
  return [...map.values()];
}

export function effectiveParticipants(input, session = null) {
  const direct = normalizeParticipants(input);
  if (direct.length > 0) return direct;
  const fromSession = normalizeParticipants(session?.participants ?? session?.participants_by_id ?? null);
  if (fromSession.length > 0) return fromSession;
  return [
    {
      participant_id: "user",
      id: "user",
      kind: "user",
      display_name: "User",
      status: "active",
      implicit: true,
    },
  ];
}

export function participantDisplayName(participants, participantId, fallback = null) {
  if (!participantId) return fallback ?? "";
  const list = Array.isArray(participants) ? participants : [];
  const found = list.find((item) => (item.participant_id ?? item.id) === participantId);
  if (found?.display_name) return found.display_name;
  if (fallback) return fallback;
  if (participantId === "user") return "User";
  if (participantId === "agent") return "agent";
  return String(participantId);
}

export function dedupeInvocations(items = []) {
  const map = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== "object") continue;
    const id = item.invocation_id ?? item.id;
    if (!id) continue;
    map.set(id, { ...(map.get(id) ?? {}), ...item, invocation_id: String(id), id: String(id) });
  }
  return [...map.values()];
}

export function normalizeInvocations(input) {
  const raw = Array.isArray(input)
    ? input
    : input?.invocations ?? input?.items ?? [];
  return dedupeInvocations(Array.isArray(raw) ? raw : Object.values(raw ?? {}));
}

export function invocationPath(invocation) {
  const from = invocation?.from_participant_id || "—";
  const target =
    invocation?.target_participant_id || invocation?.participant_id || "?";
  return `${from} → ${target}`;
}

export function invocationStatusLabel(status) {
  const value = String(status ?? "").trim().toLowerCase();
  if (value === "queued" || value === "running" || value === "completed" || value === "failed") {
    return value;
  }
  return value || "unknown";
}

export function invocationErrorText(invocation) {
  const code = invocation?.error_code;
  const error = invocation?.error;
  if (code && error) return `${code}: ${error}`;
  return code || error || "";
}

export function normalizeCompactions(input) {
  const nested =
    input?.compaction ??
    input?.checkpoint ??
    (input && typeof input === "object" && (input.id || input.checkpoint_id) ? input : null);
  const raw = Array.isArray(input)
    ? input
    : nested
      ? [nested]
      : input?.compactions ?? input?.checkpoints ?? input?.items ?? [];
  const map = new Map();
  for (const item of Array.isArray(raw) ? raw : Object.values(raw ?? {})) {
    if (!item || typeof item !== "object") continue;
    const id = item.id ?? item.checkpoint_id;
    if (!id) continue;
    map.set(String(id), {
      ...(map.get(String(id)) ?? {}),
      ...item,
      id: String(id),
      checkpoint_id: String(item.checkpoint_id ?? id),
    });
  }
  return [...map.values()];
}

export function parseCompactionPrefix(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text);
  return text.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
}

export function compactionStatusLabel(status) {
  const value = String(status ?? "").trim().toLowerCase();
  if (
    value === "active" ||
    value === "sealed" ||
    value === "superseded" ||
    value === "stale" ||
    value === "unknown"
  ) {
    return value;
  }
  return value || "unknown";
}

export function compactionErrorMessage(problem, action = "Compaction") {
  const status = problem?.status;
  const code = problem?.code;
  if (status === 403 || code === "forbidden") return `${action}: нет прав (403)`;
  if (
    status === 404 ||
    code === "compaction_not_found" ||
    code === "session_not_found" ||
    code === "participant_not_found"
  ) {
    return `${action}: не найдено (404)`;
  }
  if (status === 400 || code === "bad_request") return `${action}: ошибка валидации (400)`;
  if (status === 409 || code === "compaction_exists") return `${action}: конфликт (409)`;
  return `${action}: ${problem?.message ?? problem}`;
}

export function normalizeShellJobs(input) {
  const raw = Array.isArray(input) ? input : input?.jobs ?? input?.items ?? [];
  const map = new Map();
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item !== "object") continue;
    const id = item.id ?? item.job_id;
    if (!id) continue;
    map.set(String(id), { ...(map.get(String(id)) ?? {}), ...item, id: String(id), job_id: String(item.job_id ?? id) });
  }
  return [...map.values()];
}

export function shellJobStatusLabel(status) {
  const value = String(status ?? "").trim().toLowerCase();
  if (
    value === "running" ||
    value === "completed" ||
    value === "failed" ||
    value === "killed"
  ) {
    return value;
  }
  return value || "unknown";
}

export function shellJobErrorMessage(problem, action = "Shell job") {
  const status = problem?.status;
  const code = problem?.code;
  if (status === 403 || code === "forbidden") return `${action}: нет прав (403)`;
  if (status === 404 || code === "not_found" || code === "session_not_found") {
    return `${action}: не найдено (404)`;
  }
  if (status === 409 || code === "shell_job_not_running") return `${action}: job не running (409)`;
  if (status === 400 || code === "bad_request") return `${action}: ошибка валидации (400)`;
  if (status === 503 || code === "shell_jobs_unavailable") return `${action}: недоступно (503)`;
  return `${action}: ${problem?.message ?? problem}`;
}

export function parseToolMaxResultTokens(raw) {
  const text = String(raw ?? "").trim();
  if (!text || text.toLowerCase() === "off" || text.toLowerCase() === "null") return null;
  const number = Number(text);
  if (!Number.isInteger(number) || number < 1) {
    throw new RangeError("tool_max_result_tokens must be a positive integer or off/empty");
  }
  return number;
}

export function normalizeNotes(input) {
  const nested =
    input?.note ??
    (input && typeof input === "object" && (input.id || input.note_id) ? input : null);
  const raw = Array.isArray(input)
    ? input
    : nested
      ? [nested]
      : input?.notes ?? input?.items ?? [];
  const map = new Map();
  for (const item of Array.isArray(raw) ? raw : Object.values(raw ?? {})) {
    if (!item || typeof item !== "object") continue;
    const id = item.id ?? item.note_id;
    if (!id) continue;
    map.set(String(id), {
      ...(map.get(String(id)) ?? {}),
      ...item,
      id: String(id),
      note_id: String(item.note_id ?? id),
    });
  }
  return [...map.values()];
}

export function noteVisibilityLabel(note) {
  const visibility = String(note?.visibility ?? "").trim().toLowerCase();
  if (visibility === "shared" || visibility === "participant" || visibility === "private") {
    return visibility;
  }
  const owner = String(note?.owner ?? "");
  if (owner.startsWith("participant:")) return "participant";
  if (owner === "shared" || !owner) return "shared";
  return "unknown";
}

export function noteErrorMessage(problem, action = "Note") {
  const status = problem?.status;
  const code = problem?.code;
  if (status === 403 || code === "forbidden") return `${action}: нет прав (403)`;
  if (status === 404 || code === "note_not_found" || code === "session_not_found") {
    return `${action}: не найдено (404)`;
  }
  if (status === 409 || code === "note_conflict" || code === "note_exists") {
    return `${action}: конфликт note (409)`;
  }
  if (status === 400 || code === "bad_request") return `${action}: ошибка валидации (400)`;
  if (status === 503 || code === "sessions_unavailable") return `${action}: недоступно (503)`;
  return `${action}: ${problem?.message ?? problem}`;
}

export function normalizeArchives(input) {
  const nested =
    input?.archive ??
    input?.card ??
    (input && typeof input === "object" && (input.archive_id || input.id) ? input : null);
  const raw = Array.isArray(input)
    ? input
    : nested
      ? [nested]
      : input?.archives ?? input?.items ?? input?.cards ?? [];
  const map = new Map();
  for (const item of Array.isArray(raw) ? raw : Object.values(raw ?? {})) {
    if (!item || typeof item !== "object") continue;
    const id = item.archive_id ?? item.id;
    if (!id) continue;
    map.set(String(id), {
      ...(map.get(String(id)) ?? {}),
      ...item,
      archive_id: String(id),
      id: String(id),
      primary_type_id: String(item.primary_type_id ?? item.type_id ?? item.type ?? ""),
    });
  }
  return [...map.values()];
}

export function normalizeQueryItems(input) {
  const raw = Array.isArray(input) ? input : input?.items ?? input?.entities ?? [];
  return raw
    .filter((item) => item && typeof item === "object" && item.id)
    .map((item) => ({
      ...item,
      id: String(item.id),
      archive_id: item.archive_id != null ? String(item.archive_id) : null,
      kind: item.kind != null ? String(item.kind) : null,
      object_ref: item.object_ref ?? item.ref ?? null,
      ref: item.ref ?? item.object_ref ?? null,
      score:
        typeof item.score === "number" && Number.isFinite(item.score) ? item.score : null,
    }));
}

export function normalizeSimilarHits(input) {
  const raw = Array.isArray(input) ? input : input?.hits ?? input?.items ?? [];
  return raw
    .filter((item) => item && typeof item === "object" && item.id)
    .map((item) => ({
      ...item,
      id: String(item.id),
      archive_id: item.archive_id != null ? String(item.archive_id) : null,
      score: typeof item.score === "number" && Number.isFinite(item.score) ? item.score : null,
    }));
}

export function archiveErrorMessage(problem, action = "Архив") {
  const status = problem?.status;
  const code = problem?.code;
  if (status === 403 || code === "forbidden") return `${action}: нет прав (403)`;
  if (status === 404 || code === "archive_not_found" || code === "entity_not_found") {
    return `${action}: не найдено (404)`;
  }
  if (code === "reference_in_use") return `${action}: reference_in_use (409)`;
  if (code === "entity_conflict") return `${action}: entity_conflict (409)`;
  if (code === "archive_empty") return `${action}: archive_empty (409)`;
  if (code === "archive_not_empty") return `${action}: archive_not_empty (409)`;
  if (code === "embedding_missing") return `${action}: embedding_missing (409)`;
  if (code === "model_mismatch") return `${action}: model_mismatch (409)`;
  if (code === "embedding_model_missing") return `${action}: embedding_model_missing (409)`;
  if (status === 409 || code === "archive_conflict" || code === "archive_exists") {
    return `${action}: конфликт rev/архива (409)`;
  }
  if (code === "archive_bundle_error") return `${action}: archive_bundle_error (400)`;
  if (status === 400 || code === "bad_request") return `${action}: ошибка валидации (400)`;
  if (status === 413) return `${action}: слишком большой запрос (413)`;
  if (status === 405 || code === "method_not_allowed") {
    return `${action}: метод не поддерживается (405)`;
  }
  if (status === 503 || code === "archives_unavailable") return `${action}: недоступно (503)`;
  return `${action}: ${problem?.message ?? problem}`;
}

export function formatBytes(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "—";
  if (number < 1024) return `${number} B`;
  if (number < 1024 * 1024) return `${(number / 1024).toFixed(1)} KiB`;
  if (number < 1024 * 1024 * 1024) return `${(number / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(number / (1024 * 1024 * 1024)).toFixed(1)} GiB`;
}

export function normalizeWorkspaceEntries(input) {
  const raw = Array.isArray(input) ? input : input?.entries ?? input?.items ?? [];
  return raw
    .filter((item) => item && typeof item === "object" && typeof item.name === "string" && item.name)
    .map((item) => ({
      ...item,
      name: String(item.name),
      type: ["dir", "file", "symlink", "other"].includes(item.type) ? item.type : "other",
      size:
        typeof item.size === "number" && Number.isFinite(item.size) && item.size >= 0
          ? item.size
          : null,
      readable: Boolean(item.readable),
    }));
}

export function workspaceEntryPath(base, name) {
  const root = String(base ?? "").trim();
  const clean = String(name ?? "").replace(/^\/+/, "");
  if (!root || root === ".") return clean;
  return clean ? `${root.replace(/\/+$/, "")}/${clean}` : root;
}

export function parentWorkspacePath(path) {
  const value = String(path ?? "").replace(/^\/+|\/+$/g, "");
  if (!value || value === ".") return ".";
  const parts = value.split("/").filter(Boolean);
  parts.pop();
  return parts.length ? parts.join("/") : ".";
}

export function workspaceErrorMessage(problem, action = "Workspace") {
  const status = problem?.status;
  const code = problem?.code;
  if (status === 403 || code === "forbidden" || code === "permission_denied") {
    return `${action}: нет прав (403)`;
  }
  if (status === 404 || code === "path_not_found" || code === "session_not_found" || code === "not_found") {
    return `${action}: не найдено (404)`;
  }
  if (code === "sha256_conflict") return `${action}: sha256_conflict (409)`;
  if (code === "destination_exists") return `${action}: destination_exists (409)`;
  if (status === 409) return `${action}: конфликт (409)`;
  if (status === 413 || code === "file_too_large") return `${action}: файл слишком большой (413)`;
  if (status === 415 || code === "binary_file") return `${action}: бинарный/не-UTF-8 файл (415)`;
  if (status === 503 || code === "workspace_unavailable" || code === "sessions_unavailable") {
    return `${action}: недоступно (503)`;
  }
  if (status === 400 || code === "bad_request" || code === "invalid_path" || code === "workspace_root_invalid") {
    return `${action}: ошибка валидации (400)`;
  }
  if (status === 405 || code === "method_not_allowed") {
    return `${action}: метод не поддерживается (405)`;
  }
  return `${action}: ${problem?.message ?? problem}`;
}

export function capabilityLabel(item) {
  if (item == null) return "";
  if (typeof item === "string") return item;
  if (typeof item !== "object") return String(item);
  const primary = item.name ?? item.id ?? item.key ?? item.title ?? item.kind;
  if (typeof primary === "string" && primary.trim()) return primary;
  if (typeof item.model === "string" && item.model.trim()) return item.model;
  if (typeof item.command === "string" && item.command.trim()) return item.command;
  return "";
}

export function dedupeApprovals(items = []) {
  const map = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== "object" || !item.id) continue;
    map.set(item.id, { ...(map.get(item.id) ?? {}), ...item, id: item.id });
  }
  return [...map.values()];
}

export function dedupeInboxItems(items = []) {
  const map = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== "object") continue;
    const id = item.message_id ?? item.id;
    if (!id) continue;
    map.set(id, { ...(map.get(id) ?? {}), ...item, message_id: id });
  }
  return [...map.values()];
}

export function isUserInputStep(step) {
  if (!step || typeof step !== "object") return false;
  return (
    step.kind === "user_input" ||
    step.type === "user_input" ||
    step.user_input != null ||
    (step.message_id != null && step.tool_call == null && step.tool_result == null)
  );
}

export function userInputStatusLabel(status) {
  if (status === "queued") return "queued";
  if (status === "cancelled") return "cancelled";
  if (status === "delivered" || !status) return "injected";
  return String(status);
}

export function newClientMessageId(prefix = "user-input") {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `${prefix}-${uuid}`;
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function extractImageRefs(value) {
  const found = new Map();
  const seen = new Set();
  const seenSha = new Set();
  const seenRef = (sha) => {
    if (seenSha.has(sha)) return true;
    seenSha.add(sha);
    return false;
  };
  const add = (ref) => {
    if (!ref?.sha256 || seenRef(ref.sha256)) return;
    found.set(ref.sha256, ref);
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

/* ── Archive ─────────────────────────────────────────────────────────── */

export class ArchivePanel extends Panel {
  constructor() {
    super({ id: "archive", title: "Архив" });
    this.state = { kind: "", text: "", includeDeleted: false, limit: 50, offset: 0 };
    this.selected = null;
    this.selectedDetail = null;
    this.total = null;
    this.currentArchiveId = null;
    this.archiveEntities = [];
    this.entitiesSeq = 0;
    this.archiveCatalog = [];
    this.archiveCatalogSeq = 0;
    this.archiveCatalogAvailable = true;
    this.archiveCatalogTotal = 0;
    this.archiveCatalogCount = 0;
    this.archiveCatalogState = {
      owner: "",
      status: "",
      favorite: "",
      title: "",
      sort_by: "updated_at",
      order: "desc",
      limit: 20,
      offset: 0,
    };
    this.selectedArchive = null;
    this.archiveQueryResults = [];
    this.archiveQueryLoading = false;
    this.archiveQueryError = "";
    this.similarResults = [];
    this.similarError = "";
    this.similarLoading = false;
    this.entityGraph = null;
    this.entityGraphError = "";
    this.entityGraphLoading = false;
    this.graphSeq = 0;
    this.dirty = false;
    this.railRoot = null;
    this.scheduleReload = debounce(() => {
      if (this.root && !this.root.hidden) void this.load();
    }, 250);
    this.scheduleArchiveCatalogReload = debounce(() => {
      if (this.root && !this.root.hidden) void this.reloadArchiveCatalogAndSelection();
    }, 250);
  }

  async mount(root, context) {
    await super.mount(root, context);
    this.railRoot = context?.rail?.archive ?? null;
    this.renderRail();
    this.root.innerHTML = `
      <div class="archive-head">
        <div>
          <h2>Архив</h2>
          <p class="muted">Память Hellen: разговоры, сообщения, артефакты. Архив только для чтения.</p>
        </div>
        <div class="archive-head-meta">
          <span id="archive-object-scope" class="pill" hidden></span>
          <span id="archive-total" class="pill">всего: —</span>
        </div>
      </div>
      <div id="archive-error" class="error" hidden></div>
      <section id="archive-catalog-section" class="archive-catalog-section">
        <div class="archive-catalog-head">
          <div>
            <h3>Каталог архивов</h3>
            <p class="muted">Карточки архивов, CAS-правка, удаление и восстановление.</p>
          </div>
          <span id="archive-catalog-total" class="pill">—</span>
        </div>
        <div id="archive-catalog-error" class="error" hidden></div>
        <form id="archive-catalog-filters" class="archive-catalog-filters">
          <label class="field">Owner
            <input id="archive-catalog-owner" autocomplete="off" placeholder="owner">
          </label>
          <label class="field">Status
            <select id="archive-catalog-status">
              <option value="">active/archived</option>
              <option value="active">active</option>
              <option value="archived">archived</option>
              <option value="deleted">deleted</option>
              <option value="active,archived">active,archived</option>
            </select>
          </label>
          <label class="field">Favorite
            <select id="archive-catalog-favorite">
              <option value="">любой</option>
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          </label>
          <label class="field">Title
            <input id="archive-catalog-title" autocomplete="off" placeholder="поиск по title">
          </label>
          <label class="field">Sort
            <select id="archive-catalog-sort">
              <option value="updated_at">updated_at</option>
              <option value="created_at">created_at</option>
              <option value="title">title</option>
              <option value="archive_id">archive_id</option>
              <option value="owner">owner</option>
              <option value="status">status</option>
              <option value="object_count">object_count</option>
              <option value="storage_bytes">storage_bytes</option>
            </select>
          </label>
          <label class="field">Order
            <select id="archive-catalog-order">
              <option value="desc">desc</option>
              <option value="asc">asc</option>
            </select>
          </label>
          <label class="field">Limit
            <input id="archive-catalog-limit" type="number" min="1" max="200" value="20">
          </label>
          <div class="rail-actions archive-catalog-actions">
            <button type="submit" id="archive-catalog-apply" class="primary small">Применить</button>
            <button type="button" id="archive-catalog-refresh" class="ghost small">Обновить</button>
          </div>
        </form>
        <div class="archive-catalog-pagination">
          <button type="button" id="archive-catalog-prev" class="ghost small">← Назад</button>
          <span id="archive-catalog-page" class="meta">—</span>
          <button type="button" id="archive-catalog-next" class="ghost small">Далее →</button>
        </div>
        <div id="archive-catalog-list" class="archive-catalog-list"></div>
        <details id="archive-catalog-create-wrap" class="archive-catalog-create">
          <summary>Новый архив</summary>
          <form id="archive-catalog-create-form" class="field-grid">
            <label class="field">Archive ID
              <input id="archive-create-id" autocomplete="off" required>
            </label>
            <label class="field">Title
              <input id="archive-create-title" autocomplete="off" required>
            </label>
            <label class="field">Type
              <input id="archive-create-type" autocomplete="off" value="hellen.session" required>
            </label>
            <label class="field">Owner
              <input id="archive-create-owner" autocomplete="off">
            </label>
            <label class="field">Tags
              <input id="archive-create-tags" autocomplete="off" placeholder="через запятую">
            </label>
            <label class="checkbox"><input id="archive-create-favorite" type="checkbox"> Favorite</label>
            <div class="setup-actions">
              <button type="submit" id="archive-create-save" class="primary small">Создать</button>
            </div>
          </form>
        </details>
        <details id="archive-import-wrap" class="archive-catalog-create">
          <summary>Import</summary>
          <form id="archive-import-form" class="field-grid">
            <label class="field">JSON bundle
              <input id="archive-import-file" type="file" accept=".json,application/json" required>
            </label>
            <label class="field">Target archive ID
              <input id="archive-import-target" autocomplete="off" required>
            </label>
            <div class="setup-actions">
              <button type="submit" id="archive-import-save" class="primary small">Import</button>
            </div>
          </form>
        </details>
        <div id="archive-catalog-editor" class="archive-catalog-editor" hidden>
          <div class="archive-editor-head">
            <strong id="archive-editor-title"></strong>
            <span id="archive-editor-rev" class="meta"></span>
          </div>
          <div id="archive-editor-error" class="error" hidden></div>
          <form id="archive-edit-form" class="field-grid">
            <label class="field">Title
              <input id="archive-edit-title" autocomplete="off">
            </label>
            <label class="field">Owner
              <input id="archive-edit-owner" autocomplete="off">
            </label>
            <label class="field">Tags
              <input id="archive-edit-tags" autocomplete="off" placeholder="через запятую">
            </label>
            <label class="field">Status
              <select id="archive-edit-status">
                <option value="active">active</option>
                <option value="archived">archived</option>
                <option value="deleted">deleted</option>
              </select>
            </label>
            <label class="checkbox"><input id="archive-edit-favorite" type="checkbox"> Favorite</label>
            <div class="setup-actions">
              <button type="submit" id="archive-edit-save" class="primary small">Сохранить</button>
            </div>
          </form>
          <div class="setup-actions">
            <button type="button" id="archive-export" class="ghost small">Export</button>
            <button type="button" id="archive-deselect" class="ghost small">Снять выбор</button>
            <button type="button" id="archive-delete" class="ghost small">Удалить</button>
            <button type="button" id="archive-restore" class="ghost small" hidden>Восстановить</button>
          </div>
          <details class="archive-stats-wrap">
            <summary>Stats</summary>
            <form id="archive-stats-form" class="field-grid">
              <label class="field">Object count
                <input id="archive-stats-object-count" type="number" min="0" step="1">
              </label>
              <label class="field">Storage bytes
                <input id="archive-stats-storage-bytes" type="number" min="0" step="1">
              </label>
              <div class="setup-actions">
                <button type="submit" id="archive-stats-save" class="ghost small">Сохранить stats</button>
                <button type="button" id="archive-stats-refresh" class="ghost small">Пересчитать stats</button>
              </div>
            </form>
          </details>
        </div>
      </section>
      <section id="archive-query-section" class="archive-query-section">
        <div class="archive-query-head">
          <h3>Поиск по архивам</h3>
          <span id="archive-query-total" class="pill">—</span>
        </div>
        <div id="archive-query-error" class="error" hidden></div>
        <form id="archive-query-form" class="archive-query-form">
          <label class="field">Запрос
            <input id="archive-query-q" autocomplete="off" placeholder="q: id / kind / facets">
          </label>
          <label class="field">Kind
            <input id="archive-query-kind" autocomplete="off" placeholder="optional">
          </label>
          <label class="field">Архивы
            <input id="archive-query-archives" autocomplete="off"
              placeholder="arc-1, arc-2; пусто — active каталога">
          </label>
          <label class="checkbox"><input id="archive-query-include-deleted" type="checkbox"> include deleted</label>
          <div class="setup-actions archive-query-actions">
            <button type="submit" id="archive-query-save" class="primary small">Найти</button>
          </div>
        </form>
        <div id="archive-query-hint" class="meta"></div>
        <div id="archive-query-results" class="archive-query-results"></div>
      </section>
      <div id="archive-body" class="archive-body">
        <div id="archive-list" class="cards" aria-live="polite"></div>
        <aside id="archive-detail" class="inspector" aria-label="Детали объекта" hidden></aside>
      </div>
    `;

    const url = new URLSearchParams(window.location.search);
    this.state.kind = url.get("kind") || "";
    this.state.text = url.get("text") || "";
    this.state.includeDeleted = url.get("include_deleted") === "true";
    this.state.limit = Number(url.get("limit")) || 50;
    this.syncRailValues();
    this.syncArchiveCatalogFilters();
    this.bindArchiveCatalogEvents();
    this.renderArchiveCatalog();
    this.renderContextPanel();
  }

  bindArchiveCatalogEvents() {
    this.root.querySelector("#archive-catalog-filters")?.addEventListener("submit", (event) => {
      event.preventDefault();
      this.applyArchiveCatalogFilters();
    });
    this.root.querySelector("#archive-catalog-refresh")?.addEventListener("click", () => {
      void this.loadArchiveCatalog();
    });
    this.root.querySelector("#archive-catalog-prev")?.addEventListener("click", () => {
      const limit = Number(this.archiveCatalogState.limit) || 20;
      this.archiveCatalogState.offset = Math.max(0, this.archiveCatalogState.offset - limit);
      void this.loadArchiveCatalog();
    });
    this.root.querySelector("#archive-catalog-next")?.addEventListener("click", () => {
      const limit = Number(this.archiveCatalogState.limit) || 20;
      if (this.archiveCatalogState.offset + limit >= this.archiveCatalogTotal) return;
      this.archiveCatalogState.offset += limit;
      void this.loadArchiveCatalog();
    });
    this.root.querySelector("#archive-catalog-create-form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.createArchiveFromForm();
    });
    this.root.querySelector("#archive-edit-form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.saveArchiveEdit();
    });
    this.root.querySelector("#archive-deselect")?.addEventListener("click", () => {
      this.deselectArchive();
    });
    this.root.querySelector("#archive-delete")?.addEventListener("click", () => {
      void this.deleteSelectedArchive();
    });
    this.root.querySelector("#archive-restore")?.addEventListener("click", () => {
      void this.restoreSelectedArchive();
    });
    this.root.querySelector("#archive-stats-form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.saveArchiveStats();
    });
    this.root.querySelector("#archive-stats-refresh")?.addEventListener("click", () => {
      void this.recalculateArchiveStats();
    });
    this.root.querySelector("#archive-export")?.addEventListener("click", () => {
      void this.exportSelectedArchive();
    });
    this.root.querySelector("#archive-import-form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.importArchiveFromForm();
    });
    this.root.querySelector("#archive-query-form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.queryArchivesFromForm();
    });
  }

  renderRail() {
    if (!this.railRoot) return;
    this.railRoot.innerHTML = `
      <form id="archive-filters" class="rail-filters">
        <label class="rail-label">Поиск
          <input id="archive-text" type="search" placeholder="по тексту…" autocomplete="off">
        </label>
        <label class="rail-label">Вид
          <select id="archive-kind">
            ${KIND_OPTIONS.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
          </select>
        </label>
        <label class="rail-label">Лимит
          <input id="archive-limit" type="number" min="1" max="200" value="50">
        </label>
        <label class="checkbox"><input id="archive-include-deleted" type="checkbox"> include deleted</label>
        <div class="rail-actions">
          <button type="submit" class="primary small">Найти</button>
          <button type="button" id="archive-refresh" class="ghost small">Обновить</button>
        </div>
        <div class="rail-label">Коллекции</div>
        <div class="rail-note">
          Коллекции — следующий слой. Сейчас архив ищет по объектам Агоры.
        </div>
      </form>
    `;
    this.railRoot.querySelector("#archive-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      this.applyFilters();
    });
    this.railRoot.querySelector("#archive-refresh").addEventListener("click", () => {
      void this.load();
    });
  }

  syncRailValues() {
    if (!this.railRoot) return;
    const kind = this.railRoot.querySelector("#archive-kind");
    const text = this.railRoot.querySelector("#archive-text");
    const limit = this.railRoot.querySelector("#archive-limit");
    const includeDeleted = this.railRoot.querySelector("#archive-include-deleted");
    if (kind) kind.value = this.state.kind;
    if (text) text.value = this.state.text;
    if (limit) limit.value = String(this.state.limit);
    if (includeDeleted) includeDeleted.checked = Boolean(this.state.includeDeleted);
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
    if (
      event?.type === "archive.card.created" ||
      event?.type === "archive.card.updated" ||
      event?.type === "archive.card.deleted" ||
      event?.type === "archive.card.restored" ||
      event?.type === "archive.card.stats_updated"
    ) {
      this.scheduleArchiveCatalogReload();
    }
  }

  applyFilters() {
    if (!this.railRoot) return;
    this.state.kind = this.railRoot.querySelector("#archive-kind").value;
    this.state.text = this.railRoot.querySelector("#archive-text").value.trim();
    this.state.limit = Number(this.railRoot.querySelector("#archive-limit").value) || 50;
    this.state.includeDeleted = Boolean(
      this.railRoot.querySelector("#archive-include-deleted")?.checked,
    );
    this.state.offset = 0;

    const url = new URLSearchParams();
    if (this.state.kind) url.set("kind", this.state.kind);
    if (this.state.text) url.set("text", this.state.text);
    if (this.state.includeDeleted) url.set("include_deleted", "true");
    if (this.state.limit !== 50) url.set("limit", String(this.state.limit));
    const suffix = url.toString();
    window.history.replaceState(null, "", suffix ? `?${suffix}` : window.location.pathname);
    void this.load();
  }

  async load() {
    void this.loadArchiveCatalog();
    await this.loadObjectList();
  }

  async loadObjectList() {
    const error = this.root.querySelector("#archive-error");
    const list = this.root.querySelector("#archive-list");
    const archiveId = this.selectedArchive?.archive_id ?? this.selectedArchive?.id ?? null;
    const seq = ++this.entitiesSeq;
    error.hidden = true;

    try {
      const payload = archiveId
        ? await listArchiveEntities(archiveId, {
            kind: this.state.kind,
            q: this.state.text,
            includeDeleted: this.state.includeDeleted,
            limit: this.state.limit,
            offset: this.state.offset,
          })
        : await listEntities(this.state);
      if (seq !== this.entitiesSeq) return;
      this.total = Number(payload.total) || 0;
      this.currentArchiveId = payload.archive_id ?? archiveId;
      this.root.querySelector("#archive-total").textContent = `всего: ${payload.total}`;
      const scope = this.root.querySelector("#archive-object-scope");
      if (scope) {
        scope.hidden = !this.currentArchiveId;
        scope.textContent = this.currentArchiveId ? `архив: ${this.currentArchiveId}` : "";
      }
      this.renderContextPanel();
      const cards = payload.entities ?? [];
      this.archiveEntities = cards;
      list.replaceChildren();
      if (cards.length === 0) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent = "Ничего не найдено.";
        list.append(empty);
      }
      for (const entity of cards) {
        list.append(this.card(entity));
      }
      this.context?.status?.(
        this.currentArchiveId
          ? `Архив ${this.currentArchiveId}: ${payload.total} объектов`
          : `Агора: ${payload.total} объектов`,
      );
    } catch (problem) {
      if (seq !== this.entitiesSeq) return;
      if (archiveId && (problem?.status === 404 || problem?.status === 503)) {
        // Старый runtime: оставляем текущий список объектов нетронутым.
        error.hidden = false;
        error.textContent = `Объекты архива недоступны в этом runtime; показан текущий список (${problem?.message ?? problem}).`;
        this.context?.status?.("Объекты архива недоступны; текущий список сохранён");
        this.renderContextPanel();
        return;
      }
      error.hidden = false;
      error.textContent = problem.message ?? String(problem);
      this.context?.status?.(`Ошибка Агоры: ${problem.message ?? problem}`);
      this.renderContextPanel();
    }
  }

  syncArchiveCatalogFilters() {
    if (!this.root) return;
    const state = this.archiveCatalogState;
    const set = (selector, value) => {
      const el = this.root.querySelector(selector);
      if (el) el.value = String(value ?? "");
    };
    set("#archive-catalog-owner", state.owner);
    set("#archive-catalog-status", state.status);
    set("#archive-catalog-favorite", state.favorite);
    set("#archive-catalog-title", state.title);
    set("#archive-catalog-sort", state.sort_by);
    set("#archive-catalog-order", state.order);
    set("#archive-catalog-limit", state.limit);
  }

  applyArchiveCatalogFilters() {
    const val = (selector) => this.root?.querySelector(selector)?.value.trim() ?? "";
    this.archiveCatalogState = {
      ...this.archiveCatalogState,
      owner: val("#archive-catalog-owner"),
      status: val("#archive-catalog-status"),
      favorite: val("#archive-catalog-favorite"),
      title: val("#archive-catalog-title"),
      sort_by: val("#archive-catalog-sort") || "updated_at",
      order: val("#archive-catalog-order") || "desc",
      limit: Math.max(1, Number(val("#archive-catalog-limit")) || 20),
      offset: 0,
    };
    void this.loadArchiveCatalog();
  }

  showArchiveCatalogError(message) {
    const error = this.root?.querySelector("#archive-catalog-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async reloadArchiveCatalogAndSelection() {
    const selected = this.selectedArchive;
    const selectedId = selected?.archive_id ?? selected?.id ?? null;
    await this.loadArchiveCatalog({ clearError: false });
    if (!selectedId || !this.archiveCatalogAvailable) return;
    const current = this.selectedArchive;
    if ((current?.archive_id ?? current?.id) !== selectedId) return;
    try {
      const full = await getArchive(selectedId);
      const latest = this.selectedArchive;
      if ((latest?.archive_id ?? latest?.id) !== selectedId) return;
      this.selectedArchive = normalizeArchives(full)[0] ?? full;
      this.renderArchiveCatalogEditor();
      this.renderContextPanel();
    } catch (problem) {
      if (problem?.status === 404) {
        this.selectedArchive = null;
        this.renderArchiveCatalogEditor();
        this.renderContextPanel();
        void this.loadObjectList();
      } else if (problem?.status !== 503) {
        this.showArchiveEditorError(archiveErrorMessage(problem, "Обновление карточки"));
      }
    }
  }

  async loadArchiveCatalog({ clearError = true } = {}) {
    const seq = ++this.archiveCatalogSeq;
    if (clearError) this.showArchiveCatalogError("");
    try {
      const payload = await listArchives(this.archiveCatalogState);
      if (seq !== this.archiveCatalogSeq) return;
      this.archiveCatalog = normalizeArchives(payload);
      this.archiveCatalogTotal = Number(payload.total ?? this.archiveCatalog.length) || 0;
      this.archiveCatalogCount = Number(payload.count ?? this.archiveCatalog.length) || 0;
      this.archiveCatalogAvailable = true;
      this.renderArchiveCatalog();
      this.renderContextPanel();
    } catch (problem) {
      if (seq !== this.archiveCatalogSeq) return;
      this.archiveCatalog = [];
      if (problem?.status === 404 || problem?.status === 503) {
        this.archiveCatalogAvailable = false;
        this.showArchiveCatalogError("");
      } else {
        this.showArchiveCatalogError(archiveErrorMessage(problem, "Каталог архивов"));
      }
      this.renderArchiveCatalog();
    }
  }

  renderArchiveCatalog() {
    const section = this.root?.querySelector("#archive-catalog-section");
    if (!section) return;
    const total = this.root.querySelector("#archive-catalog-total");
    if (total) total.textContent = this.archiveCatalogAvailable ? String(this.archiveCatalogTotal) : "—";
    const queryHint = this.root.querySelector("#archive-query-hint");
    if (queryHint) {
      const active = this.archiveCatalog
        .filter((item) => (item.status || "active") === "active")
        .map((item) => item.archive_id);
      queryHint.textContent = active.length
        ? `active архивы каталога: ${active.join(", ")}`
        : "active архивы каталога не загружены";
    }
    const filters = this.root.querySelector("#archive-catalog-filters");
    if (filters) filters.hidden = !this.archiveCatalogAvailable;
    const pagination = this.root.querySelector(".archive-catalog-pagination");
    if (pagination) pagination.hidden = !this.archiveCatalogAvailable;
    const createWrap = this.root.querySelector("#archive-catalog-create-wrap");
    if (createWrap) createWrap.hidden = !this.archiveCatalogAvailable;
    const importWrap = this.root.querySelector("#archive-import-wrap");
    if (importWrap) importWrap.hidden = !this.archiveCatalogAvailable;
    const list = this.root.querySelector("#archive-catalog-list");
    if (!list) return;
    list.replaceChildren();
    if (!this.archiveCatalogAvailable) {
      this.renderArchiveCatalogEditor();
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Каталог архивов недоступен в этом runtime.";
      list.append(note);
      return;
    }
    if (this.archiveCatalog.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Архивов не найдено.";
      list.append(note);
    }
    for (const archive of this.archiveCatalog) {
      list.append(this.archiveCatalogCard(archive));
    }
    const page = this.root.querySelector("#archive-catalog-page");
    if (page) {
      const start = this.archiveCatalog.length ? this.archiveCatalogState.offset + 1 : 0;
      const end = this.archiveCatalogState.offset + this.archiveCatalog.length;
      page.textContent = `${start}–${end} из ${this.archiveCatalogTotal}`;
    }
    const prev = this.root.querySelector("#archive-catalog-prev");
    if (prev) prev.disabled = this.archiveCatalogState.offset <= 0;
    const next = this.root.querySelector("#archive-catalog-next");
    if (next) {
      next.disabled =
        this.archiveCatalogState.offset + (Number(this.archiveCatalogState.limit) || 20) >=
        this.archiveCatalogTotal;
    }
    this.renderArchiveCatalogEditor();
  }

  archiveCatalogCard(archive) {
    const id = archive.archive_id ?? archive.id;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "archive-catalog-card";
    button.dataset.archiveId = id;
    button.setAttribute("aria-selected", String(this.selectedArchive?.archive_id === id));
    const head = document.createElement("div");
    head.className = "archive-catalog-card-head";
    const title = document.createElement("strong");
    title.className = "title";
    title.textContent = archive.title || id;
    const favorite = document.createElement("span");
    favorite.className = "archive-favorite";
    favorite.textContent = archive.favorite ? "★" : "☆";
    head.append(title, favorite);
    const type = document.createElement("div");
    type.className = "kind";
    type.textContent = archive.primary_type_id || archive.type_id || "—";
    const status = document.createElement("span");
    status.className = `archive-status status-${archive.status || "active"}`;
    status.textContent = archive.status || "active";
    const owner = document.createElement("span");
    owner.className = "meta";
    owner.textContent = `owner: ${archive.owner || "—"}`;
    const tags = document.createElement("div");
    tags.className = "chip-row archive-tags";
    const tagList = Array.isArray(archive.tags) ? archive.tags : [];
    if (tagList.length === 0) {
      const none = document.createElement("span");
      none.className = "meta";
      none.textContent = "tags: —";
      tags.append(none);
    } else {
      for (const tag of tagList) {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.textContent = String(tag);
        tags.append(chip);
      }
    }
    const stats = document.createElement("div");
    stats.className = "meta";
    stats.textContent = `объектов: ${archive.object_count ?? 0} · ${formatBytes(archive.storage_bytes)} · updated: ${timeLabel(archive.updated_at) || archive.updated_at || "—"}`;
    const rev = document.createElement("div");
    rev.className = "meta";
    rev.textContent = `rev: ${archive.rev ?? "—"} · id: ${id}`;
    button.append(head, type, status, owner, tags, stats, rev);
    button.addEventListener("click", () => {
      if (this.selectedArchive?.archive_id === id) {
        this.deselectArchive();
      } else {
        void this.selectArchive(archive);
      }
    });
    return button;
  }

  renderArchiveCatalogEditor() {
    const box = this.root?.querySelector("#archive-catalog-editor");
    if (!box) return;
    if (!this.archiveCatalogAvailable || !this.selectedArchive) {
      box.hidden = true;
      return;
    }
    const archive = this.selectedArchive;
    box.hidden = false;
    const set = (selector, value) => {
      const el = this.root.querySelector(selector);
      if (el) el.value = String(value ?? "");
    };
    const title = this.root.querySelector("#archive-editor-title");
    if (title) title.textContent = archive.title || archive.archive_id;
    const rev = this.root.querySelector("#archive-editor-rev");
    if (rev) rev.textContent = `rev: ${archive.rev ?? "—"}`;
    set("#archive-edit-title", archive.title ?? "");
    set("#archive-edit-owner", archive.owner ?? "");
    set(
      "#archive-edit-tags",
      Array.isArray(archive.tags) ? archive.tags.join(", ") : "",
    );
    set("#archive-edit-status", archive.status || "active");
    const favorite = this.root.querySelector("#archive-edit-favorite");
    if (favorite) favorite.checked = Boolean(archive.favorite);
    set("#archive-stats-object-count", archive.object_count ?? 0);
    set("#archive-stats-storage-bytes", archive.storage_bytes ?? 0);
    const restore = this.root.querySelector("#archive-restore");
    if (restore) restore.hidden = archive.status !== "deleted";
    const remove = this.root.querySelector("#archive-delete");
    if (remove) remove.hidden = archive.status === "deleted";
  }

  showArchiveEditorError(message) {
    const error = this.root?.querySelector("#archive-editor-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async selectArchive(archive) {
    this.selectedArchive = archive;
    this.renderArchiveCatalog();
    this.renderArchiveCatalogEditor();
    this.renderContextPanel();
    void this.loadObjectList();
    const id = archive.archive_id ?? archive.id;
    try {
      const full = await getArchive(id);
      if (this.selectedArchive?.archive_id !== id) return;
      this.selectedArchive = normalizeArchives(full)[0] ?? full;
      this.renderArchiveCatalogEditor();
      this.renderContextPanel();
    } catch (problem) {
      if (problem?.status === 404 || problem?.status === 503) {
        this.showArchiveCatalogError(archiveErrorMessage(problem, "Карточка архива"));
      } else {
        this.showArchiveEditorError(archiveErrorMessage(problem, "Карточка архива"));
      }
    }
  }

  deselectArchive() {
    if (!this.selectedArchive) return;
    this.selectedArchive = null;
    this.selected = null;
    this.selectedDetail = null;
    this.renderArchiveCatalog();
    this.renderArchiveCatalogEditor();
    this.renderContextPanel();
    this.closeDetail();
    void this.loadObjectList();
  }

  parseArchiveTags(raw) {
    return String(raw ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  requireArchiveRev(archive = this.selectedArchive) {
    const rev = Number(archive?.rev);
    if (!Number.isInteger(rev) || rev < 0) {
      this.showArchiveEditorError("Archive: expected_rev недоступен");
      return null;
    }
    return rev;
  }

  async createArchiveFromForm() {
    const value = (selector) => this.root?.querySelector(selector)?.value.trim() ?? "";
    const archiveId = value("#archive-create-id");
    const title = value("#archive-create-title");
    const primaryType = value("#archive-create-type");
    if (!archiveId || !title || !primaryType) {
      this.showArchiveCatalogError("Archive: archive_id, title и primary_type_id обязательны");
      return;
    }
    const payload = {
      archive_id: archiveId,
      title,
      primary_type_id: primaryType,
      tags: this.parseArchiveTags(value("#archive-create-tags")),
      favorite: Boolean(this.root.querySelector("#archive-create-favorite")?.checked),
      status: "active",
    };
    const owner = value("#archive-create-owner");
    if (owner) payload.owner = owner;
    this.showArchiveCatalogError("");
    try {
      const created = await createArchive(payload);
      this.selectedArchive = normalizeArchives(created)[0] ?? created;
      this.root.querySelector("#archive-catalog-create-form")?.reset();
      await this.loadArchiveCatalog();
      this.renderArchiveCatalogEditor();
      this.renderContextPanel();
      this.context?.status?.(`архив ${archiveId} создан`);
    } catch (problem) {
      this.showArchiveCatalogError(archiveErrorMessage(problem, "Создание архива"));
      if (problem?.status === 409) await this.loadArchiveCatalog();
    }
  }

  async saveArchiveEdit() {
    const archive = this.selectedArchive;
    if (!archive) return;
    const rev = this.requireArchiveRev(archive);
    if (rev === null) return;
    const value = (selector) => this.root?.querySelector(selector)?.value.trim() ?? "";
    const title = value("#archive-edit-title");
    if (!title) {
      this.showArchiveEditorError("Archive: title обязателен");
      return;
    }
    this.showArchiveEditorError("");
    try {
      const updated = await updateArchive(archive.archive_id, {
        expected_rev: rev,
        title,
        owner: value("#archive-edit-owner"),
        tags: this.parseArchiveTags(value("#archive-edit-tags")),
        status: value("#archive-edit-status") || "active",
        favorite: Boolean(this.root.querySelector("#archive-edit-favorite")?.checked),
      });
      this.selectedArchive = normalizeArchives(updated)[0] ?? updated;
      await this.loadArchiveCatalog();
      this.renderArchiveCatalogEditor();
      this.renderContextPanel();
      this.context?.status?.(`архив ${archive.archive_id} обновлён`);
    } catch (problem) {
      this.showArchiveEditorError(archiveErrorMessage(problem, "Обновление архива"));
      if (problem?.status === 409) await this.loadArchiveCatalog();
    }
  }

  async deleteSelectedArchive() {
    const archive = this.selectedArchive;
    if (!archive) return;
    const rev = this.requireArchiveRev(archive);
    if (rev === null) return;
    this.showArchiveEditorError("");
    try {
      const deleted = await deleteArchive(archive.archive_id, rev);
      this.selectedArchive = normalizeArchives(deleted)[0] ?? deleted;
      await this.loadArchiveCatalog();
      this.renderArchiveCatalogEditor();
      this.renderContextPanel();
      this.context?.status?.(`архив ${archive.archive_id} удалён`);
    } catch (problem) {
      this.showArchiveEditorError(archiveErrorMessage(problem, "Удаление архива"));
      if (problem?.status === 409) await this.loadArchiveCatalog();
    }
  }

  async restoreSelectedArchive() {
    const archive = this.selectedArchive;
    if (!archive) return;
    const rev = this.requireArchiveRev(archive);
    if (rev === null) return;
    this.showArchiveEditorError("");
    try {
      const restored = await restoreArchive(archive.archive_id, rev);
      this.selectedArchive = normalizeArchives(restored)[0] ?? restored;
      await this.loadArchiveCatalog();
      this.renderArchiveCatalogEditor();
      this.renderContextPanel();
      this.context?.status?.(`архив ${archive.archive_id} восстановлен`);
    } catch (problem) {
      this.showArchiveEditorError(archiveErrorMessage(problem, "Восстановление архива"));
      if (problem?.status === 409) await this.loadArchiveCatalog();
    }
  }

  async queryArchivesFromForm() {
    const value = (selector) => this.root?.querySelector(selector)?.value.trim() ?? "";
    const q = value("#archive-query-q");
    const kind = value("#archive-query-kind");
    const rawArchives = value("#archive-query-archives");
    const includeDeleted = Boolean(
      this.root?.querySelector("#archive-query-include-deleted")?.checked,
    );
    let archives = rawArchives
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (archives.length === 0) {
      archives = this.archiveCatalog
        .filter((item) => (item.status || "active") === "active")
        .map((item) => item.archive_id);
    }
    if (archives.length === 0) {
      this.showArchiveQueryError("Поиск по архивам: укажи archive_id (нет active карточек)");
      return;
    }
    this.showArchiveQueryError("");
    this.archiveQueryLoading = true;
    this.archiveQueryError = "";
    this.archiveQueryResults = [];
    this.showArchiveQueryError("");
    this.renderArchiveQueryResults();
    try {
      const payload = await queryArchives({
        archives,
        kind: kind || null,
        q: q || null,
        includeDeleted,
        limit: 50,
        offset: 0,
      });
      this.archiveQueryResults = normalizeQueryItems(payload);
      this.archiveQueryTotal = Number(payload?.total ?? this.archiveQueryResults.length) || 0;
    } catch (problem) {
      this.archiveQueryError = archiveErrorMessage(problem, "Поиск по архивам");
      this.archiveQueryTotal = 0;
      this.showArchiveQueryError(this.archiveQueryError);
    } finally {
      this.archiveQueryLoading = false;
    }
    this.renderArchiveQueryResults();
  }

  showArchiveQueryError(message) {
    const error = this.root?.querySelector("#archive-query-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  renderArchiveQueryResults() {
    const box = this.root?.querySelector("#archive-query-results");
    if (!box) return;
    box.replaceChildren();
    const total = this.root?.querySelector("#archive-query-total");
    if (total) total.textContent = this.archiveQueryError ? "—" : String(this.archiveQueryTotal ?? 0);
    if (this.archiveQueryError) return;
    if (this.archiveQueryLoading) {
      const loading = document.createElement("p");
      loading.className = "muted";
      loading.textContent = "Поиск…";
      box.append(loading);
      return;
    }
    if (this.archiveQueryResults.length === 0) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "Ничего не найдено.";
      box.append(empty);
      return;
    }
    for (const item of this.archiveQueryResults) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "archive-query-hit";
      row.dataset.entityId = item.id;
      row.dataset.archiveId = item.archive_id ?? "";
      const id = document.createElement("span");
      id.className = "archive-query-id";
      id.textContent = item.id;
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = [
        `archive: ${item.archive_id ?? "—"}`,
        `kind: ${item.kind ?? "—"}`,
        item.object_ref ? String(item.object_ref) : null,
        item.score != null ? `score: ${item.score}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      row.append(id, meta);
      row.addEventListener("click", () => {
        void this.openGraphEntity(item);
      });
      box.append(row);
    }
  }

  async exportSelectedArchive() {
    const archive = this.selectedArchive;
    if (!archive) return;
    this.showArchiveEditorError("");
    try {
      const bundle = await exportArchive(archive.archive_id);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${archive.archive_id}.hellen-archive.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      this.context?.status?.(`архив ${archive.archive_id} экспортирован`);
    } catch (problem) {
      this.showArchiveEditorError(archiveErrorMessage(problem, "Экспорт архива"));
    }
  }

  async importArchiveFromForm() {
    const form = this.root?.querySelector("#archive-import-form");
    const fileInput = this.root?.querySelector("#archive-import-file");
    const targetInput = this.root?.querySelector("#archive-import-target");
    const target = targetInput?.value.trim() ?? "";
    const file = fileInput?.files?.[0] ?? null;
    if (!file) {
      this.showArchiveCatalogError("Import: выбери JSON файл");
      return;
    }
    if (!target) {
      this.showArchiveCatalogError("Import: target archive id обязателен");
      return;
    }
    this.showArchiveCatalogError("");
    try {
      const text = await file.text();
      let bundle;
      try {
        bundle = JSON.parse(text);
      } catch {
        this.showArchiveCatalogError("Import: некорректный JSON bundle");
        return;
      }
      const imported = await importArchive(bundle, target);
      const targetId = imported?.target_archive_id ?? imported?.archive_id ?? target;
      form?.reset();
      await this.loadArchiveCatalog();
      try {
        const full = await getArchive(targetId);
        const normalized = normalizeArchives(full)[0] ?? full;
        const card = this.archiveCatalog.find((item) => item.archive_id === targetId) ?? normalized;
        await this.selectArchive(card);
      } catch {
        // import succeeded; каталог уже перезагружен
      }
      this.context?.status?.(`архив ${targetId} импортирован`);
    } catch (problem) {
      this.showArchiveCatalogError(archiveErrorMessage(problem, "Import архива"));
    }
  }

  async recalculateArchiveStats() {
    const archive = this.selectedArchive;
    if (!archive) return;
    const expectedRev = Number.isInteger(archive.rev) && archive.rev >= 0 ? archive.rev : null;
    this.showArchiveEditorError("");
    try {
      const refreshed = await refreshArchiveStats(archive.archive_id, expectedRev);
      this.selectedArchive = normalizeArchives(refreshed)[0] ?? refreshed;
      await this.loadArchiveCatalog();
      this.renderArchiveCatalogEditor();
      this.renderContextPanel();
      this.context?.status?.(`stats архива ${archive.archive_id} пересчитаны`);
    } catch (problem) {
      this.showArchiveEditorError(archiveErrorMessage(problem, "Пересчёт stats"));
      if (problem?.status === 409 && problem?.code === "archive_conflict") {
        await this.loadArchiveCatalog();
      }
    }
  }

  async saveArchiveStats() {
    const archive = this.selectedArchive;
    if (!archive) return;
    const rev = this.requireArchiveRev(archive);
    if (rev === null) return;
    const countRaw = this.root?.querySelector("#archive-stats-object-count")?.value ?? "";
    const bytesRaw = this.root?.querySelector("#archive-stats-storage-bytes")?.value ?? "";
    const objectCount = Number(countRaw);
    const storageBytes = Number(bytesRaw);
    if (!Number.isInteger(objectCount) || objectCount < 0 || !Number.isInteger(storageBytes) || storageBytes < 0) {
      this.showArchiveEditorError("Archive stats: нужны неотрицательные целые");
      return;
    }
    this.showArchiveEditorError("");
    try {
      const updated = await updateArchiveStats(archive.archive_id, {
        expected_rev: rev,
        object_count: objectCount,
        storage_bytes: storageBytes,
      });
      this.selectedArchive = normalizeArchives(updated)[0] ?? updated;
      await this.loadArchiveCatalog();
      this.renderArchiveCatalogEditor();
      this.renderContextPanel();
      this.context?.status?.(`stats архива ${archive.archive_id} обновлены`);
    } catch (problem) {
      this.showArchiveEditorError(archiveErrorMessage(problem, "Stats архива"));
      if (problem?.status === 409) await this.loadArchiveCatalog();
    }
  }

  renderContextPanel() {
    const box = document.querySelector("#archive-context");
    if (!box) return;
    const total = document.querySelector("#archive-context-total");
    const contextTotal = this.archiveCatalogAvailable
      ? this.archiveCatalogTotal
      : this.total;
    if (total) total.textContent = contextTotal === null ? "—" : String(contextTotal);
    const row = (name, value) => {
      const div = document.createElement("div");
      div.className = "param-row";
      const dt = document.createElement("dt");
      dt.textContent = name;
      const dd = document.createElement("dd");
      dd.textContent = value;
      div.append(dt, dd);
      return div;
    };
    const dl = document.createElement("dl");
    dl.className = "param-rows";
    if (this.selectedArchive) {
      const archive = this.selectedArchive;
      const tags = Array.isArray(archive.tags) ? archive.tags.join(", ") : "";
      dl.append(
        row("Архив", archive.title || archive.archive_id),
        row("ID", archive.archive_id),
        row("Тип", archive.primary_type_id || archive.type_id || "—"),
        row("Статус", archive.status || "—"),
        row("Owner", archive.owner || "—"),
        row("Tags", tags || "—"),
        row("Favorite", archive.favorite ? "да" : "нет"),
        row("Объектов", String(archive.object_count ?? "—")),
        row("Хранилище", formatBytes(archive.storage_bytes)),
        row("Updated", String(archive.updated_at ?? "—")),
        row("Rev", String(archive.rev ?? "—")),
      );
    } else {
      dl.append(
        row("Вид", this.state.kind || "все"),
        row("Текст", this.state.text || "—"),
        row("Лимит", String(this.state.limit)),
        row("Найдено", this.total === null ? "—" : String(this.total)),
      );
      const selected = this.selected;
      if (!selected) {
        dl.append(row("Выбран", "—"));
      } else {
        dl.append(row("Выбран", `${entityKindLabel(selected.kind)} · ${selected.id}`));
        if (this.selectedDetail) {
          dl.append(
            row("address", String(this.selectedDetail.address ?? "—")),
            row("readonly", String(Boolean(this.selectedDetail.readonly))),
            row("rev", String(this.selectedDetail.rev ?? "—")),
          );
        } else {
          dl.append(row("Детали", "загружаются…"));
        }
      }
    }
    box.replaceChildren(dl);
  }

  card(entity) {
    const article = document.createElement("button");
    article.type = "button";
    article.className = "archive-card";
    article.dataset.entityId = entity.id;
    article.setAttribute(
      "aria-selected",
      String(this.selected?.id === entity.id),
    );

    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = entityKindLabel(entity.kind);

    const text = facetText(entity, "text", 90);
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = text || entity.id;

    const role = facetText(entity, "role", 60);
    const created = facetText(entity, "created_at", 40);
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = [role, created].filter(Boolean).join(" · ") || entity.id;

    const badges = document.createElement("span");
    badges.className = "chip-row";
    badges.append(badge(entity.readonly ? "readonly" : "writable", "badge readonly"));
    if (entity.deleted) badges.append(badge("deleted", "badge readonly"));

    article.append(kind, title, meta, badges);
    article.addEventListener("click", () => {
      void this.select(entity);
    });
    const wrapper = document.createElement("div");
    wrapper.className = "archive-card-wrap";
    wrapper.append(article);
    if (this.currentArchiveId && !entity.deleted) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "ghost small archive-entity-delete";
      remove.dataset.entityId = entity.id;
      remove.textContent = "Delete";
      remove.title = `Удалить объект ${entity.id}`;
      remove.addEventListener("click", () => {
        void this.deleteObject(entity);
      });
      wrapper.append(remove);
    } else if (entity.deleted && this.currentArchiveId) {
      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "ghost small archive-entity-restore";
      restore.dataset.entityId = entity.id;
      restore.textContent = "Restore";
      restore.title = `Восстановить объект ${entity.id}`;
      restore.addEventListener("click", () => {
        void this.restoreObject(entity);
      });
      wrapper.append(restore);
    }
    return wrapper;
  }

  showArchiveError(message) {
    const error = this.root?.querySelector("#archive-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async deleteObject(entity) {
    const archiveId =
      this.currentArchiveId ??
      this.selectedArchive?.archive_id ??
      entity.archive_id;
    if (!archiveId || !entity?.id) return;
    const expectedRev = Number.isInteger(entity.rev) ? entity.rev : null;
    this.showArchiveError("");
    try {
      const payload = await deleteArchiveEntity(archiveId, entity.id, expectedRev);
      const deleted = payload?.entity ?? payload;
      this.context?.status?.(`объект ${entity.id} удалён`);
      const wasSelected = this.selected?.id === entity.id;
      await this.loadObjectList();
      if (wasSelected) {
        const updated = { ...entity, ...deleted, deleted: true };
        this.selected = updated;
        this.selectedDetail = deleted;
        this.renderContextPanel();
        await this.select(updated, { keepArchive: true });
      }
    } catch (problem) {
      const message = archiveErrorMessage(problem, `Delete ${entity.id}`);
      if (problem?.status === 409) await this.loadObjectList();
      this.showArchiveError(message);
    }
  }

  async restoreObject(entity) {
    const archiveId =
      this.currentArchiveId ??
      this.selectedArchive?.archive_id ??
      entity.archive_id;
    if (!archiveId || !entity?.id) return;
    const expectedRev = Number.isInteger(entity.rev) ? entity.rev : null;
    this.showArchiveError("");
    try {
      const payload = await restoreArchiveEntity(archiveId, entity.id, expectedRev);
      const restored = payload?.entity ?? payload;
      this.context?.status?.(`объект ${entity.id} восстановлен`);
      const wasSelected = this.selected?.id === entity.id;
      await this.loadObjectList();
      if (wasSelected) {
        const updated = { ...entity, ...restored, deleted: false };
        this.selected = updated;
        this.selectedDetail = restored;
        this.renderContextPanel();
        await this.select(updated, { keepArchive: true });
      }
    } catch (problem) {
      const message = archiveErrorMessage(problem, `Restore ${entity.id}`);
      if (problem?.status === 409) await this.loadObjectList();
      this.showArchiveError(message);
    }
  }

  refreshDetailAfterRestore(restored) {
    const detail = this.root?.querySelector("#archive-detail");
    if (!detail) return;
    const dl = detail.querySelector("dl");
    if (!dl) return;
    dl.replaceChildren();
    dl.append(this.row("rev", String(restored.rev ?? "—")));
    if (restored.deleted !== undefined) dl.append(this.row("deleted", String(Boolean(restored.deleted))));
    for (const [axis, values] of Object.entries(restored.facets ?? {})) {
      dl.append(this.row(axis, values.map(facetValue).join(", ")));
    }
  }
  closeDetail() {
    this.selected = null;
    this.selectedDetail = null;
    this.renderContextPanel();
    const detail = this.root?.querySelector("#archive-detail");
    const body = this.root?.querySelector("#archive-body");
    if (detail) {
      detail.hidden = true;
      detail.replaceChildren();
    }
    body?.classList.remove("has-inspector");
    for (const card of this.root?.querySelectorAll(".archive-card") ?? []) {
      card.setAttribute("aria-selected", "false");
    }
  }

  async select(entity, { keepArchive = false } = {}) {
    this.selected = entity;
    this.selectedDetail = null;
    this.similarResults = [];
    this.similarError = "";
    this.entityGraph = null;
    this.entityGraphError = "";
    this.entityGraphLoading = false;
    this.graphSeq += 1;
    const hadArchive = Boolean(this.selectedArchive);
    const scopedSelection = keepArchive || hadArchive || Boolean(this.currentArchiveId);
    if (!keepArchive) this.selectedArchive = null;
    this.renderArchiveCatalog();
    this.renderArchiveCatalogEditor();
    this.renderContextPanel();
    if (hadArchive && !keepArchive) void this.loadObjectList();
    const body = this.root.querySelector("#archive-body");
    for (const card of this.root.querySelectorAll(".archive-card")) {
      card.setAttribute("aria-selected", String(card.dataset.entityId === entity.id));
    }
    const detail = this.root.querySelector("#archive-detail");
    detail.hidden = false;
    body?.classList.add("has-inspector");
    detail.replaceChildren();

    const head = document.createElement("div");
    head.className = "inspector-head";
    const heading = document.createElement("h3");
    heading.textContent = `${entityKindLabel(entity.kind)} · ${entity.id}`;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "icon-btn";
    close.textContent = "×";
    close.title = "Закрыть детали";
    close.setAttribute("aria-label", "Закрыть детали");
    close.addEventListener("click", () => this.closeDetail());
    head.append(heading, close);
    detail.append(head);

    const actions = document.createElement("div");
    actions.className = "actions";
    if (isSessionKind(entity.kind)) {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "primary small";
      open.textContent = "Открыть чат";
      open.addEventListener("click", () => {
        this.context?.onOpenSession?.(entity);
      });
      actions.append(open);
    }
    if (scopedSelection && !entity.deleted) {
      const similar = document.createElement("button");
      similar.type = "button";
      similar.className = "ghost small archive-similar";
      similar.id = "archive-similar";
      similar.textContent = "Similar";
      similar.title = "Найти похожие объекты в этом архиве";
      similar.disabled = this.similarLoading;
      similar.addEventListener("click", () => {
        void this.findSimilarObjects(entity);
      });
      actions.append(similar);
    }
    if (scopedSelection) {
      const lifecycle = document.createElement("button");
      lifecycle.type = "button";
      lifecycle.className = "ghost small";
      if (entity.deleted) {
        lifecycle.id = "archive-detail-restore";
        lifecycle.textContent = "Restore";
        lifecycle.addEventListener("click", () => {
          void this.restoreObject(entity);
        });
      } else {
        lifecycle.id = "archive-detail-delete";
        lifecycle.textContent = "Delete";
        lifecycle.addEventListener("click", () => {
          void this.deleteObject(entity);
        });
      }
      actions.append(lifecycle);
    }
    if (actions.childNodes.length > 0) detail.append(actions);

    const similarBox = document.createElement("div");
    similarBox.id = "archive-similar-results";
    similarBox.className = "archive-similar-results";
    similarBox.hidden = true;
    detail.append(similarBox);

    let graphBox = null;
    if (scopedSelection && !entity.deleted) {
      graphBox = document.createElement("div");
      graphBox.id = "archive-graph";
      graphBox.className = "archive-graph";
      detail.append(graphBox);
    }

    try {
      const scoped = scopedSelection || (entity.archive_id && this.currentArchiveId);
      const full = scoped ? entity : await getEntity(entity.id);
      if (this.selected?.id !== entity.id) return;
      this.selectedDetail = full;
      this.renderContextPanel();
      const list = document.createElement("dl");
      list.append(this.row("address", full.address ?? "—"));
      list.append(this.row("readonly", String(Boolean(full.readonly))));
      list.append(this.row("rev", String(full.rev ?? "—")));
      if (full.deleted !== undefined) list.append(this.row("deleted", String(Boolean(full.deleted))));
      if (full.score != null) list.append(this.row("score", String(full.score)));
      for (const [axis, values] of Object.entries(full.facets ?? {})) {
        list.append(this.row(axis, (Array.isArray(values) ? values : []).map(facetValue).join(", ")));
      }
      detail.append(list);
      if (graphBox) void this.loadEntityGraph(entity, graphBox);
    } catch (problem) {
      const error = document.createElement("p");
      error.className = "error";
      error.textContent = problem.message ?? String(problem);
      detail.append(error);
      this.renderContextPanel();
      if (graphBox) void this.loadEntityGraph(entity, graphBox);
    }
  }

  async loadEntityGraph(entity, box = null) {
    const archiveId =
      entity?.archive_id ??
      this.currentArchiveId ??
      this.selectedArchive?.archive_id;
    if (!archiveId || !entity?.id) return;
    const targetBox = box ?? this.root?.querySelector("#archive-graph");
    if (!targetBox) return;
    const seq = ++this.graphSeq;
    this.entityGraphLoading = true;
    this.entityGraphError = "";
    this.entityGraph = null;
    this.renderEntityGraph(targetBox, entity);
    try {
      const payload = await getEntityGraph(archiveId, entity.id);
      if (seq !== this.graphSeq || this.selected?.id !== entity.id) return;
      this.entityGraph = payload ?? {};
      this.entityGraphLoading = false;
    } catch (problem) {
      if (seq !== this.graphSeq) return;
      this.entityGraphLoading = false;
      this.entityGraphError = archiveErrorMessage(problem, "Graph");
    }
    this.renderEntityGraph(targetBox, entity);
  }

  renderEntityGraph(box, entity) {
    if (!box) return;
    box.replaceChildren();
    const head = document.createElement("div");
    head.className = "meta";
    const graph = this.entityGraph;
    if (this.entityGraphLoading) {
      head.textContent = "Graph · загрузка…";
      box.append(head);
      return;
    }
    if (this.entityGraphError) {
      head.textContent = "Graph";
      box.append(head);
      const error = document.createElement("p");
      error.className = "error";
      error.textContent = this.entityGraphError;
      box.append(error);
      return;
    }
    const parents = Array.isArray(graph?.parents) ? graph.parents : [];
    const children = Array.isArray(graph?.children) ? graph.children : [];
    const parentCount = graph?.counts?.parents ?? graph?.parent_count ?? parents.length;
    const childCount = graph?.counts?.children ?? graph?.children_count ?? children.length;
    head.textContent = `Graph · parents: ${parentCount} · children: ${childCount}`;
    box.append(head);
    const addList = (title, items) => {
      const label = document.createElement("div");
      label.className = "meta";
      label.textContent = `${title} (${items.length})`;
      box.append(label);
      if (items.length === 0) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent = "—";
        box.append(empty);
        return;
      }
      for (const ref of items) {
        const button = document.createElement("button");
        button.type = "button";
        const currentArchive = this.currentArchiveId ?? this.selectedArchive?.archive_id ?? null;
        const crossArchive = Boolean(ref.archive_id && currentArchive && ref.archive_id !== currentArchive);
        button.className = `archive-graph-ref${crossArchive ? " cross-archive" : ""}`;
        button.dataset.entityId = ref.id ?? "";
        button.dataset.archiveId = ref.archive_id ?? "";
        const canonical = ref.object_ref ?? ref.ref ?? "—";
        const id = document.createElement("span");
        id.className = "archive-graph-id";
        id.textContent = ref.id ?? "—";
        const refLine = document.createElement("span");
        refLine.className = "meta";
        refLine.textContent = `${canonical} · archive: ${ref.archive_id ?? "—"}`;
        if (canonical !== "—") button.title = canonical;
        button.append(id, refLine);
        button.addEventListener("click", () => {
          void this.openGraphEntity(ref);
        });
        box.append(button);
      }
    };
    addList("parents", parents);
    addList("children", children);
  }

  async openGraphEntity(ref) {
    if (!ref?.id) return;
    const archiveId =
      ref.archive_id ??
      this.currentArchiveId ??
      this.selectedArchive?.archive_id ??
      ref.entity?.archive_id;
    if (!archiveId) return;
    let entity =
      (this.archiveEntities ?? []).find(
        (item) => item.id === ref.id && (!item.archive_id || item.archive_id === archiveId),
      ) ?? null;
    let lookupProblem = null;
    if (!entity) {
      try {
        const payload = await listArchiveEntities(archiveId, {
          q: ref.id,
          limit: 50,
          includeDeleted: true,
        });
        entity = (payload?.entities ?? []).find((item) => item.id === ref.id) ?? null;
      } catch (problem) {
        lookupProblem = problem;
      }
    }
    if (!entity) {
      if (lookupProblem) {
        this.showArchiveError(archiveErrorMessage(lookupProblem, `Graph ${archiveId}`));
      } else {
        this.showArchiveError(`Graph: объект ${ref.id} не найден в архиве ${archiveId}`);
      }
      return;
    }
    const targetArchive = entity.archive_id ?? archiveId;
    const currentArchive = this.selectedArchive?.archive_id ?? this.currentArchiveId ?? null;
    if (targetArchive !== currentArchive) {
      try {
        const full = await getArchive(targetArchive);
        this.selectedArchive = normalizeArchives(full)[0] ?? full;
        this.currentArchiveId = targetArchive;
        this.renderArchiveCatalogEditor();
        this.renderContextPanel();
      } catch (problem) {
        this.showArchiveError(archiveErrorMessage(problem, `Архив ${targetArchive}`));
        return;
      }
    }
    await this.select(
      {
        ...entity,
        archive_id: targetArchive,
      },
      { keepArchive: true },
    );
    if (targetArchive !== currentArchive) void this.loadObjectList();
  }

  async findSimilarObjects(entity) {
    const archiveId =
      this.currentArchiveId ??
      this.selectedArchive?.archive_id ??
      entity.archive_id;
    if (!archiveId || !entity?.id || this.similarLoading) return;
    this.similarLoading = true;
    this.similarError = "";
    this.similarResults = [];
    this.renderSimilarResults(entity);
    try {
      const payload = await similarArchiveEntities(archiveId, entity.id, {
        k: 10,
        excludeSource: true,
      });
      this.similarResults = normalizeSimilarHits(payload);
    } catch (problem) {
      this.similarError = archiveErrorMessage(problem, `Similar ${entity.id}`);
    } finally {
      this.similarLoading = false;
    }
    this.renderSimilarResults(entity);
  }

  renderSimilarResults(entity) {
    const button = this.root?.querySelector("#archive-similar");
    if (button) button.disabled = this.similarLoading;
    const box = this.root?.querySelector("#archive-similar-results");
    if (!box) return;
    box.hidden = false;
    box.replaceChildren();
    const head = document.createElement("div");
    head.className = "meta";
    head.textContent = `Similar · k=10 · exclude_source=true${entity?.id ? ` · ${entity.id}` : ""}`;
    box.append(head);
    if (this.similarLoading) {
      const loading = document.createElement("p");
      loading.className = "muted";
      loading.textContent = "Поиск похожих…";
      box.append(loading);
      return;
    }
    if (this.similarError) {
      const error = document.createElement("p");
      error.className = "error";
      error.textContent = this.similarError;
      box.append(error);
      return;
    }
    if (this.similarResults.length === 0) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "Похожих объектов нет.";
      box.append(empty);
      return;
    }
    for (const hit of this.similarResults) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "archive-similar-hit";
      row.dataset.entityId = hit.id;
      row.dataset.archiveId = hit.archive_id ?? "";
      const id = document.createElement("span");
      id.className = "archive-similar-id";
      id.textContent = hit.id;
      const score = document.createElement("span");
      score.className = "meta";
      score.textContent = `score: ${hit.score ?? "—"}`;
      const archive = document.createElement("span");
      archive.className = "meta";
      archive.textContent = `archive: ${hit.archive_id ?? "—"}`;
      row.append(id, score, archive);
      row.addEventListener("click", () => {
        void this.openSimilarHit(hit);
      });
      box.append(row);
    }
  }

  async openSimilarHit(hit) {
    if (!hit?.id) return;
    const archiveId = hit.archive_id ?? this.currentArchiveId ?? this.selectedArchive?.archive_id;
    let entity = (this.archiveEntities ?? []).find((item) => item.id === hit.id) ?? null;
    if (!entity && archiveId) {
      try {
        const payload = await listArchiveEntities(archiveId, {
          q: hit.id,
          limit: 50,
          includeDeleted: false,
        });
        entity = (payload?.entities ?? []).find((item) => item.id === hit.id) ?? null;
      } catch {
        entity = null;
      }
    }
    const merged = {
      ...(entity ?? { id: hit.id, kind: "entity", archive_id: archiveId, facets: {} }),
      id: hit.id,
      archive_id: hit.archive_id ?? archiveId,
      score: hit.score ?? null,
      deleted: false,
    };
    await this.select(merged, { keepArchive: true });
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

/* ── Editor (read-only workspace viewer) ────────────────────────────── */

export class EditorPanel extends Panel {
  constructor() {
    super({ id: "editor", title: "Редактор" });
    this.sessions = [];
    this.sessionId = null;
    this.workspaceRoot = null;
    this.path = ".";
    this.entries = [];
    this.file = null;
    this.selectedEntry = null;
    this.savedContent = "";
    this.fileDirty = false;
    this.saving = false;
    this.workspaceAvailable = true;
    this.loaded = false;
    this.status = "idle";
    this.seq = 0;
    this.sessionsSeq = 0;
  }

  async mount(root, context) {
    await super.mount(root, context);
    this.root.innerHTML = `
      <div class="editor-head">
        <div>
          <h2>Редактор</h2>
          <p class="muted">Workspace выбранной сессии: просмотр, правка и сохранение файлов.</p>
        </div>
        <span id="editor-root-pill" class="pill">—</span>
      </div>
      <div id="editor-error" class="error" hidden></div>
      <div class="editor-toolbar">
        <label class="field">Сессия
          <select id="editor-session"></select>
        </label>
        <button type="button" id="editor-refresh" class="ghost small">⟳ Обновить</button>
        <button type="button" id="editor-up" class="ghost small">↑ Вверх</button>
        <label class="field editor-new-file-field">New file
          <input id="editor-new-name" autocomplete="off" placeholder="name.txt">
        </label>
        <button type="button" id="editor-new-file" class="ghost small">New file</button>
        <label class="field editor-rename-field">Rename
          <input id="editor-rename-name" autocomplete="off" placeholder="new name or path">
        </label>
        <button type="button" id="editor-rename" class="ghost small" disabled>Rename</button>
        <button type="button" id="editor-delete-entry" class="ghost small" disabled>Delete</button>
        <span id="editor-path" class="meta">.</span>
      </div>
      <div class="editor-body">
        <div class="editor-workspace">
          <div class="editor-list-head">Файлы <span id="editor-entries-count" class="pill">0</span></div>
          <div id="editor-workspace-list" class="workspace-list"></div>
        </div>
        <div class="editor-file-pane">
          <div class="editor-file-head">
            <span id="editor-file-path" class="meta">файл не открыт</span>
            <span id="editor-file-dirty" class="pill warn" hidden>unsaved</span>
            <span id="editor-file-meta" class="meta"></span>
            <button type="button" id="editor-save" class="primary small" disabled>Save</button>
          </div>
          <textarea id="editor-file-content" class="editor-file-content"
            spellcheck="false" placeholder="Выбери файл для просмотра"></textarea>
        </div>
      </div>
    `;
    this.root.querySelector("#editor-session")?.addEventListener("change", (event) => {
      void this.selectEditorSession(event.target.value);
    });
    this.root.querySelector("#editor-refresh")?.addEventListener("click", () => {
      if (this.sessionId) void this.loadWorkspace(this.path);
      else void this.loadSessions();
    });
    this.root.querySelector("#editor-up")?.addEventListener("click", () => {
      if (!this.sessionId || this.path === ".") return;
      void this.loadWorkspace(parentWorkspacePath(this.path));
    });
    this.root.querySelector("#editor-file-content")?.addEventListener("input", () => {
      this.onEditorInput();
    });
    this.root.querySelector("#editor-save")?.addEventListener("click", () => {
      void this.saveWorkspaceFile();
    });
    this.root.querySelector("#editor-new-file")?.addEventListener("click", () => {
      void this.createWorkspaceFile();
    });
    this.root.querySelector("#editor-rename")?.addEventListener("click", () => {
      void this.renameSelectedWorkspaceEntry();
    });
    this.root.querySelector("#editor-delete-entry")?.addEventListener("click", () => {
      void this.deleteSelectedWorkspaceEntry();
    });
    this.root.querySelector("#editor-file-content")?.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void this.saveWorkspaceFile();
      }
    });
    this.renderEditorDirty();
    this.renderEditorContext();
  }

  async onShow() {
    if (!this.loaded) {
      await this.loadSessions();
      this.loaded = true;
    }
  }

  showEditorError(message) {
    const error = this.root?.querySelector("#editor-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async loadSessions() {
    const seq = ++this.sessionsSeq;
    this.status = "loading";
    this.renderEditorContext();
    try {
      const payload = await listAgentSessions();
      if (seq !== this.sessionsSeq) return;
      this.sessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
      const select = this.root?.querySelector("#editor-session");
      if (select) {
        select.replaceChildren();
        for (const session of this.sessions) {
          const option = document.createElement("option");
          option.value = session.id;
          option.textContent = `${sessionLabel(session)} · ${session.id}`;
          select.append(option);
        }
      }
      const preferred = this.sessionId ?? this.context?.getCurrentSessionId?.() ?? null;
      const next =
        this.sessions.find((item) => item.id === preferred)?.id ??
        this.sessions[0]?.id ??
        null;
      if (select && next) select.value = next;
      if (!next) {
        this.sessionId = null;
        this.workspaceRoot = null;
        this.path = ".";
        this.entries = [];
        this.file = null;
        this.status = "empty";
        this.renderWorkspace();
        this.renderEditorContext();
        return;
      }
      if (this.sessionId !== next || !this.entries.length) {
        await this.selectEditorSession(next);
      } else {
        await this.loadWorkspace(this.path);
      }
    } catch (problem) {
      if (seq !== this.sessionsSeq) return;
      this.workspaceAvailable = false;
      this.status = "unavailable";
      this.showEditorError(workspaceErrorMessage(problem, "Сессии редактора"));
      this.renderWorkspace();
      this.renderEditorContext();
    }
  }

  async selectEditorSession(sessionId) {
    if (!sessionId) return;
    this.sessionId = String(sessionId);
    const select = this.root?.querySelector("#editor-session");
    if (select) select.value = this.sessionId;
    this.path = ".";
    this.file = null;
    this.selectedEntry = null;
    this.savedContent = "";
    this.fileDirty = false;
    this.saving = false;
    this.workspaceAvailable = true;
    this.renderEditorEntryActions();
    const merged = this.sessions.find((item) => item.id === this.sessionId);
    this.workspaceRoot = merged?.cwd ?? this.workspaceRoot;
    await this.loadWorkspace(".");
  }

  async loadWorkspace(path = this.path) {
    if (!this.sessionId) return;
    const seq = ++this.seq;
    this.status = "loading";
    this.showEditorError("");
    this.renderEditorContext();
    try {
      const payload = await listWorkspace(this.sessionId, path === "." ? "" : path);
      if (seq !== this.seq) return;
      this.workspaceRoot = payload?.root ?? this.workspaceRoot;
      this.path = payload?.path ?? (path || ".");
      this.entries = normalizeWorkspaceEntries(payload);
      this.file = null;
      this.savedContent = "";
      this.fileDirty = false;
      this.saving = false;
      this.workspaceAvailable = true;
      this.status = "ready";
      this.renderWorkspace();
      this.renderEditorContext();
    } catch (problem) {
      if (seq !== this.seq) return;
      if (problem?.status === 503 || (problem?.status === 404 && problem?.code === "not_found")) {
        this.workspaceAvailable = false;
        this.status = "unavailable";
        this.entries = [];
        this.showEditorError("");
      } else {
        this.status = "error";
        this.showEditorError(workspaceErrorMessage(problem, "Список workspace"));
      }
      this.renderWorkspace();
      this.renderEditorContext();
    }
  }

  async openWorkspaceFile(path) {
    if (!this.sessionId) return;
    const seq = ++this.seq;
    this.status = "loading";
    this.showEditorError("");
    this.renderEditorContext();
    try {
      const payload = await readWorkspaceFile(this.sessionId, path);
      if (seq !== this.seq) return;
      this.file = payload ?? {};
      this.workspaceRoot = payload?.root ?? this.workspaceRoot;
      this.path = parentWorkspacePath(payload?.path ?? path);
      this.status = "ready";
      const content = payload?.content ?? payload?.text ?? "";
      this.savedContent = typeof content === "string" ? content : String(content);
      this.fileDirty = false;
      this.saving = false;
      const area = this.root?.querySelector("#editor-file-content");
      if (area) area.value = this.savedContent;
      this.renderEditorFileMeta();
      this.renderWorkspace();
      this.renderEditorContext();
    } catch (problem) {
      if (seq !== this.seq) return;
      this.status = "error";
      this.showEditorError(workspaceErrorMessage(problem, "Чтение файла"));
      this.renderEditorContext();
    }
  }

  onEditorInput() {
    const area = this.root?.querySelector("#editor-file-content");
    this.fileDirty = (area?.value ?? "") !== this.savedContent;
    this.renderEditorDirty();
    this.renderEditorContext();
  }

  renderEditorDirty() {
    const dirty = this.root?.querySelector("#editor-file-dirty");
    if (dirty) {
      dirty.hidden = !this.fileDirty;
      dirty.textContent = this.fileDirty ? "unsaved" : "";
    }
    const save = this.root?.querySelector("#editor-save");
    if (save) {
      save.disabled = !this.sessionId || !this.file?.path || !this.fileDirty || this.saving;
    }
    const newFile = this.root?.querySelector("#editor-new-file");
    if (newFile) newFile.disabled = !this.sessionId || this.saving;
    this.renderEditorEntryActions();
  }

  renderEditorFileMeta() {
    const payload = this.file;
    const filePath = this.root?.querySelector("#editor-file-path");
    if (filePath) filePath.textContent = payload?.path ?? "файл не открыт";
    const meta = this.root?.querySelector("#editor-file-meta");
    if (!meta) return;
    const parts = [];
    if (payload?.encoding) parts.push(payload.encoding || "utf-8");
    if (payload?.size != null) parts.push(`${payload.size} B`);
    if (payload?.sha256) parts.push(`sha256: ${String(payload.sha256).slice(0, 12)}…`);
    meta.textContent = parts.join(" · ");
  }

  async saveWorkspaceFile() {
    if (!this.sessionId || !this.file?.path || this.saving) return;
    const area = this.root?.querySelector("#editor-file-content");
    const content = area?.value ?? "";
    if (!this.fileDirty) return;
    const expectedSha = typeof this.file.sha256 === "string" && this.file.sha256 ? this.file.sha256 : null;
    this.saving = true;
    this.renderEditorDirty();
    this.showEditorError("");
    try {
      const payload = await writeWorkspaceFile(this.sessionId, this.file.path, content, expectedSha);
      this.file = { ...this.file, ...payload, content, text: content };
      this.workspaceRoot = payload?.root ?? this.workspaceRoot;
      this.savedContent = content;
      this.fileDirty = false;
      this.saving = false;
      this.status = "saved";
      this.renderEditorFileMeta();
      this.renderEditorDirty();
      this.renderEditorContext();
      this.context?.status?.(`Файл ${this.file.path} сохранён`);
    } catch (problem) {
      this.saving = false;
      const message = workspaceErrorMessage(problem, "Сохранение файла");
      const conflict = problem?.code === "sha256_conflict" || problem?.status === 409;
      if (conflict && this.file?.path) {
        const path = this.file.path;
        await this.openWorkspaceFile(path);
        this.status = "error";
        this.showEditorError(message);
      } else {
        this.status = "error";
        this.showEditorError(message);
      }
      this.renderEditorDirty();
      this.renderEditorContext();
    }
  }

  async createWorkspaceFile() {
    if (!this.sessionId || this.saving) return;
    const input = this.root?.querySelector("#editor-new-name");
    const name = input?.value.trim() ?? "";
    if (!name) {
      this.showEditorError("New file: имя обязательно");
      return;
    }
    if (this.entries.some((entry) => entry.name === name)) {
      this.showEditorError(`New file: ${name} уже существует`);
      return;
    }
    const target = workspaceEntryPath(this.path, name);
    this.saving = true;
    this.renderEditorDirty();
    this.showEditorError("");
    try {
      const payload = await writeWorkspaceFile(this.sessionId, target, "", null);
      if (input) input.value = "";
      this.context?.status?.(`Файл ${target} создан`);
      await this.loadWorkspace(this.path);
      await this.openWorkspaceFile(payload?.path ?? target);
      this.status = "saved";
      this.saving = false;
      this.renderEditorDirty();
      this.renderEditorContext();
    } catch (problem) {
      this.saving = false;
      this.status = "error";
      this.showEditorError(workspaceErrorMessage(problem, "Создание файла"));
      this.renderEditorDirty();
      this.renderEditorContext();
    }
  }

  selectWorkspaceEntry(entry, path) {
    this.selectedEntry = { ...entry, path };
    const input = this.root?.querySelector("#editor-rename-name");
    if (input) input.value = entry.name;
    this.renderEditorEntryActions();
    for (const row of this.root?.querySelectorAll(".workspace-entry") ?? []) {
      row.setAttribute("aria-selected", String(row.dataset.entryPath === path));
    }
  }

  renderEditorEntryActions() {
    const entry = this.selectedEntry;
    const input = this.root?.querySelector("#editor-rename-name");
    const rename = this.root?.querySelector("#editor-rename");
    const remove = this.root?.querySelector("#editor-delete-entry");
    const disabled = !this.sessionId || !entry || this.saving;
    if (rename) rename.disabled = disabled;
    if (remove) remove.disabled = disabled || entry?.type !== "file";
    if (input) input.disabled = disabled;
  }

  discardDirtyForPath(path) {
    if (!this.fileDirty || !this.file?.path) return "";
    const openPath = this.file.path;
    if (openPath !== path && !openPath.startsWith(`${path}/`)) return "";
    const warning = `Несохранённые изменения в ${openPath} сброшены`;
    const area = this.root?.querySelector("#editor-file-content");
    this.savedContent = area?.value ?? this.savedContent;
    this.fileDirty = false;
    this.renderEditorDirty();
    return warning;
  }

  async deleteSelectedWorkspaceEntry() {
    const entry = this.selectedEntry;
    if (!entry?.path || this.saving) return;
    if (entry.type !== "file") {
      this.showEditorError("Delete: удаление папок не поддерживается");
      return;
    }
    const path = entry.path;
    const wasOpen = this.file?.path === path;
    const warning = this.discardDirtyForPath(path);
    this.saving = true;
    this.renderEditorEntryActions();
    this.showEditorError("");
    try {
      await deleteWorkspaceFile(this.sessionId, path);
      if (wasOpen) {
        this.file = null;
        this.savedContent = "";
        this.fileDirty = false;
        const area = this.root?.querySelector("#editor-file-content");
        if (area) area.value = "";
      }
      this.selectedEntry = null;
      await this.loadWorkspace(this.path);
      this.saving = false;
      this.status = "ready";
      this.renderEditorEntryActions();
      this.renderEditorFileMeta();
      this.renderEditorContext();
      this.context?.status?.(`Файл ${path} удалён`);
      if (warning) this.showEditorError(warning);
    } catch (problem) {
      this.saving = false;
      this.status = "error";
      this.showEditorError(workspaceErrorMessage(problem, "Удаление файла"));
      this.renderEditorEntryActions();
      this.renderEditorContext();
    }
  }

  async renameSelectedWorkspaceEntry() {
    const entry = this.selectedEntry;
    if (!entry?.path || this.saving) return;
    const input = this.root?.querySelector("#editor-rename-name");
    const value = input?.value.trim() ?? "";
    if (!value) {
      this.showEditorError("Rename: новое имя или путь обязательны");
      return;
    }
    const source = entry.path;
    const destination = value.includes("/")
      ? value.replace(/^\/+/, "")
      : workspaceEntryPath(parentWorkspacePath(source), value);
    if (!destination || destination === source) {
      this.showEditorError("Rename: путь не изменился");
      return;
    }
    const wasOpen = this.file?.path === source;
    const openPathBefore = this.file?.path ?? null;
    const warning = this.discardDirtyForPath(source);
    this.saving = true;
    this.renderEditorEntryActions();
    this.showEditorError("");
    try {
      await moveWorkspaceFile(this.sessionId, source, destination);
      const movedInside =
        this.path === source || this.path.startsWith(`${source}/`);
      const nextPath = movedInside ? parentWorkspacePath(destination) : this.path;
      this.selectedEntry = {
        ...entry,
        name: destination.split("/").pop() || destination,
        path: destination,
      };
      if (input) input.value = this.selectedEntry.name;
      await this.loadWorkspace(nextPath);
      if (wasOpen) {
        await this.openWorkspaceFile(destination);
      } else if (openPathBefore?.startsWith(`${source}/`)) {
        await this.openWorkspaceFile(
          `${destination}${openPathBefore.slice(source.length)}`,
        );
      }
      this.saving = false;
      this.status = "saved";
      this.renderEditorEntryActions();
      this.renderEditorContext();
      this.context?.status?.(`${source} → ${destination}`);
      if (warning) this.showEditorError(warning);
    } catch (problem) {
      this.saving = false;
      this.status = "error";
      this.showEditorError(workspaceErrorMessage(problem, "Переименование"));
      this.renderEditorEntryActions();
      this.renderEditorContext();
    }
  }

  renderWorkspace() {
    const box = this.root?.querySelector("#editor-workspace-list");
    if (!box) return;
    box.replaceChildren();
    const count = this.root?.querySelector("#editor-entries-count");
    if (count) count.textContent = String(this.entries.length);
    const pathEl = this.root?.querySelector("#editor-path");
    if (pathEl) pathEl.textContent = this.path || ".";
    const up = this.root?.querySelector("#editor-up");
    if (up) up.disabled = !this.sessionId || this.path === ".";
    this.renderEditorEntryActions();
    const rootPill = this.root?.querySelector("#editor-root-pill");
    if (rootPill) rootPill.textContent = this.workspaceRoot || "—";
    if (!this.file) {
      const area = this.root?.querySelector("#editor-file-content");
      if (area) area.value = "";
      this.savedContent = "";
      this.fileDirty = false;
      this.renderEditorFileMeta();
    }
    this.renderEditorDirty();
    if (!this.workspaceAvailable) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Workspace viewer недоступен в этом runtime.";
      box.append(note);
      return;
    }
    if (!this.sessionId) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Выбери сессию для просмотра workspace.";
      box.append(note);
      return;
    }
    if (this.entries.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Папка пуста.";
      box.append(note);
      return;
    }
    for (const entry of this.entries) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `workspace-entry ${entry.type}${entry.readable ? "" : " unreadable"}`;
      row.dataset.entryName = entry.name;
      const entryPath = workspaceEntryPath(this.path, entry.name);
      row.dataset.entryPath = entryPath;
      row.setAttribute("aria-selected", String(this.selectedEntry?.path === entryPath));
      row.disabled = !entry.readable;
      row.title = `${entry.type} · readable: ${entry.readable}`;
      const name = document.createElement("span");
      name.className = "workspace-entry-name";
      name.textContent = entry.name;
      const type = document.createElement("span");
      type.className = "workspace-entry-type";
      type.textContent = entry.type;
      const size = document.createElement("span");
      size.className = "workspace-entry-size meta";
      size.textContent = entry.size == null ? "—" : `${entry.size} B`;
      const readable = document.createElement("span");
      readable.className = "workspace-entry-readable meta";
      readable.textContent = `readable: ${entry.readable ? "true" : "false"}`;
      row.append(name, type, size, readable);
      if (entry.readable) {
        row.addEventListener("click", () => {
          const target = entryPath;
          this.selectWorkspaceEntry(entry, target);
          if (entry.type === "dir") void this.loadWorkspace(target);
          else if (entry.type === "file" || entry.type === "symlink") {
            void this.openWorkspaceFile(target);
          }
        });
      }
      box.append(row);
    }
  }

  renderEditorContext() {
    const box = document.querySelector("#editor-context");
    if (!box) return;
    const row = (name, value) => {
      const div = document.createElement("div");
      div.className = "param-row";
      const dt = document.createElement("dt");
      dt.textContent = name;
      const dd = document.createElement("dd");
      dd.textContent = value;
      div.append(dt, dd);
      return div;
    };
    const status = !this.workspaceAvailable
      ? "unavailable"
      : this.fileDirty
        ? "dirty/unsaved"
        : this.status || "idle";
    const dl = document.createElement("dl");
    dl.className = "param-rows";
    dl.append(
      row("Session", this.sessionId || "—"),
      row("Root", this.workspaceRoot || "—"),
      row("Path", this.path || "."),
      row("Status", status),
    );
    if (this.file?.path) {
      dl.append(
        row("File", this.file.path),
        row("Encoding", this.file.encoding || "utf-8"),
        row("Size", this.file.size != null ? `${this.file.size} B` : "—"),
        row("SHA256", this.file.sha256 ? String(this.file.sha256).slice(0, 16) : "—"),
      );
    }
    box.replaceChildren(dl);
  }
}

/* ── Agent (chat) ────────────────────────────────────────────────────── */

export class AgentPanel extends Panel {
  constructor() {
    super({ id: "agent", title: "Агент" });
    this.current = null;
    this.busy = false;
    this.loading = false;
    this.pending = null;
    this.line = null;
    this.lineTurns = [];
    this.allTurns = [];
    this.selecting = false;
    this.lastLoadError = false;
    this.selected = new Set();
    this.summarizing = false;
    this.summaries = [];
    this.agents = new Map();
    this.roles = [];
    this.sessions = [];
    this.sessionInfo = null;
    this.capabilities = null;
    this.pendingAttachments = [];
    this.stepsByTurn = new Map();
    this.approvalInfo = null;
    this.approvals = [];
    this.selectedApprovalId = null;
    this.approvalDetail = null;
    this.approvalsLoading = false;
    this.inboxItems = [];
    this.inboxSeq = 0;
    this.inboxLoading = false;
    this.participants = [];
    this.participantsSeq = 0;
    this.mentionParticipantId = "";
    this.invocations = [];
    this.invocationsSeq = 0;
    this.compactions = [];
    this.compactionsSeq = 0;
    this.compactionsAvailable = true;
    this.scheduleCompactionsReload = debounce(() => {
      if (this.current) void this.loadCompactions(this.current);
    }, 250);
    this.shellJobs = [];
    this.shellJobsSeq = 0;
    this.shellJobsAvailable = true;
    this.selectedShellJobId = null;
    this.shellJobOutput = null;
    this.notes = [];
    this.notesSeq = 0;
    this.notesAvailable = true;
    this.noteEditor = null;
    this.scheduleNotesReload = debounce(() => {
      if (this.current) void this.loadNotes(this.current);
    }, 250);
    this.approvalsLoadSeq = 0;
    this.approvalDetailSeq = 0;
    this.approvalLimit = 20;
    this.scheduleApprovalsReload = debounce(() => {
      if (this.root || this.panelRoot) void this.loadApprovals({ quiet: true });
    }, 250);
    this.drafts = new Map();
    this.queuedSession = null;
    this.setup = { role: "", cwd: DEFAULT_CWD, project: "" };
    this.setupDraft = "";
    this.setupOpen = false;
    this.rail = null;
    this.panelRoot = null;
    this.modeLabel = null;
    this.threshold = 12000;
    this.scheduleSessionsReload = debounce(() => {
      if (this.root) void this.loadSessions();
    }, 250);
    this.scheduleTurnsReload = debounce(() => {
      if (this.current && !this.busy) void this.loadTurns();
    }, 250);
  }

  /* DOM getters */

  q(selector) {
    return (
      this.root?.querySelector(selector) ??
      this.panelRoot?.querySelector(selector) ??
      null
    );
  }

  threadEl() {
    return this.q("#agent-messages");
  }

  sessionsEl() {
    return this.rail?.querySelector("#agent-sessions") ?? document.querySelector("#agent-sessions");
  }

  newChatButton() {
    return this.rail?.querySelector("#new-chat") ?? document.querySelector("#new-chat");
  }

  inputEl() {
    return this.q("#agent-input");
  }

  renderParamsPanel() {
    if (!this.panelRoot) return;
    this.panelRoot.innerHTML = `
      <div id="agent-params" class="params">
        <section class="params-section mode-only archive-only" id="archive-context-section">
          <div class="params-head">
            <h3>Архив</h3>
            <span id="archive-context-total" class="pill">—</span>
          </div>
          <div id="archive-context"></div>
          <p class="hint left archive-context-empty">Параметры поиска и выбранный объект.</p>
        </section>
        <section class="params-section mode-only editor-only" id="editor-context-section">
          <div class="params-head">
            <h3>Редактор</h3>
            <span class="pill">placeholder</span>
          </div>
          <div id="editor-context">
            <p class="muted">Workspace не выбран. Файлы и заметки коллекций появятся после подключения редактора.</p>
            <dl class="param-rows">
              <div class="param-row"><dt>Режим</dt><dd>editor</dd></div>
              <div class="param-row"><dt>Файл</dt><dd>не открыт</dd></div>
              <div class="param-row"><dt>Workspace</dt><dd>не выбран</dd></div>
              <div class="param-row"><dt>Статус</dt><dd>placeholder</dd></div>
            </dl>
          </div>
        </section>
        <section class="params-section mode-only settings-only" id="settings-context-section">
          <div class="params-head">
            <h3>Настройки</h3>
          </div>
          <p class="muted">Настройки открыты в основной области.</p>
        </section>
        <section id="agent-approval" class="approval" hidden>
          <div class="approval-head">
            <span class="approval-icon" aria-hidden="true">!</span>
            <div id="agent-approval-text" class="approval-text"></div>
          </div>
          <div id="agent-approval-meta" class="meta" hidden></div>
          <div id="agent-approval-decision" class="meta" hidden></div>
          <div class="approval-actions">
            <button type="button" id="agent-approve" class="primary">Одобрить</button>
          </div>
        </section>
        <section class="params-section" id="approvals-section">
          <div class="params-head">
            <h3>Одобрения</h3>
            <span id="approvals-count" class="pill">0</span>
            <button type="button" id="approvals-refresh" class="icon-btn" title="Обновить approvals">⟳</button>
          </div>
          <div id="approvals-error" class="error" hidden></div>
          <div id="approvals-list" class="approval-list"></div>
          <button type="button" id="approvals-more" class="ghost small" hidden>Показать ещё</button>
          <div id="approval-detail" class="approval-detail" hidden>
            <div id="approval-detail-title" class="approval-text"></div>
            <div id="approval-detail-meta" class="meta" hidden></div>
            <div id="approval-detail-decision" class="meta" hidden></div>
            <label class="field">Причина отказа
              <input id="approval-deny-reason" type="text" placeholder="необязательно" autocomplete="off">
            </label>
            <div class="approval-actions">
              <button type="button" id="approval-approve" class="primary">Одобрить</button>
              <button type="button" id="approval-deny" class="ghost">Отклонить</button>
            </div>
          </div>
        </section>
        <section class="params-section">
          <div class="params-head">
            <h3>Разговор</h3>
            <button type="button" id="params-refresh" class="icon-btn" title="Обновить детали">⟳</button>
          </div>
          <div id="session-params" class="param-rows"></div>
        </section>
        <section class="params-section chat-only" id="session-participants-section">
          <div class="params-head">
            <h3>Участники</h3>
            <span id="participants-count" class="pill">0</span>
            <button type="button" id="participants-refresh" class="icon-btn" title="Обновить участников">⟳</button>
          </div>
          <div id="session-participants" class="participant-list"></div>
        </section>
        <section class="params-section chat-only" id="session-invocations-section">
          <div class="params-head">
            <h3>Вызовы агентов</h3>
            <span id="invocations-count" class="pill">0</span>
            <button type="button" id="invocations-refresh" class="icon-btn" title="Обновить вызовы">⟳</button>
          </div>
          <div id="session-invocations" class="invocation-list"></div>
        </section>
        <section class="params-section chat-only" id="session-compactions-section">
          <div class="params-head">
            <h3>Compaction checkpoints</h3>
            <span id="compactions-count" class="pill">0</span>
            <button type="button" id="compactions-refresh" class="icon-btn" title="Обновить checkpoints">⟳</button>
          </div>
          <div id="compactions-error" class="error" hidden></div>
          <div id="session-compactions" class="compaction-list"></div>
          <details id="compaction-create-details" class="compaction-create" hidden>
            <summary>Создать checkpoint</summary>
            <form id="compaction-form">
              <label class="field">Text
                <textarea id="compaction-text" rows="2" placeholder="Краткое содержание покрытых turn'ов"></textarea>
              </label>
              <div class="field-grid">
                <label class="field">Prefix
                  <input id="compaction-prefix" placeholder="1 или t-1,t-2" autocomplete="off">
                </label>
                <label class="field">Owner
                  <input id="compaction-owner" placeholder="shared / participant:alice" autocomplete="off">
                </label>
              </div>
              <div class="setup-actions">
                <button type="submit" id="compaction-save" class="primary small">Создать checkpoint</button>
              </div>
            </form>
          </details>
        </section>
        <section class="params-section chat-only" id="session-shell-jobs-section">
          <div class="params-head">
            <h3>Shell jobs</h3>
            <span id="shell-jobs-count" class="pill">0</span>
            <button type="button" id="shell-jobs-refresh" class="icon-btn" title="Обновить shell jobs">⟳</button>
          </div>
          <div class="filters shell-job-filters">
            <label>Owner
              <select id="shell-jobs-owner">
                <option value="shared">shared</option>
              </select>
            </label>
            <label>Status
              <select id="shell-jobs-status">
                <option value="">все</option>
                <option value="running">running</option>
                <option value="completed">completed</option>
                <option value="failed">failed</option>
                <option value="killed">killed</option>
              </select>
            </label>
          </div>
          <div id="shell-jobs-error" class="error" hidden></div>
          <div id="session-shell-jobs" class="shell-job-list"></div>
          <div id="shell-job-output" class="shell-job-output" hidden>
            <div id="shell-job-output-title" class="shell-job-output-title"></div>
            <div id="shell-job-output-meta" class="meta"></div>
            <div class="shell-job-output-grid">
              <div>
                <div class="meta">stdout</div>
                <pre id="shell-job-stdout" class="shell-job-pre"></pre>
              </div>
              <div>
                <div class="meta">stderr</div>
                <pre id="shell-job-stderr" class="shell-job-pre"></pre>
              </div>
            </div>
            <div class="field-grid">
              <label class="field">Offset
                <input id="shell-job-offset" type="number" min="0" step="1" value="0">
              </label>
              <label class="field">Limit
                <input id="shell-job-limit" type="number" min="1" step="1" value="4000">
              </label>
            </div>
            <div class="setup-actions">
              <button type="button" id="shell-job-output-refresh" class="ghost small">Загрузить output</button>
            </div>
          </div>
        </section>
        <section class="params-section chat-only" id="session-notes-section">
          <div class="params-head">
            <h3>Notes</h3>
            <span id="notes-count" class="pill">0</span>
            <button type="button" id="notes-refresh" class="icon-btn" title="Обновить notes">⟳</button>
          </div>
          <div class="filters note-filters">
            <label>Owner
              <select id="notes-owner-filter">
                <option value="shared">shared</option>
              </select>
            </label>
            <label class="checkbox"><input id="notes-active-only" type="checkbox" checked> active only</label>
          </div>
          <div id="notes-error" class="error" hidden></div>
          <form id="note-create-form" class="note-create">
            <label class="field">Новая note
              <textarea id="note-create-text" rows="2" placeholder="Текст заметки"></textarea>
            </label>
            <div class="field-grid">
              <label class="field">Author
                <select id="note-create-author">
                  <option value="user">user</option>
                  <option value="agent">agent</option>
                </select>
              </label>
              <label class="field">Owner
                <select id="note-create-owner">
                  <option value="shared">shared</option>
                </select>
              </label>
            </div>
            <label class="field">Supersedes
              <input id="note-create-supersedes" placeholder="note_id (необязательно)" autocomplete="off">
            </label>
            <div class="setup-actions">
              <button type="submit" id="note-create-save" class="primary small">Создать note</button>
            </div>
          </form>
          <div id="note-editor" class="note-editor" hidden>
            <div id="note-editor-title" class="note-editor-title"></div>
            <label class="field">Text
              <textarea id="note-editor-text" rows="2"></textarea>
            </label>
            <label class="field" id="note-editor-author-wrap" hidden>Author
              <select id="note-editor-author">
                <option value="user">user</option>
                <option value="agent">agent</option>
              </select>
            </label>
            <div class="setup-actions">
              <button type="button" id="note-editor-save" class="primary small">Сохранить</button>
              <button type="button" id="note-editor-cancel" class="ghost small">Отмена</button>
            </div>
          </div>
          <div id="session-notes" class="note-list"></div>
        </section>
        <section class="params-section chat-only" id="session-profile-section">
          <div class="params-head">
            <h3>Профиль сессии</h3>
            <span id="session-profile-source" class="pill">—</span>
          </div>
          <div id="session-profile-params" class="param-rows"></div>
        </section>
        <section class="params-section chat-only" id="session-model-section">
          <div class="params-head"><h3>Модель</h3></div>
          <div id="session-model-params" class="param-rows"></div>
        </section>
        <section class="params-section chat-only">
          <div class="params-head"><h3>Контекст и память</h3></div>
          <div class="field-grid">
            <label class="field">Порог, символов
              <input id="agent-threshold" type="number" min="100" step="100" value="12000">
            </label>
            <label class="field">Сжатие, %
              <input id="agent-ratio" type="number" min="1" max="90" value="30">
            </label>
          </div>
          <div id="agent-context" class="usage"></div>
          <div id="agent-range-tools" class="range-tools">
            <div class="range-line">
              <span id="agent-selection" class="muted">диапазон не выбран</span>
            </div>
            <div class="range-actions">
              <button type="button" id="range-btn" class="chip" aria-pressed="false" disabled
                title="Выбрать непрерывный диапазон сообщений для сжатия">Диапазон</button>
              <button type="button" id="agent-summarize" class="primary small" disabled>Сжать выбранное</button>
              <button type="button" id="agent-clear-selection" class="ghost small">Сброс</button>
            </div>
            <p class="hint left">
              Включи «Диапазон» и отметь непрерывные сообщения — сжатие создаёт range summary.
            </p>
          </div>
          <div id="agent-summaries" class="summary-list"></div>
        </section>
        <section class="params-section">
          <div class="params-head">
            <h3>Агенты</h3>
            <span id="agent-agents-count" class="pill">0</span>
          </div>
          <div id="agent-agents" class="summary-list"></div>
        </section>
      </div>
    `;
  }

  async mount(root, context) {
    await super.mount(root, context);
    this.rail = context?.rail?.agent ?? document.querySelector("#rail-agent");
    this.panelRoot = context?.session?.body ?? document.querySelector("#session-body");
    this.modeLabel = document.querySelector("#agent-mode-label");
    root.innerHTML = `
      <div id="agent-messages" class="thread" aria-live="polite"></div>
      <div id="agent-error" class="error" hidden></div>
      <div class="composer-wrap">
        <div id="agent-inbox" class="inbox-queue" hidden></div>
        <div id="agent-attachments" class="attachments" hidden></div>
        <div class="composer">
          <textarea id="agent-input" rows="2" disabled placeholder="Выбери разговор"></textarea>
          <div class="composer-footer">
            <div class="composer-tools">
              <label class="attach" title="Прикрепить изображение">
                <input id="agent-file" type="file" accept="image/*" multiple disabled>
                <span aria-hidden="true">＋</span>
                <span class="sr-only">Прикрепить изображение</span>
              </label>
              <label class="mention-pick" id="agent-mention-wrap" title="Упомянуть агента" hidden>
                <span aria-hidden="true">@</span>
                <select id="agent-mention" aria-label="Упомянуть агента"></select>
              </label>
            </div>
            <span id="context-pill" class="composer-stats" hidden>контекст</span>
            <button id="agent-send" class="send" type="button" disabled aria-label="Отправить">→</button>
          </div>
        </div>
      </div>
    `;
    this.renderParamsPanel();

    this.q("#agent-approve").addEventListener("click", () => {
      void this.approveAndCreate();
    });
    this.q("#agent-summarize").addEventListener("click", () => {
      void this.summarizeSelection();
    });
    this.q("#agent-clear-selection").addEventListener("click", () => {
      this.clearSelection();
    });
    this.q("#agent-threshold").addEventListener("input", () => {
      this.threshold = Number(this.q("#agent-threshold").value) || 12000;
      this.updateContext();
    });
    this.q("#agent-send").addEventListener("click", () => {
      void this.send();
    });
    this.q("#agent-file").addEventListener("change", (event) => {
      void this.uploadSelectedFiles(event.target.files);
    });
    this.q("#agent-input").addEventListener("input", () => {
      this.saveDraft();
      this.resizeInput();
    });
    this.q("#agent-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void this.send();
      }
    });
    this.q("#range-btn").addEventListener("click", () => {
      this.setSummarizing(!this.summarizing);
    });
    this.q("#params-refresh").addEventListener("click", () => {
      void this.refreshParams();
    });
    this.q("#participants-refresh").addEventListener("click", () => {
      void this.loadParticipants();
    });
    this.q("#invocations-refresh").addEventListener("click", () => {
      void this.loadInvocations();
    });
    this.q("#compactions-refresh").addEventListener("click", () => {
      void this.loadCompactions();
    });
    this.q("#shell-jobs-refresh").addEventListener("click", () => {
      void this.loadShellJobs();
    });
    this.q("#shell-jobs-owner").addEventListener("change", () => {
      void this.loadShellJobs();
    });
    this.q("#shell-jobs-status").addEventListener("change", () => {
      void this.loadShellJobs();
    });
    this.q("#shell-job-output-refresh").addEventListener("click", () => {
      if (this.selectedShellJobId) void this.loadShellJobOutput(this.selectedShellJobId);
    });
    this.q("#notes-refresh").addEventListener("click", () => {
      void this.loadNotes();
    });
    this.q("#notes-owner-filter").addEventListener("change", () => {
      void this.loadNotes();
    });
    this.q("#notes-active-only").addEventListener("change", () => {
      void this.loadNotes();
    });
    this.q("#note-create-form").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.createNote();
    });
    this.q("#note-editor-save").addEventListener("click", () => {
      void this.saveNoteEditor();
    });
    this.q("#note-editor-cancel").addEventListener("click", () => {
      this.closeNoteEditor();
    });
    this.q("#compaction-form").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.createCompaction();
    });
    this.q("#agent-mention").addEventListener("change", (event) => {
      const value = event.target.value;
      const selected = this.participants.find(
        (item) => item.participant_id === value && item.status !== "disabled",
      );
      this.mentionParticipantId = selected ? value : "";
      event.target.value = this.mentionParticipantId;
    });
    this.q("#approvals-refresh").addEventListener("click", () => {
      void this.loadApprovals();
    });
    this.q("#approvals-more").addEventListener("click", () => {
      this.approvalLimit += 20;
      this.renderApprovals();
    });
    this.q("#approval-approve").addEventListener("click", () => {
      void this.approveQueueApproval();
    });
    this.q("#approval-deny").addEventListener("click", () => {
      void this.denyQueueApproval();
    });

    this.renderParams();
    this.renderHead();
    this.loading = true;
    this.renderThreadContent();
    this.renderAttachments();
    await this.loadRoleOptions();
    await this.loadSessions();
    await this.loadAgents();
    if (this.current) {
      await this.loadParticipants(this.current);
      await this.loadInvocations(this.current);
      await this.loadCompactions(this.current);
      await this.loadShellJobs(this.current);
      await this.loadNotes(this.current);
    }
  }

  /* Composer */


  composerPlaceholder() {
    if (this.setupOpen) return "Первое сообщение — создаст разговор и отправит";
    if (this.current) return "Сообщение агенту";
    return "Выбери разговор";
  }

  setComposer(enabled, placeholder = null) {
    const input = this.inputEl();
    const send = this.q("#agent-send");
    const file = this.q("#agent-file");
    const attach = this.q(".attach");
    if (input) {
      input.disabled = !enabled;
      input.placeholder = placeholder ?? this.composerPlaceholder();
    }
    if (send) send.disabled = !enabled;
    if (file) file.disabled = !enabled;
    attach?.classList.toggle("disabled", !enabled);
    this.syncActivity();
  }

  setInputValue(value) {
    const input = this.inputEl();
    if (!input) return;
    input.value = value ?? "";
    this.resizeInput();
  }

  resizeInput() {
    const input = this.inputEl();
    if (!input || typeof input.scrollHeight !== "number") return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
  }

  /* Drafts */

  saveDraft() {
    const input = this.inputEl();
    if (!input) return;
    if (this.setupOpen) {
      this.setupDraft = input.value;
      return;
    }
    if (this.current && !this.busy) {
      this.drafts.set(this.current, input.value);
    }
  }

  /* Errors / toast */

  flushQueuedSession() {
    const queued = this.queuedSession;
    this.queuedSession = null;
    if (queued && queued !== this.current) {
      void this.selectSession(queued);
      return true;
    }
    return false;
  }

  syncActivity() {
    if (!this.root) return;
    const activity = this.busy ? "busy" : this.loading ? "loading" : "idle";
    this.root.dataset.activity = activity;
  }

  showError(message) {
    const error = this.q("#agent-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  errorText(prefix, problem) {
    if (problem?.status === 429) {
      return "Слишком много запросов. Подожди пару секунд.";
    }
    return `${prefix}: ${problem?.message ?? problem}`;
  }

  /* Shown when mode switches back to agent */

  onShow() {
    this.focusComposer();
  }

  focusComposer() {
    const input = this.inputEl();
    if (input && !input.disabled) input.focus();
  }

  /* Roles (для формы нового разговора) */

  roleFor(session) {
    const id = session?.role;
    return this.roles.find((role) => role.id === id) ?? null;
  }

  async loadRoleOptions() {
    try {
      const payload = await listAgentRoles();
      this.roles = payload.roles ?? [];
    } catch (problem) {
      this.roles = [];
      this.context?.status?.(`Роли недоступны: ${problem.message ?? problem}`);
    }
    this.renderSetupRoleOptions();
    this.renderParams();
  }

  async refreshRoles() {
    await this.loadRoleOptions();
  }

  renderSetupRoleOptions() {
    const select = this.q("#agent-role");
    if (!select) return;
    const previous = this.setup.role || select.value;
    select.replaceChildren();
    if (this.roles.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "нет ролей — создай в настройках";
      select.append(option);
      select.disabled = true;
      this.setup.role = "";
    } else {
      select.disabled = false;
      for (const role of this.roles) {
        const option = document.createElement("option");
        option.value = role.id;
        option.textContent = role.model ? `${role.id} · ${role.model}` : role.id;
        select.append(option);
      }
      const known = this.roles.some((role) => role.id === previous);
      select.value = known ? previous : this.roles[0].id;
      this.setup.role = select.value;
    }
    this.renderSetupHints();
  }

  renderSetupHints() {
    const box = this.q("#setup-role-hints");
    if (!box) return;
    box.replaceChildren();
    const chips = [];
    if (!this.setupOpen) return;
    const role = this.roles.find((item) => item.id === this.setup.role) ?? null;
    if (!role) {
      chips.push("роль не выбрана");
    } else {
      chips.push(`модель: ${role.model ?? "—"}`);
      chips.push(`глубина субагентов: ${role.max_depth ?? 0}`);
      const tools = Array.isArray(role.tools) ? role.tools : [];
      chips.push(tools.length ? `инструменты: ${tools.join(", ")}` : "инструменты: нет");
      chips.push(`контекст: ${contextModeLabel("dynamic")} · задаёт runtime`);
    }
    for (const text of chips) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = text;
      box.append(chip);
    }
  }

  /* Sessions */

  renderSessions(offline = false) {
    const list = this.sessionsEl();
    if (!list) return;
    list.replaceChildren();
    if (this.sessions.length === 0) {
      const empty = document.createElement("div");
      empty.className = "chat-empty";
      empty.textContent = offline
        ? "runtime недоступен: список разговоров не загружен."
        : "Разговоров пока нет. Начни новый — он появится здесь.";
      list.append(empty);
      return;
    }
    for (const session of [...this.sessions].sort(compareSessions)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chat-item";
      button.dataset.sessionId = session.id;
      button.classList.toggle("active", session.id === this.current && !this.setupOpen);
      button.setAttribute(
        "aria-current",
        session.id === this.current && !this.setupOpen ? "true" : "false",
      );
      const title = document.createElement("strong");
      title.textContent = sessionLabel(session);
      const meta = document.createElement("span");
      meta.textContent = sessionMeta(session);
      button.append(title, meta);
      button.title = `${session.role ?? "разговор"} · ${session.id}`;
      button.addEventListener("click", () => {
        void this.selectSession(session);
      });
      list.append(button);
    }
  }

  async loadSessions() {
    try {
      const payload = await listAgentSessions();
      this.sessions = payload.sessions ?? [];
      this.loading = false;
      this.renderSessions();
      if (this.current) {
        const updated = this.sessions.find((item) => item.id === this.current);
        if (updated) {
          this.sessionInfo = { ...updated, ...(this.sessionInfo ?? {}), id: this.current };
          this.renderHead();
          this.renderParams();
        }
      }
    } catch (problem) {
      this.loading = false;
      this.showError(this.errorText("Рантайм недоступен", problem));
      this.renderSessions(true);
      if (!this.current && !this.setupOpen) this.renderThreadContent();
      return;
    }
    if (!this.current && !this.setupOpen) {
      if (this.sessions.length > 0) await this.selectSession(this.sessions[0]);
      else this.renderThreadContent();
    }
  }

  session() {
    return this.sessionInfo;
  }

  async refreshParams() {
    await this.loadApprovals();
    if (!this.current) return;
    await this.loadSessions();
    await this.loadSessionDetail(this.current);
    await this.loadParticipants(this.current);
    await this.loadInvocations(this.current);
    await this.loadCompactions(this.current);
    await this.loadShellJobs(this.current);
    await this.loadNotes(this.current);
  }

  async loadSessionDetail(id) {
    try {
      const detail = await getAgentSession(id);
      if (!detail || typeof detail !== "object" || this.current !== id) return;
      this.sessionInfo = { ...(this.sessionInfo ?? {}), ...detail, id };
      const index = this.sessions.findIndex((item) => item.id === id);
      if (index >= 0) this.sessions[index] = { ...this.sessions[index], ...detail, id };
      this.renderHead();
      this.renderParams();
      if (Array.isArray(detail.participants) && this.participants.length === 0) {
        this.participants = effectiveParticipants(detail.participants, this.sessionInfo);
        this.renderParticipants();
        this.renderMentionOptions();
      }
    } catch {
      // список сессий уже дал базовые поля; детали — необязательны
    }
  }

  async selectSession(value) {
    const id = typeof value === "string" ? value : value?.id;
    if (!id) return;
    if (typeof value === "object" && value.kind && !isSessionKind(value.kind)) return;
    if (this.busy || this.selecting) {
      this.queuedSession = id;
      return;
    }
    if (this.current === id && !this.lastLoadError && !this.setupOpen) return;
    this.selecting = true;
    this.saveDraft();
    this.setupOpen = false;
    this.markNewChatButton(false);
    this.current = id;
    this.sessionInfo =
      this.sessions.find((item) => item.id === id) ??
      (typeof value === "object" ? { ...value, id } : { id });
    this.lastLoadError = false;
    this.loading = true;
    this.lineTurns = [];
    this.allTurns = [];
    this.stepsByTurn = new Map();
    this.inboxSeq += 1;
    this.inboxItems = [];
    this.renderInboxQueue();
    this.participantsSeq += 1;
    this.participants = effectiveParticipants(this.sessionInfo?.participants ?? null, this.sessionInfo);
    this.mentionParticipantId = "";
    this.renderParticipants();
    this.renderMentionOptions();
    this.invocationsSeq += 1;
    this.invocations = [];
    this.renderInvocations();
    this.compactionsSeq += 1;
    this.compactions = [];
    this.compactionsAvailable = true;
    this.renderCompactions();
    this.shellJobsSeq += 1;
    this.shellJobs = [];
    this.shellJobsAvailable = true;
    this.selectedShellJobId = null;
    this.shellJobOutput = null;
    this.renderShellJobs();
    this.notesSeq += 1;
    this.notes = [];
    this.notesAvailable = true;
    this.noteEditor = null;
    this.closeNoteEditor();
    this.renderNotes();
    this.selected.clear();
    this.summarizing = false;
    this.syncRangeButton();
    this.showError("");
    this.renderSessions();
    this.renderHead();
    this.renderParams();
    this.updateContext();
    this.renderThreadContent();
    this.setComposer(true);
    this.setInputValue(this.drafts.get(id) ?? "");
    try {
      await this.loadTurns();
    } finally {
      this.loading = false;
      this.selecting = false;
      this.syncActivity();
    }
    void this.loadSessionDetail(id);
    void this.loadInbox(id);
    void this.loadParticipants(id);
    void this.loadInvocations(id);
    void this.loadCompactions(id);
    void this.loadShellJobs(id);
    void this.loadNotes(id);
    this.flushQueuedSession();
  }

  /* Chat head / params */

  renderHead() {
    const label = this.modeLabel ?? document.querySelector("#agent-mode-label");
    if (!label) return;
    let text = "Агент";
    if (this.setupOpen) {
      text = "Агент: Новый разговор";
    } else {
      const session = this.session();
      if (session?.id) text = `Агент: ${sessionLabel(session)}`;
    }
    label.textContent = text;
    const tab = label.closest("[data-mode]");
    if (tab) tab.title = text;
    this.syncRangeButton();
  }

  syncRangeButton() {
    const button = this.q("#range-btn");
    if (!button) return;
    button.disabled = !this.current || this.setupOpen || this.busy;
    button.setAttribute("aria-pressed", String(this.summarizing));
  }

  paramRow(name, value, mono = false) {
    const row = document.createElement("div");
    row.className = "param-row";
    const dt = document.createElement("dt");
    dt.textContent = name;
    const dd = document.createElement("dd");
    if (mono) {
      const code = document.createElement("code");
      code.textContent = value;
      dd.append(code);
    } else {
      dd.textContent = value;
    }
    row.append(dt, dd);
    return row;
  }

  setCapabilities(payload) {
    this.capabilities = payload ?? null;
    this.renderParams();
  }

  resetParamBox(box, text) {
    if (!box) return;
    box.replaceChildren();
    if (!text) return;
    const note = document.createElement("p");
    note.className = "muted";
    note.textContent = text;
    box.append(note);
  }

  renderParams() {
    const box = this.q("#session-params");
    if (!box) return;
    this.q("#agent-params")?.classList.toggle("is-setup", this.setupOpen);
    box.replaceChildren();
    const profileBox = this.q("#session-profile-params");
    const profileSource = this.q("#session-profile-source");
    const modelBox = this.q("#session-model-params");
    if (this.setupOpen) {
      this.resetParamBox(box, "Разговор ещё не создан: заполни роль и каталог в форме.");
      if (profileSource) profileSource.textContent = "—";
      this.resetParamBox(profileBox, "");
      this.resetParamBox(modelBox, "");
      return;
    }
    const session = this.session();
    if (!session?.id) {
      this.resetParamBox(box, "Разговор не выбран.");
      if (profileSource) profileSource.textContent = "—";
      this.resetParamBox(profileBox, "");
      this.resetParamBox(modelBox, "");
      return;
    }
    const role = this.roleFor(session);
    const dl = document.createElement("dl");
    dl.className = "param-rows";
    dl.append(
      this.paramRow("Роль", session.role || "—"),
      this.paramRow("Каталог", session.cwd || "—"),
      this.paramRow("Проект", session.project || "—"),
      this.paramRow("Контекст", contextModeLabel(session.context_mode)),
      this.paramRow("Создан", timeLabel(session.created_at) || "—"),
      this.paramRow("ID", session.id, true),
    );
    box.append(dl);
    this.renderModelParams(role);
    this.renderProfileParams(session, role);
  }

  renderModelParams(role) {
    const box = this.q("#session-model-params");
    if (!box) return;
    box.replaceChildren();
    const modelMetadata = findModelMetadata(this.capabilities, role);
    const dl = document.createElement("dl");
    dl.className = "param-rows";
    dl.append(this.paramRow("Модель", role?.model || "—"));
    if (role?.model) {
      dl.append(
        this.paramRow("Vision", modelMetadata ? (modelMetadata.vision ? "да" : "нет") : "—"),
        this.paramRow("Tools модели", formatModelTools(modelMetadata?.tools)),
      );
      if (modelMetadata?.provider_id) {
        dl.append(this.paramRow("Провайдер модели", modelMetadata.provider_id));
      }
    }
    box.append(dl);
  }

  renderProfileParams(session, role) {
    const box = this.q("#session-profile-params");
    const source = this.q("#session-profile-source");
    if (!box) return;
    const profile = effectiveSessionProfile(session, role);
    if (source) {
      source.textContent = profile.declared ? "effective" : "legacy fallback";
      source.dataset.source = profile.declared ? "profile" : "legacy";
    }
    const dl = document.createElement("dl");
    dl.className = "param-rows profile-rows";
    dl.append(
      this.paramRow("Инструменты", profile.tools.length ? profile.tools.join(", ") : "—"),
      this.paramRow("Возможности", profile.capabilities.length ? profile.capabilities.join(", ") : "—"),
      this.paramRow(
        "Лимит контекста",
        profile.context_limit !== null ? String(profile.context_limit) : "—",
      ),
      this.paramRow(
        "Глубина субагентов",
        profile.max_depth !== null ? String(profile.max_depth) : "—",
      ),
      this.paramRow("Область workspace", profile.workspace_scope || "—"),
      this.paramRow("Архитектура", profile.architecture || "—"),
    );
    box.replaceChildren(dl);
  }

  /* Thread */

  markNewChatButton(active) {
    const button = this.newChatButton();
    if (button) button.setAttribute("aria-pressed", String(active));
  }

  emptyState({ icon, title, text, actions = [] }) {
    const box = document.createElement("div");
    box.className = "empty";
    const iconNode = document.createElement("div");
    iconNode.className = "empty-icon";
    iconNode.textContent = icon;
    iconNode.setAttribute("aria-hidden", "true");
    const heading = document.createElement("h3");
    heading.className = "empty-title";
    heading.textContent = title;
    const body = document.createElement("p");
    body.className = "empty-text";
    body.textContent = text;
    box.append(iconNode, heading, body);
    if (actions.length > 0) {
      const row = document.createElement("div");
      row.className = "empty-actions";
      for (const action of actions) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = action.className ?? "primary small";
        button.textContent = action.label;
        button.addEventListener("click", action.onClick);
        row.append(button);
      }
      box.append(row);
    }
    return box;
  }

  renderThreadContent() {
    const thread = this.threadEl();
    if (!thread) return;
    this.syncActivity();
    if (this.setupOpen) {
      this.renderSetup();
      return;
    }
    thread.replaceChildren();
    if (this.loading) {
      const row = document.createElement("div");
      row.className = "typing-row";
      row.textContent = "Загружаю историю…";
      thread.append(row);
      return;
    }
    if (!this.current) {
      thread.append(
        this.emptyState({
          icon: "H",
          title: "Начни разговор",
          text: "Выбери разговор слева или создай новый: роль и каталог уходят в runtime.",
          actions: [
            {
              label: "＋ Новый разговор",
              className: "primary small",
              onClick: () => this.startSetup(),
            },
          ],
        }),
      );
      return;
    }
    this.lineTurns.forEach((turn, index) => thread.append(this.message(turn, index)));
    if (this.lineTurns.length === 0 && !this.busy) {
      thread.append(
        this.emptyState({
          icon: "→",
          title: "В линии пока нет сообщений",
          text: "Напиши первое сообщение в поле ниже — ответ появится здесь.",
        }),
      );
    }
  }

  renderSetup() {
    const thread = this.threadEl();
    if (!thread) return;
    thread.replaceChildren();
    const form = document.createElement("form");
    form.id = "agent-create";
    form.className = "setup-panel message setup-message";
    form.innerHTML = `
      <div class="setup-title">
        <div>
          <h3>Параметры разговора</h3>
          <p class="muted">Создают сессию в runtime. Черновик первого сообщения можно писать сразу.</p>
        </div>
        <span class="chip">новый</span>
      </div>
      <label>Роль
        <select id="agent-role"></select>
      </label>
      <div class="setup-grid">
        <label>Рабочая директория
          <input id="agent-cwd" placeholder="/абсолютный/путь" autocomplete="off">
        </label>
        <label>Проект
          <input id="new-project" placeholder="необязательно" autocomplete="off">
        </label>
      </div>
      <label>Тип контекста
        <select id="new-context" disabled title="задаётся runtime">
          <option value="dynamic">динамика — задаёт runtime</option>
        </select>
      </label>
      <div class="setup-role-card">
        <div class="setup-hints" id="setup-role-hints"></div>
        <p class="hint left">Глубина субагентов, модель и инструменты берутся из роли.</p>
      </div>
      <div class="setup-actions">
        <button type="button" id="cancel-setup" class="ghost">Отмена</button>
        <button type="submit" id="new-session-create" class="primary">Создать разговор</button>
      </div>
    `;
    thread.append(form);
    form.querySelector("#cancel-setup").addEventListener("click", () => {
      this.cancelSetup();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.createSessionFromForm();
    });
    form.querySelector("#agent-role").addEventListener("change", () => {
      this.syncSetupFields();
      this.renderSetupHints();
    });
    for (const selector of ["#agent-cwd", "#new-project"]) {
      form.querySelector(selector).addEventListener("input", () => {
        this.syncSetupFields();
      });
    }
    this.fillSetupForm();
    this.renderSetupRoleOptions();
  }

  fillSetupForm() {
    const cwd = this.q("#agent-cwd");
    const project = this.q("#new-project");
    if (cwd) cwd.value = this.setup.cwd ?? DEFAULT_CWD;
    if (project) project.value = this.setup.project ?? "";
  }

  syncSetupFields() {
    if (!this.setupOpen) return;
    const role = this.q("#agent-role");
    const cwd = this.q("#agent-cwd");
    const project = this.q("#new-project");
    this.setup = {
      role: role?.value ?? this.setup.role,
      cwd: cwd?.value ?? this.setup.cwd,
      project: project?.value ?? this.setup.project,
    };
  }

  startSetup() {
    if (this.busy) {
      this.context?.toast?.("Дождись ответа агента — потом начнём новый разговор");
      return;
    }
    if (this.setupOpen) {
      this.focusComposer();
      return;
    }
    this.saveDraft();
    this.setupOpen = true;
    this.summarizing = false;
    this.selected.clear();
    this.showError("");
    this.markNewChatButton(true);
    this.renderSessions();
    this.renderHead();
    this.renderThreadContent();
    this.renderParams();
    this.updateContext();
    this.setComposer(true, "Первое сообщение — создаст разговор и отправит");
    this.setInputValue(this.setupDraft);
    this.focusComposer();
  }

  cancelSetup() {
    if (!this.setupOpen) return;
    this.setupOpen = false;
    this.setupDraft = "";
    this.markNewChatButton(false);
    this.renderSessions();
    this.renderHead();
    this.renderParams();
    this.updateContext();
    this.renderThreadContent();
    if (this.current) {
      this.setComposer(true);
      this.setInputValue(this.drafts.get(this.current) ?? "");
    } else {
      this.setComposer(false);
      this.setInputValue("");
    }
  }

  /* Message rendering */

  message(turn, index = 0) {
    const author = turn.author === "user" ? "user" : turn.author === "agent" ? "agent" : String(turn.author ?? "agent");
    const row = document.createElement("article");
    row.className = `message ${author}`;
    row.dataset.turnId = turn.id;
    const lifecycle = resolveTurnLifecycle(turn);
    row.dataset.turnStatus = lifecycle.status;
    row.classList.add(`turn-status-${lifecycle.status}`);
    if (this.summarizing && this.selected.has(turn.id)) row.classList.add("selected");

    const head = document.createElement("div");
    head.className = "message-head";
    if (this.summarizing) {
      const select = document.createElement("input");
      select.type = "checkbox";
      select.className = "range-select";
      select.checked = this.selected.has(turn.id);
      select.title = "Выбрать сообщение для сжатия";
      select.setAttribute("aria-label", `Выбрать сообщение ${index + 1}`);
      select.addEventListener("change", () => {
        if (select.checked) this.selected.add(turn.id);
        else this.selected.delete(turn.id);
        row.classList.toggle("selected", select.checked);
        this.updateSelection();
      });
      head.append(select);
    }
    const authorEl = document.createElement("span");
    authorEl.className = "author";
    const fallbackAuthor = author === "user" ? "вы" : "агент";
    const senderId =
      typeof turn.sender_participant_id === "string" && turn.sender_participant_id.trim()
        ? turn.sender_participant_id
        : null;
    const targetId =
      typeof turn.target_participant_id === "string" && turn.target_participant_id.trim()
        ? turn.target_participant_id
        : null;
    authorEl.textContent = senderId
      ? participantDisplayName(this.participants, senderId, fallbackAuthor)
      : fallbackAuthor;
    if (senderId) {
      authorEl.title = `sender_participant_id: ${senderId}`;
      const senderEl = document.createElement("span");
      senderEl.className = "participant-id message-sender-id";
      senderEl.textContent = `@${senderId}`;
      head.append(authorEl, senderEl);
    } else {
      head.append(authorEl);
    }
    if (targetId) {
      const targetEl = document.createElement("span");
      targetEl.className = "message-target";
      targetEl.textContent = `→ @${participantDisplayName(this.participants, targetId, targetId)}`;
      targetEl.title = `target_participant_id: ${targetId}`;
      head.append(targetEl);
    }
    const invocation = this.invocationForTurn(turn);
    if (invocation) {
      row.dataset.invocationId = invocation.invocation_id;
      const invEl = document.createElement("button");
      invEl.type = "button";
      invEl.className = `message-invocation status-${invocationStatusLabel(invocation.status)}`;
      invEl.textContent = `↳ ${invocation.invocation_id} · ${invocationPath(invocation)}`;
      invEl.title = `invocation ${invocation.invocation_id}`;
      invEl.addEventListener("click", () => {
        const target = this.q(`#session-invocations [data-invocation-id="${CSS.escape(invocation.invocation_id)}"]`);
        target?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
      head.append(invEl);
    }
    const lifecycleEls = this.turnLifecycleElements(lifecycle);
    if (lifecycleEls.childNodes.length > 0) head.append(lifecycleEls);
    const timeEl = document.createElement("span");
    timeEl.className = "turn-time";
    timeEl.textContent = turn.created_at ?? "";
    head.append(timeEl);
    row.append(head);

    const body = document.createElement("div");
    body.className = "message-body";
    const text = document.createElement("div");
    text.className = "message-text";
    const rawText = typeof turn.text === "string" ? turn.text : "";
    if (!rawText && lifecycle.status !== "complete") {
      text.classList.add("empty");
      text.textContent = "—";
    } else {
      text.textContent = rawText;
    }
    body.append(text);
    row.append(body);

    const attachments = this.attachmentsElement(turn.attachments);
    if (attachments) row.append(attachments);

    const steps = this.stepsByTurn.get(turn.id) ?? [];
    const stepsEl = this.stepsElement(steps);
    if (stepsEl) row.append(stepsEl);

    const siblings = this.allTurns.filter(
      (item) => item.parent_id === turn.parent_id && item.author === turn.author,
    );
    if (siblings.length > 1) {
      const branches = document.createElement("div");
      branches.className = "branch-row";
      const label = document.createElement("span");
      label.className = "branch-label";
      label.textContent = "ветка";
      branches.append(label);
      siblings.forEach((sibling, position) => {
        const button = document.createElement("button");
        button.type = "button";
        const current = sibling.id === turn.id;
        button.className = `branch-btn${current ? " current" : ""}`;
        button.textContent = String(position + 1);
        button.title = sibling.text?.slice(0, 120) ?? "";
        button.setAttribute("aria-label", `Ветка ${position + 1}`);
        if (current) button.setAttribute("aria-current", "true");
        button.addEventListener("click", () => {
          if (sibling.id === turn.id) return;
          void this.setTip(sibling.id);
        });
        branches.append(button);
      });
      row.append(branches);
    }

    if (turn.frame_id) {
      const details = document.createElement("details");
      details.className = "turn-meta";
      const summary = document.createElement("summary");
      summary.textContent = "детали";
      const line = document.createElement("div");
      line.className = "meta";
      line.textContent = `frame ${turn.frame_id}`;
      details.append(summary, line);
      row.append(details);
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
    const input = this.q("#agent-file");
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
    const box = this.q("#agent-attachments");
    if (!box) return;
    box.replaceChildren();
    box.hidden = this.pendingAttachments.length === 0;
    for (const attachment of this.pendingAttachments) {
      const item = document.createElement("figure");
      item.className = "attachment";
      const img = document.createElement("img");
      img.src = blobUrl(attachment.sha256);
      img.alt = attachment.name ?? attachment.media_type;
      img.loading = "lazy";
      const caption = document.createElement("figcaption");
      caption.textContent = `${attachment.name ?? attachment.media_type} · ${attachment.size} B`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = "Убрать вложение";
      remove.setAttribute("aria-label", "Убрать вложение");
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
    const input = this.q("#agent-file");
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

  async loadParticipants(sessionId = this.current) {
    if (!sessionId) {
      this.participants = [];
      this.renderParticipants();
      this.renderMentionOptions();
      return;
    }
    const seq = ++this.participantsSeq;
    try {
      const payload = await listSessionParticipants(sessionId);
      if (seq !== this.participantsSeq || this.current !== sessionId) return;
      this.participants = effectiveParticipants(payload, this.sessionInfo);
    } catch (problem) {
      if (seq !== this.participantsSeq || this.current !== sessionId) return;
      if (problem?.status !== 404 && problem?.code !== "not_found") {
        this.context?.status?.(`Участники недоступны: ${problem.message ?? problem}`);
      }
      this.participants = effectiveParticipants(
        this.sessionInfo?.participants ?? null,
        this.sessionInfo,
      );
    }
    this.renderParticipants();
    this.renderMentionOptions();
    if (!this.busy && this.allTurns.length > 0) this.renderThreadContent();
  }

  renderParticipants() {
    const box = this.q("#session-participants");
    if (!box) return;
    const count = this.q("#participants-count");
    if (count) count.textContent = String(this.participants.length);
    box.replaceChildren();
    if (this.participants.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Участников нет.";
      box.append(note);
      return;
    }
    for (const participant of this.participants) {
      const row = document.createElement("div");
      const status = participant.status === "disabled" ? "disabled" : "active";
      row.className = `participant-item ${participant.kind} ${status}`;
      row.dataset.participantId = participant.participant_id;
      const name = document.createElement("span");
      name.className = "participant-name";
      name.textContent = participant.display_name || participant.participant_id;
      const id = document.createElement("span");
      id.className = "participant-id";
      id.textContent = `@${participant.participant_id}`;
      const kind = document.createElement("span");
      kind.className = "participant-kind";
      kind.textContent = participant.kind;
      const badgeNode = document.createElement("span");
      badgeNode.className = `participant-status status-${status}`;
      badgeNode.textContent = status;
      row.append(name, id, kind, badgeNode);
      if (participant.implicit) {
        const implicit = document.createElement("span");
        implicit.className = "participant-implicit";
        implicit.textContent = "implicit";
        row.append(implicit);
      }
      box.append(row);
    }
    const label = this.modeLabel ?? document.querySelector("#agent-mode-label");
    if (label) {
      const tab = label.closest("[data-mode]");
      const names = this.participants.map((item) => item.display_name || item.participant_id);
      if (tab) tab.title = `${label.textContent} · ${names.join(", ")}`;
    }
    this.renderShellJobOwnerOptions();
    this.renderNoteOwnerOptions();
  }

  renderShellJobOwnerOptions() {
    const select = this.q("#shell-jobs-owner");
    if (!select) return;
    const previous = select.value || "shared";
    const options = ["shared", ...this.participants.map((item) => `participant:${item.participant_id}`)];
    select.replaceChildren();
    for (const value of options) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.append(option);
    }
    select.value = options.includes(previous) ? previous : "shared";
    select.disabled = !this.shellJobsAvailable;
  }

  renderMentionOptions() {
    const wrap = this.q("#agent-mention-wrap");
    const select = this.q("#agent-mention");
    if (!wrap || !select) return;
    const agents = this.participants.filter((item) => item.kind === "agent");
    select.replaceChildren();
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "@ всем";
    select.append(none);
    if (agents.length === 0) {
      wrap.hidden = true;
      select.disabled = true;
      this.mentionParticipantId = "";
      return;
    }
    wrap.hidden = false;
    select.disabled = false;
    for (const agent of agents) {
      const option = document.createElement("option");
      option.value = agent.participant_id;
      const disabled = agent.status === "disabled";
      option.disabled = disabled;
      option.textContent =
        `@${agent.display_name || agent.participant_id} (@${agent.participant_id})` +
        (disabled ? " · disabled" : "");
      select.append(option);
    }
    const current = agents.find(
      (item) => item.participant_id === this.mentionParticipantId && item.status !== "disabled",
    );
    if (current) select.value = current.participant_id;
    else {
      this.mentionParticipantId = "";
      select.value = "";
    }
  }

  mentionPayload() {
    const id = this.mentionParticipantId;
    if (!id) return {};
    const participant = this.participants.find((item) => item.participant_id === id);
    if (!participant || participant.kind !== "agent" || participant.status === "disabled") {
      return {};
    }
    return { participantId: id, targetParticipantId: id };
  }

  clearMention() {
    this.mentionParticipantId = "";
    const select = this.q("#agent-mention");
    if (select) select.value = "";
  }

  async loadInvocations(sessionId = this.current) {
    if (!sessionId) {
      this.invocations = [];
      this.renderInvocations();
      return;
    }
    const seq = ++this.invocationsSeq;
    try {
      const payload = await listSessionInvocations(sessionId);
      if (seq !== this.invocationsSeq || this.current !== sessionId) return;
      this.invocations = normalizeInvocations(payload);
    } catch (problem) {
      if (seq !== this.invocationsSeq || this.current !== sessionId) return;
      if (problem?.status !== 404 && problem?.status !== 503) {
        this.context?.status?.(`Вызовы недоступны: ${problem.message ?? problem}`);
      }
      this.invocations = [];
    }
    this.renderInvocations();
    if (!this.busy && this.allTurns.length > 0) this.renderThreadContent();
  }

  renderInvocations() {
    const box = this.q("#session-invocations");
    if (!box) return;
    const count = this.q("#invocations-count");
    if (count) count.textContent = String(this.invocations.length);
    box.replaceChildren();
    if (this.invocations.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Вызовов агентов нет.";
      box.append(note);
      return;
    }
    for (const invocation of this.invocations) {
      const id = invocation.invocation_id ?? invocation.id;
      if (!id) continue;
      const status = invocationStatusLabel(invocation.status);
      const item = document.createElement("article");
      item.className = `invocation-item status-${status}`;
      item.dataset.invocationId = id;
      const head = document.createElement("div");
      head.className = "invocation-head";
      const path = document.createElement("span");
      path.className = "invocation-path";
      path.textContent = invocationPath(invocation);
      const badgeNode = document.createElement("span");
      badgeNode.className = `invocation-status status-${status}`;
      badgeNode.textContent = status;
      const hop = document.createElement("span");
      hop.className = "invocation-hop";
      hop.textContent = `hop ${invocation.hop ?? "?"}`;
      head.append(path, badgeNode, hop);
      item.append(head);
      const idLine = document.createElement("div");
      idLine.className = "invocation-id meta";
      idLine.textContent = `invocation_id: ${id}`;
      item.append(idLine);
      if (Array.isArray(invocation.chain) && invocation.chain.length > 0) {
        const chain = document.createElement("div");
        chain.className = "invocation-chain meta";
        chain.textContent = `chain: ${invocation.chain.join(" → ")}`;
        item.append(chain);
      }
      const error = invocationErrorText(invocation);
      if (error) {
        const errorEl = document.createElement("div");
        errorEl.className = "invocation-error";
        errorEl.textContent = error;
        item.append(errorEl);
      }
      const links = [];
      if (invocation.user_turn_id) {
        links.push({
          label: `user turn: ${invocation.user_turn_id}`,
          title: "Перейти к user turn",
          run: () => this.focusTurn(invocation.user_turn_id),
        });
      }
      if (invocation.agent_turn_id) {
        links.push({
          label: `agent turn: ${invocation.agent_turn_id}`,
          title: "Перейти к agent turn",
          run: () => this.focusTurn(invocation.agent_turn_id),
        });
      }
      if (invocation.exchange_id) {
        links.push({
          label: `exchange: ${invocation.exchange_id}`,
          title: "Перейти к exchange",
          run: () => this.focusExchange(invocation.exchange_id),
        });
      }
      if (links.length > 0) {
        const row = document.createElement("div");
        row.className = "invocation-links";
        for (const link of links) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "invocation-link";
          button.textContent = link.label;
          button.title = link.title;
          button.addEventListener("click", link.run);
          row.append(button);
        }
        item.append(row);
      }
      if (invocation.response_text) {
        const response = document.createElement("div");
        response.className = "invocation-response";
        response.textContent = truncateText(invocation.response_text, 240);
        item.append(response);
      }
      box.append(item);
    }
  }

  upsertInvocation(invocation) {
    if (!invocation) return;
    const id = invocation.invocation_id ?? invocation.id;
    if (!id) return;
    const normalized = { ...invocation, invocation_id: String(id), id: String(id) };
    this.invocations = dedupeInvocations([...this.invocations, normalized]);
  }

  invocationForTurn(turn) {
    const turnId = turn?.id;
    const exchangeId = turn?.exchange_id;
    if (!turnId && !exchangeId) return null;
    return (
      this.invocations.find(
        (invocation) =>
          (turnId &&
            (invocation.user_turn_id === turnId ||
              invocation.agent_turn_id === turnId)) ||
          (exchangeId && invocation.exchange_id === exchangeId),
      ) ?? null
    );
  }

  focusTurn(turnId) {
    if (!turnId) return;
    const element = this.threadEl()?.querySelector(`[data-turn-id="${CSS.escape(turnId)}"]`);
    if (!element) return;
    element.scrollIntoView({ block: "center", behavior: "smooth" });
    element.classList.add("invocation-linked");
    setTimeout(() => element.classList.remove("invocation-linked"), 1500);
  }

  focusExchange(exchangeId) {
    if (!exchangeId) return;
    const turn = this.allTurns.find((item) => item.exchange_id === exchangeId);
    if (turn?.id) this.focusTurn(turn.id);
  }

  showCompactionsError(message) {
    const error = this.q("#compactions-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async loadCompactions(sessionId = this.current) {
    if (!sessionId) {
      this.compactions = [];
      this.renderCompactions();
      return;
    }
    const seq = ++this.compactionsSeq;
    this.showCompactionsError("");
    try {
      const payload = await listSessionCompactions(sessionId);
      if (seq !== this.compactionsSeq || this.current !== sessionId) return;
      this.compactions = normalizeCompactions(payload);
      this.compactionsAvailable = true;
    } catch (problem) {
      if (seq !== this.compactionsSeq || this.current !== sessionId) return;
      this.compactions = [];
      if (problem?.status === 404 || problem?.status === 503) {
        this.compactionsAvailable = false;
        this.showCompactionsError("");
      } else {
        this.showCompactionsError(compactionErrorMessage(problem, "Список checkpoints"));
      }
    }
    this.renderCompactions();
  }

  renderCompactions() {
    const box = this.q("#session-compactions");
    if (!box) return;
    const count = this.q("#compactions-count");
    if (count) count.textContent = String(this.compactions.length);
    const form = this.q("#compaction-create-details");
    if (form) form.hidden = !this.compactionsAvailable;
    box.replaceChildren();
    if (this.compactions.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Checkpoint'ов нет.";
      box.append(note);
      return;
    }
    for (const item of this.compactions) {
      const status = compactionStatusLabel(item.status);
      const sealed = Boolean(item.sealed ?? item.is_sealed);
      const row = document.createElement("article");
      row.className = `compaction-item status-${status}`;
      row.dataset.compactionId = item.id;
      const head = document.createElement("div");
      head.className = "compaction-head";
      const owner = document.createElement("span");
      owner.className = "compaction-owner";
      owner.textContent = item.owner || "shared";
      const badgeNode = document.createElement("span");
      badgeNode.className = `compaction-status status-${status}`;
      badgeNode.textContent = status;
      const sealedBadge = document.createElement("span");
      sealedBadge.className = `compaction-sealed ${sealed ? "is-sealed" : "is-open"}`;
      sealedBadge.textContent = sealed ? "sealed" : "open";
      head.append(owner, badgeNode, sealedBadge);
      row.append(head);
      const ids = Array.isArray(item.turn_ids) ? item.turn_ids.map(String) : [];
      const coverage = document.createElement("div");
      coverage.className = "compaction-coverage meta";
      coverage.textContent = ids.length
        ? `turns: ${ids.length} · ${truncateText(ids.join(", "), 160)}`
        : "turns: —";
      coverage.title = ids.join(", ");
      row.append(coverage);
      const tip = item.tip ?? item.snapshot?.tip ?? "";
      const tipEl = document.createElement("div");
      tipEl.className = "compaction-tip meta";
      tipEl.textContent = `tip: ${tip || "—"}`;
      row.append(tipEl);
      const sourceHash = item.source_hash ?? item.snapshot?.line_hash ?? "";
      const hashEl = document.createElement("div");
      hashEl.className = "compaction-hash meta";
      hashEl.textContent = `source_hash: ${truncateText(sourceHash || "—", 48)}`;
      hashEl.title = sourceHash;
      row.append(hashEl);
      const created = item.created_at ?? "";
      const createdEl = document.createElement("div");
      createdEl.className = "compaction-created meta";
      createdEl.textContent = `created_at: ${(created && timeLabel(created)) || created || "—"}`;
      createdEl.title = created;
      row.append(createdEl);
      if (item.text) {
        const textEl = document.createElement("div");
        textEl.className = "compaction-text";
        textEl.textContent = truncateText(item.text, 240);
        row.append(textEl);
      }
      box.append(row);
    }
  }

  async createCompaction() {
    if (!this.current) return;
    const text = this.q("#compaction-text")?.value.trim() ?? "";
    const prefix = parseCompactionPrefix(this.q("#compaction-prefix")?.value ?? "");
    const owner = this.q("#compaction-owner")?.value.trim() ?? "";
    if (!text) {
      this.showCompactionsError("Compaction: text обязателен");
      return;
    }
    const body = { text };
    if (prefix !== null) body.prefix = prefix;
    if (owner) body.owner = owner;
    this.showCompactionsError("");
    const button = this.q("#compaction-save");
    if (button) button.disabled = true;
    try {
      await createSessionCompaction(this.current, body);
      const form = this.q("#compaction-form");
      form?.reset();
      await this.loadCompactions(this.current);
      this.context?.status?.("compaction checkpoint создан");
    } catch (problem) {
      this.showCompactionsError(compactionErrorMessage(problem, "Создание checkpoint"));
    } finally {
      if (button) button.disabled = false;
    }
  }

  shellJobsOwner() {
    return this.q("#shell-jobs-owner")?.value || "shared";
  }

  shellJobsStatus() {
    return this.q("#shell-jobs-status")?.value || "";
  }

  showShellJobsError(message) {
    const error = this.q("#shell-jobs-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async loadShellJobs(sessionId = this.current) {
    if (!sessionId) {
      this.shellJobs = [];
      this.renderShellJobs();
      return;
    }
    const seq = ++this.shellJobsSeq;
    this.showShellJobsError("");
    try {
      const payload = await listSessionShellJobs(sessionId, {
        status: this.shellJobsStatus() || null,
        owner: this.shellJobsOwner(),
      });
      if (seq !== this.shellJobsSeq || this.current !== sessionId) return;
      this.shellJobs = normalizeShellJobs(payload);
      this.shellJobsAvailable = true;
    } catch (problem) {
      if (seq !== this.shellJobsSeq || this.current !== sessionId) return;
      this.shellJobs = [];
      if (problem?.status === 404 || problem?.status === 503) {
        this.shellJobsAvailable = false;
        this.showShellJobsError("");
      } else {
        this.showShellJobsError(shellJobErrorMessage(problem, "Список shell jobs"));
      }
    }
    this.renderShellJobs();
  }

  renderShellJobs() {
    const box = this.q("#session-shell-jobs");
    if (!box) return;
    const count = this.q("#shell-jobs-count");
    if (count) count.textContent = String(this.shellJobs.length);
    const ownerSelect = this.q("#shell-jobs-owner");
    if (ownerSelect) ownerSelect.disabled = !this.shellJobsAvailable;
    const statusSelect = this.q("#shell-jobs-status");
    if (statusSelect) statusSelect.disabled = !this.shellJobsAvailable;
    box.replaceChildren();
    if (!this.shellJobsAvailable) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Shell jobs недоступны в этом runtime.";
      box.append(note);
      this.renderShellJobOutput();
      return;
    }
    if (this.shellJobs.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Shell jobs нет.";
      box.append(note);
      this.renderShellJobOutput();
      return;
    }
    for (const job of this.shellJobs) {
      const id = job.id ?? job.job_id;
      if (!id) continue;
      const status = shellJobStatusLabel(job.status);
      const row = document.createElement("article");
      row.className = `shell-job-item status-${status}`;
      row.dataset.jobId = id;
      const head = document.createElement("div");
      head.className = "shell-job-head";
      const title = document.createElement("strong");
      title.textContent = id;
      const badgeNode = document.createElement("span");
      badgeNode.className = `shell-job-status status-${status}`;
      badgeNode.textContent = status;
      head.append(title, badgeNode);
      row.append(head);
      const add = (label, value, className = "") => {
        const line = document.createElement("div");
        line.className = `shell-job-line meta ${className}`.trim();
        line.textContent = `${label}: ${value ?? "—"}`;
        row.append(line);
      };
      add("command", job.command || "—", "shell-job-command");
      add("cwd", job.cwd || "—");
      add("owner", job.owner || this.shellJobsOwner());
      add("exit_code", job.exit_code ?? "—");
      add("created_at", job.created_at ? timeLabel(job.created_at) || job.created_at : "—");
      add("started_at", job.started_at ? timeLabel(job.started_at) || job.started_at : "—");
      add("finished_at", job.finished_at ? timeLabel(job.finished_at) || job.finished_at : "—");
      add("truncated", job.truncated ? "yes" : "no");
      if (job.error || job.error_code) {
        add("error", [job.error_code, job.error].filter(Boolean).join(": "), "shell-job-error");
      }
      const actions = document.createElement("div");
      actions.className = "shell-job-actions";
      const outputBtn = document.createElement("button");
      outputBtn.type = "button";
      outputBtn.className = "ghost small shell-job-output-btn";
      outputBtn.textContent = "output";
      outputBtn.addEventListener("click", () => {
        void this.loadShellJobOutput(id);
      });
      actions.append(outputBtn);
      if (status === "running") {
        const killBtn = document.createElement("button");
        killBtn.type = "button";
        killBtn.className = "ghost small shell-job-kill";
        killBtn.textContent = "kill";
        killBtn.addEventListener("click", () => {
          void this.killShellJob(id);
        });
        actions.append(killBtn);
      }
      row.append(actions);
      box.append(row);
    }
    this.renderShellJobOutput();
  }

  async loadShellJobOutput(jobId) {
    if (!this.current || !jobId) return;
    const offsetRaw = this.q("#shell-job-offset")?.value ?? "0";
    const limitRaw = this.q("#shell-job-limit")?.value ?? "";
    const offset = offsetRaw === "" ? 0 : Number(offsetRaw);
    const limit = limitRaw === "" ? null : Number(limitRaw);
    if (!Number.isInteger(offset) || offset < 0) {
      this.showShellJobsError("Shell job output: offset должен быть неотрицательным целым");
      return;
    }
    if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
      this.showShellJobsError("Shell job output: limit должен быть положительным целым");
      return;
    }
    this.showShellJobsError("");
    const sessionId = this.current;
    this.selectedShellJobId = jobId;
    this.shellJobOutput = null;
    this.renderShellJobOutput();
    try {
      const payload = await getSessionShellJobOutput(sessionId, jobId, {
        offset,
        limit,
        owner: this.shellJobsOwner(),
      });
      if (this.selectedShellJobId !== jobId || this.current !== sessionId) return;
      this.shellJobOutput = payload;
      this.renderShellJobOutput();
    } catch (problem) {
      this.showShellJobsError(shellJobErrorMessage(problem, "Output job"));
    }
  }

  renderShellJobOutput() {
    const box = this.q("#shell-job-output");
    if (!box) return;
    const payload = this.shellJobOutput;
    if (!payload) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const id = payload.id ?? payload.job_id ?? this.selectedShellJobId ?? "";
    const title = this.q("#shell-job-output-title");
    if (title) title.textContent = `output · ${id}`;
    const meta = this.q("#shell-job-output-meta");
    if (meta) {
      meta.textContent = [
        `status: ${shellJobStatusLabel(payload.status)}`,
        `offset: ${payload.offset ?? 0}`,
        `limit: ${payload.limit ?? "—"}`,
        `truncated: ${payload.truncated ? "true" : "false"}`,
        `exit_code: ${payload.exit_code ?? "—"}`,
      ].join(" · ");
    }
    const stdout = this.q("#shell-job-stdout");
    if (stdout) stdout.textContent = payload.stdout ?? "";
    const stderr = this.q("#shell-job-stderr");
    if (stderr) stderr.textContent = payload.stderr ?? "";
  }

  async killShellJob(jobId) {
    if (!this.current || !jobId) return;
    this.showShellJobsError("");
    try {
      await killSessionShellJob(this.current, jobId, { owner: this.shellJobsOwner() });
      await this.loadShellJobs(this.current);
      if (this.selectedShellJobId === jobId) await this.loadShellJobOutput(jobId);
    } catch (problem) {
      this.showShellJobsError(shellJobErrorMessage(problem, "Kill job"));
      await this.loadShellJobs(this.current);
    }
  }

  turnLifecycleElements(lifecycle) {
    const fragment = document.createDocumentFragment();
    if (!lifecycle) return fragment;
    if (lifecycle.status && lifecycle.status !== "complete") {
      const badgeNode = document.createElement("span");
      badgeNode.className = `turn-status status-${lifecycle.status}`;
      badgeNode.textContent = lifecycle.status;
      badgeNode.title = `turn status: ${lifecycle.status}`;
      fragment.append(badgeNode);
    }
    if (lifecycle.finishReason) {
      const finish = document.createElement("span");
      finish.className = "turn-finish meta";
      finish.textContent = `finish_reason: ${lifecycle.finishReason}`;
      fragment.append(finish);
    }
    if (lifecycle.errorCode) {
      const error = document.createElement("span");
      error.className = "turn-error-code meta";
      error.textContent = `error_code: ${lifecycle.errorCode}`;
      fragment.append(error);
    }
    return fragment;
  }

  renderNoteOwnerOptions() {
    const filter = this.q("#notes-owner-filter");
    const create = this.q("#note-create-owner");
    const options = ["shared", ...this.participants.map((item) => `participant:${item.participant_id}`)];
    for (const select of [filter, create]) {
      if (!select) continue;
      const previous = select.value || "shared";
      select.replaceChildren();
      for (const value of options) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        select.append(option);
      }
      select.value = options.includes(previous) ? previous : "shared";
    }
  }

  showNotesError(message) {
    const error = this.q("#notes-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async loadNotes(sessionId = this.current) {
    if (!sessionId) {
      this.notes = [];
      this.renderNotes();
      return;
    }
    const seq = ++this.notesSeq;
    this.showNotesError("");
    try {
      const owner = this.q("#notes-owner-filter")?.value || "shared";
      const activeOnly = Boolean(this.q("#notes-active-only")?.checked);
      const payload = await listSessionNotes(sessionId, { owner, activeOnly });
      if (seq !== this.notesSeq || this.current !== sessionId) return;
      this.notes = normalizeNotes(payload);
      this.notesAvailable = true;
    } catch (problem) {
      if (seq !== this.notesSeq || this.current !== sessionId) return;
      this.notes = [];
      if (problem?.status === 404 || problem?.status === 503) {
        this.notesAvailable = false;
        this.showNotesError("");
      } else {
        this.showNotesError(noteErrorMessage(problem, "Список notes"));
      }
    }
    this.renderNotes();
  }

  renderNotes() {
    const box = this.q("#session-notes");
    if (!box) return;
    const count = this.q("#notes-count");
    if (count) count.textContent = String(this.notes.length);
    const createForm = this.q("#note-create-form");
    if (createForm) createForm.hidden = !this.notesAvailable;
    const filter = this.q("#notes-owner-filter");
    if (filter) filter.disabled = !this.notesAvailable;
    const active = this.q("#notes-active-only");
    if (active) active.disabled = !this.notesAvailable;
    box.replaceChildren();
    if (!this.notesAvailable) {
      this.closeNoteEditor();
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Notes недоступны в этом runtime.";
      box.append(note);
      return;
    }
    if (this.notes.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Notes нет.";
      box.append(note);
      return;
    }
    for (const note of this.notes) {
      const id = note.id ?? note.note_id;
      if (!id) continue;
      const visibility = noteVisibilityLabel(note);
      const row = document.createElement("article");
      row.className = `note-item visibility-${visibility}`;
      row.dataset.noteId = id;
      const head = document.createElement("div");
      head.className = "note-head";
      const title = document.createElement("strong");
      title.textContent = id;
      const author = document.createElement("span");
      author.className = "note-author";
      author.textContent = note.author || "user";
      const owner = document.createElement("span");
      owner.className = "note-owner";
      owner.textContent = note.owner || "shared";
      const vis = document.createElement("span");
      vis.className = `note-visibility ${visibility}`;
      vis.textContent = visibility;
      head.append(title, author, owner, vis);
      row.append(head);
      const text = document.createElement("div");
      text.className = "note-text";
      const rawText = typeof note.text === "string" ? note.text : "";
      text.textContent = truncateText(rawText || "—", 500);
      text.title = rawText;
      row.append(text);
      const meta = document.createElement("div");
      meta.className = "note-meta meta";
      const parts = [];
      if (note.supersedes) parts.push(`supersedes: ${note.supersedes}`);
      if (note.created_at) parts.push(`created: ${timeLabel(note.created_at) || note.created_at}`);
      if (note.updated_at) parts.push(`updated: ${timeLabel(note.updated_at) || note.updated_at}`);
      meta.textContent = parts.join(" · ") || "—";
      row.append(meta);
      const actions = document.createElement("div");
      actions.className = "note-actions";
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "ghost small note-edit";
      editBtn.textContent = "edit";
      editBtn.addEventListener("click", () => this.startNoteEditor("edit", note));
      const reviseBtn = document.createElement("button");
      reviseBtn.type = "button";
      reviseBtn.className = "ghost small note-revise";
      reviseBtn.textContent = "revise";
      reviseBtn.addEventListener("click", () => this.startNoteEditor("revise", note));
      actions.append(editBtn, reviseBtn);
      row.append(actions);
      box.append(row);
    }
  }

  startNoteEditor(mode, note) {
    const editor = this.q("#note-editor");
    if (!editor) return;
    this.noteEditor = { mode, note };
    editor.hidden = false;
    const title = this.q("#note-editor-title");
    if (title) title.textContent = `${mode === "revise" ? "Revise" : "Edit"} note ${note.id}`;
    const text = this.q("#note-editor-text");
    if (text) text.value = note.text ?? "";
    const authorWrap = this.q("#note-editor-author-wrap");
    if (authorWrap) authorWrap.hidden = mode !== "revise";
    const author = this.q("#note-editor-author");
    if (author) author.value = note.author || "user";
  }

  closeNoteEditor() {
    this.noteEditor = null;
    const editor = this.q("#note-editor");
    if (editor) editor.hidden = true;
  }

  async saveNoteEditor() {
    if (!this.current || !this.noteEditor) return;
    const { mode, note } = this.noteEditor;
    const text = this.q("#note-editor-text")?.value.trim() ?? "";
    if (!text) {
      this.showNotesError("Note: text обязателен");
      return;
    }
    this.showNotesError("");
    try {
      if (mode === "revise") {
        const author = this.q("#note-editor-author")?.value || note.author || "user";
        await reviseSessionNote(this.current, note.id, {
          text,
          author,
          owner: note.owner || null,
        });
      } else {
        await updateSessionNote(this.current, note.id, {
          text,
          owner: note.owner || null,
        });
      }
      this.closeNoteEditor();
      await this.loadNotes(this.current);
      this.context?.status?.(`note ${note.id} ${mode === "revise" ? "revised" : "updated"}`);
    } catch (problem) {
      this.showNotesError(noteErrorMessage(problem, "Note"));
    }
  }

  async createNote() {
    if (!this.current) return;
    const text = this.q("#note-create-text")?.value.trim() ?? "";
    if (!text) {
      this.showNotesError("Note: text обязателен");
      return;
    }
    const author = this.q("#note-create-author")?.value || "user";
    const owner = this.q("#note-create-owner")?.value || "shared";
    const supersedes = this.q("#note-create-supersedes")?.value.trim() || null;
    this.showNotesError("");
    try {
      await createSessionNote(this.current, { text, author, owner, supersedes });
      const form = this.q("#note-create-form");
      form?.reset();
      await this.loadNotes(this.current);
      this.context?.status?.("note создана");
    } catch (problem) {
      this.showNotesError(noteErrorMessage(problem, "Создание note"));
    }
  }

  userInputStepElement(step) {
    const payload = step?.user_input ?? step?.step ?? step ?? {};
    const rawStatus = payload.status ?? "delivered";
    const statusLabel = userInputStatusLabel(rawStatus);
    const row = document.createElement("article");
    row.className = `user-input-step status-${rawStatus}`;
    row.dataset.messageId = payload.message_id ?? payload.id ?? "";
    const head = document.createElement("div");
    head.className = "user-input-head";
    const label = document.createElement("span");
    label.className = "user-input-label";
    label.textContent = "ввод пользователя";
    const badgeNode = document.createElement("span");
    badgeNode.className = `user-input-status status-${rawStatus}`;
    badgeNode.textContent = statusLabel;
    badgeNode.title = `status: ${rawStatus}`;
    head.append(label, badgeNode);
    if (payload.inbox_id || payload.message_id) {
      const meta = document.createElement("span");
      meta.className = "user-input-meta meta";
      meta.textContent = payload.inbox_id
        ? `inbox ${payload.inbox_id}`
        : `message ${payload.message_id}`;
      head.append(meta);
    }
    row.append(head);
    const body = document.createElement("div");
    body.className = "user-input-text";
    body.textContent =
      typeof payload.text === "string" && payload.text.trim()
        ? payload.text
        : payload.input != null
          ? formatToolValue(payload.input)
          : "—";
    row.append(body);
    const attachments = this.attachmentsElement(payload.attachments);
    if (attachments) row.append(attachments);
    return row;
  }

  stepsElement(steps) {
    if (!Array.isArray(steps) || steps.length === 0) return null;
    if (!steps.some((step) => isUserInputStep(step))) {
      return this.toolStepsElement(steps);
    }
    const box = document.createElement("div");
    box.className = "turn-steps";
    let toolGroup = [];
    const flushTools = () => {
      if (toolGroup.length === 0) return;
      box.append(this.toolStepsElement(toolGroup));
      toolGroup = [];
    };
    for (const step of steps) {
      if (isUserInputStep(step)) {
        flushTools();
        box.append(this.userInputStepElement(step));
      } else {
        toolGroup.push(step);
      }
    }
    flushTools();
    return box;
  }

  renderInboxQueue() {
    const box = this.q("#agent-inbox");
    if (!box) return;
    const queued = this.inboxItems.filter(
      (item) => item && item.status === "queued",
    );
    box.replaceChildren();
    box.hidden = queued.length === 0;
    if (queued.length === 0) return;
    const head = document.createElement("div");
    head.className = "inbox-head";
    head.textContent = `в очереди: ${queued.length}`;
    box.append(head);
    for (const item of queued) {
      const row = document.createElement("div");
      row.className = "inbox-item";
      row.dataset.messageId = item.message_id ?? "";
      const text = document.createElement("span");
      text.className = "inbox-text";
      text.textContent =
        typeof item.text === "string" && item.text.trim()
          ? item.text
          : item.input != null
            ? formatToolValue(item.input)
            : "(без текста)";
      const badgeNode = document.createElement("span");
      badgeNode.className = "inbox-status";
      badgeNode.textContent = "queued";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "inbox-cancel";
      cancel.textContent = "Отменить";
      cancel.title = "Отменить queued-сообщение";
      cancel.addEventListener("click", () => {
        void this.cancelQueuedMessage(item.message_id);
      });
      row.append(text, badgeNode, cancel);
      box.append(row);
    }
  }

  async loadInbox(sessionId = this.current) {
    if (!sessionId) {
      this.inboxItems = [];
      this.renderInboxQueue();
      return;
    }
    const seq = ++this.inboxSeq;
    this.inboxLoading = true;
    try {
      const payload = await listSessionInbox(sessionId, "queued");
      if (seq !== this.inboxSeq || this.current !== sessionId) return;
      this.inboxItems = dedupeInboxItems(payload?.items ?? payload?.inbox ?? []);
      this.renderInboxQueue();
    } catch (problem) {
      if (seq !== this.inboxSeq || this.current !== sessionId) return;
      if (problem?.status === 404 || problem?.code === "not_found") {
        this.inboxItems = [];
        this.renderInboxQueue();
        return;
      }
      this.context?.status?.(`inbox недоступен: ${problem.message ?? problem}`);
    } finally {
      if (seq === this.inboxSeq) this.inboxLoading = false;
    }
  }

  upsertInboxItem(item) {
    if (!item) return;
    const id = item.message_id ?? item.id;
    if (!id) return;
    this.inboxItems = dedupeInboxItems([
      ...this.inboxItems,
      { ...item, message_id: id, status: item.status ?? "queued" },
    ]);
  }

  removeInboxItem(messageId) {
    if (!messageId) return;
    this.inboxItems = this.inboxItems.filter(
      (item) => (item.message_id ?? item.id) !== messageId,
    );
  }

  async queueUserMessage(text, mention = this.mentionPayload()) {
    if (!this.current) return;
    const input = this.inputEl();
    const attachments = this.attachmentRefs();
    const messageId = newClientMessageId();
    this.showError("");
    try {
      let payload;
      try {
        payload = await queueSessionInbox(this.current, {
          messageId,
          text,
          attachments,
          ...mention,
        });
      } catch (problem) {
        if (
          mention.participantId &&
          problem?.status === 400 &&
          /unknown|participant_id/i.test(problem.message ?? "")
        ) {
          payload = await queueSessionInbox(this.current, { messageId, text, attachments });
        } else {
          throw problem;
        }
      }
      const item = payload?.item ?? payload;
      this.upsertInboxItem({
        ...(item && typeof item === "object" ? item : {}),
        message_id: item?.message_id ?? messageId,
        text: item?.text ?? text,
        attachments: item?.attachments ?? attachments,
        status: "queued",
      });
      this.renderInboxQueue();
      if (input) input.value = "";
      this.resizeInput();
      this.clearAttachments();
      this.clearMention();
      this.context?.status?.(`сообщение в очереди: ${messageId}`);
    } catch (problem) {
      this.showError(`Не удалось поставить в очередь: ${problem.message ?? problem}`);
    }
  }

  async cancelQueuedMessage(messageId) {
    if (!this.current || !messageId) return;
    this.showError("");
    try {
      await cancelSessionInbox(this.current, messageId);
      this.removeInboxItem(messageId);
      this.renderInboxQueue();
      this.context?.status?.(`queued-сообщение отменено: ${messageId}`);
    } catch (problem) {
      this.showError(`Отмена не удалась: ${problem.message ?? problem}`);
      await this.loadInbox(this.current);
    }
  }

  toolValueDetails(label, value) {
    const details = document.createElement("details");
    details.className = "tool-payload";
    const summary = document.createElement("summary");
    summary.textContent = label;
    const pre = document.createElement("pre");
    pre.className = "tool-payload-body";
    const text = formatToolValue(value) || "—";
    pre.textContent = truncateText(text, TOOL_VALUE_LIMIT);
    details.append(summary, pre);
    return details;
  }

  toolHeadElement(presentation, ok, outcome = {}) {
    const status = outcome.status ?? (ok ? "ok" : "error");
    const errorCode = outcome.errorCode ?? null;
    const fragment = document.createDocumentFragment();
    const row = document.createElement("div");
    row.className = "tool-step-head";
    const primary = document.createElement("div");
    primary.className = "tool-primary";
    primary.textContent = `tool: ${presentation.description}`;
    const source = document.createElement("span");
    source.className = `tool-source source-${presentation.source}`;
    source.textContent = presentation.source;
    const statusBadge = document.createElement("span");
    statusBadge.className = `tool-status status-${status}`;
    statusBadge.textContent = status;
    row.append(primary, source, statusBadge);
    const secondary = document.createElement("div");
    secondary.className = "tool-secondary meta";
    secondary.textContent = `name: ${presentation.name} · ${ok ? "ok" : "error"}`;
    fragment.append(row, secondary);
    if (errorCode) {
      const errorLine = document.createElement("div");
      errorLine.className = "tool-secondary meta tool-error-code";
      errorLine.textContent = `error_code: ${errorCode}`;
      fragment.append(errorLine);
    }
    return fragment;
  }

  toolStepsElement(steps) {
    const box = document.createElement("details");
    box.className = "tool-steps";
    box.open = true;
    const summary = document.createElement("summary");
    const labels = steps.map((step) => resolveToolPresentation({ step }).description);
    const okCount = steps.filter((step) => (step.tool_result ?? {}).ok !== false).length;
    summary.textContent =
      `инструменты · ${steps.length} (${okCount} ok) — ` +
      truncateText([...new Set(labels)].join(", "), 160);
    box.append(summary);
    for (const step of steps) {
      const call = step.tool_call ?? {};
      const result = step.tool_result ?? {};
      const ok = result.ok !== false;
      const presentation = resolveToolPresentation({ step });
      const status = resolveToolStatus({ step });
      const errorCode = resolveToolErrorCode({ step });
      const row = document.createElement("div");
      row.className = "tool-step";
      row.classList.toggle("failed", !ok || status === "error");
      row.classList.toggle("partial", status === "partial");
      row.classList.toggle("unknown", status === "unknown");
      row.append(this.toolHeadElement(presentation, ok, { status, errorCode }));
      row.append(this.toolValueDetails("args", call.arguments));
      const value = ok ? result.output : result.error ?? result.output;
      row.append(this.toolValueDetails(ok ? "output" : "error", value));
      const images = this.imageRefsElement(extractImageRefs(value));
      if (images) row.append(images);
      box.append(row);
    }
    return box;
  }

  /* Turns */

  async loadTurns() {
    if (!this.current) return;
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
      const profile = turnsPayload?.profile ?? linePayload?.profile ?? undefined;
      if (profile !== undefined) {
        this.sessionInfo = { ...(this.sessionInfo ?? {}), profile };
      }
      const stepEntries = await Promise.all(
        lineTurns.map(async (turn) => {
          if (Array.isArray(turn.steps)) return [turn.id, turn.steps];
          if (turn.author !== "agent") return [turn.id, []];
          try {
            const payload = await getAgentSteps(this.current, turn.id);
            return [turn.id, payload.steps ?? []];
          } catch {
            return [turn.id, []];
          }
        }),
      );
      this.stepsByTurn = new Map(stepEntries);
      this.loading = false;
      this.renderThreadContent();
      this.renderSummaries();
      this.updateContext();
      this.updateSelection();
      this.renderParams();
      this.scrollThreadToEnd();
    } catch (problem) {
      this.lastLoadError = true;
      this.loading = false;
      this.renderThreadContent();
      this.showError(this.errorText("История недоступна", problem));
    }
  }

  scrollThreadToEnd() {
    const thread = this.threadEl();
    if (thread) thread.scrollTop = thread.scrollHeight;
  }

  setSummarizing(enabled, { rerender = true } = {}) {
    if (this.busy) return;
    this.summarizing = Boolean(enabled);
    if (!this.summarizing) this.selected.clear();
    this.syncRangeButton();
    if (rerender && !this.setupOpen) this.renderThreadContent();
    this.updateSelection();
  }

  clearSelection() {
    this.selected.clear();
    for (const box of this.root?.querySelectorAll(".range-select") ?? []) {
      box.checked = false;
    }
    for (const row of this.root?.querySelectorAll(".message.selected") ?? []) {
      row.classList.remove("selected");
    }
    this.updateSelection();
  }

  updateSelection() {
    const count = this.selected.size;
    const label = this.q("#agent-selection");
    const button = this.q("#agent-summarize");
    if (label) {
      label.textContent = count === 0 ? "диапазон не выбран" : `выбрано: ${count}`;
    }
    if (button) button.disabled = count === 0 || this.busy;
  }

  updateContext() {
    const lineTurns = this.lineTurns ?? [];
    const chars = lineTurns.reduce(
      (total, turn) => total + (turn.text?.length ?? 0),
      0,
    );
    const over = chars >= this.threshold;
    const box = this.q("#agent-context");
    if (box) {
      box.classList.toggle("warn", over);
      box.textContent = over
        ? `Контекст линии: ${chars.toLocaleString("ru-RU")} из ${this.threshold.toLocaleString("ru-RU")} симв. ` +
          "Порог превышен — выбери непрерывный диапазон и сожми."
        : `Контекст линии: ${chars.toLocaleString("ru-RU")} из ${this.threshold.toLocaleString("ru-RU")} симв.`;
    }
    const pill = this.q("#context-pill");
    if (pill) {
      const active = Boolean(this.current) && !this.setupOpen;
      pill.hidden = !active;
      pill.classList.toggle("warn", over);
      pill.textContent = active ? `контекст · ${formatContextChars(chars)}` : "";
      pill.title = active
        ? over
          ? `текст линии: ${chars} символов, порог ${this.threshold} превышен`
          : `текст линии: ${chars} символов`
        : "";
    }
  }

  renderSummaries() {
    const list = this.q("#agent-summaries");
    if (!list) return;
    list.replaceChildren();
    if (this.summaries.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Выжимок пока нет.";
      list.append(note);
      return;
    }
    for (const summary of this.summaries) {
      const card = document.createElement("article");
      card.className = "summary-card";
      const title = document.createElement("strong");
      const turns = Array.isArray(summary.turns) ? summary.turns.length : 0;
      title.textContent = `память · ${Math.round((summary.ratio ?? 0) * 100)}% · ${turns} сообщ.`;
      const text = document.createElement("p");
      text.textContent = summary.text ?? "";
      card.append(title, text);
      const meta = document.createElement("span");
      meta.textContent = summary.orphaned ? "orphaned" : "выжимка диапазона";
      card.append(meta);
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
      this.showError("Выбери диапазон в линии");
      return;
    }
    const start = Math.min(...indices);
    const end = Math.max(...indices);
    if (indices.length !== end - start + 1) {
      this.showError("Диапазон должен быть непрерывным");
      return;
    }
    const ratio = Number(this.q("#agent-ratio").value) / 100;
    if (!(ratio > 0 && ratio < 1)) {
      this.showError("Сжатие должно быть от 1 до 90%");
      return;
    }
    const turns = lineIds.slice(start, end + 1);
    this.showError("");
    this.busy = true;
    this.setComposer(false, "Сжимаю диапазон…");
    try {
      await createAgentRangeSummary(this.current, turns, ratio);
      this.summarizing = false;
      this.selected.clear();
      await this.loadTurns();
    } catch (problem) {
      this.showError(`Выжимка не создана: ${problem.message ?? problem}`);
    } finally {
      this.busy = false;
      this.setComposer(true);
      this.syncRangeButton();
      this.updateSelection();
      this.flushQueuedSession();
    }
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

  /* Sending */

  async send() {
    const input = this.inputEl();
    const text = input?.value.trim() ?? "";
    if (this.setupOpen) {
      this.syncSetupFields();
      if (this.pending?.approvalId) {
        this.pending = { ...this.pending, ...this.setup, text };
        await this.approveAndCreate();
        return;
      }
      if (!text) {
        this.showError("Напиши первое сообщение или нажми «Создать разговор»");
        this.focusComposer();
        return;
      }
      await this.createSession({ ...this.setup }, text);
      return;
    }
    if (!this.current) return;
    if (!text) return;
    const mention = this.mentionPayload();
    if (this.busy) {
      await this.queueUserMessage(text, mention);
      return;
    }
    const attachments = this.attachmentRefs();

    this.busy = true;
    this.syncRangeButton();
    this.setComposer(true, "Агент отвечает… можно добавить в очередь");
    this.showError("");
    const messages = this.threadEl();
    let agentRow = null;
    let agentHead = null;
    let agentText = null;
    let typingRow = null;
    const toolRows = new Map();
    let toolSeq = 0;

    const removeTyping = () => {
      if (typingRow) {
        typingRow.remove();
        typingRow = null;
      }
    };

    const ensureTyping = () => {
      if (typingRow || agentRow !== null) return;
      typingRow = document.createElement("div");
      typingRow.className = "typing-row";
      const label = document.createElement("span");
      label.textContent = "агент думает";
      const dots = document.createElement("span");
      dots.className = "typing-dots";
      dots.append(
        document.createElement("i"),
        document.createElement("i"),
        document.createElement("i"),
      );
      typingRow.append(label, dots);
      messages.append(typingRow);
    };

    const ensureAgentRow = () => {
      removeTyping();
      if (agentRow !== null) return;
      agentRow = document.createElement("article");
      agentRow.className = "message agent";
      const head = document.createElement("div");
      head.className = "message-head";
      const authorEl = document.createElement("span");
      authorEl.className = "author";
      authorEl.textContent = "агент";
      const timeEl = document.createElement("span");
      timeEl.className = "turn-time";
      timeEl.textContent = "streaming";
      head.append(authorEl, timeEl);
      const body = document.createElement("div");
      body.className = "message-body";
      agentHead = head;
      agentText = document.createElement("div");
      agentText.className = "message-text";
      body.append(agentText);
      agentRow.append(head, body);
      messages.append(agentRow);
    };

    const ensureToolRow = (call = {}, result = {}) => {
      removeTyping();
      const id = call.id || result.call_id || `tool-${++toolSeq}`;
      let entry = toolRows.get(id);
      if (!entry) {
        const row = document.createElement("article");
        row.className = "message agent tool";
        row.dataset.toolCallId = id;
        const head = document.createElement("div");
        head.className = "message-head";
        const authorEl = document.createElement("span");
        authorEl.className = "author";
        authorEl.textContent = "инструмент";
        const timeEl = document.createElement("span");
        timeEl.className = "turn-time";
        head.append(authorEl, timeEl);
        const primary = document.createElement("div");
        primary.className = "tool-primary";
        const source = document.createElement("span");
        source.className = "tool-source source-none";
        source.textContent = "none";
        const status = document.createElement("span");
        status.className = "tool-status status-unknown";
        status.textContent = "unknown";
        const sourceRow = document.createElement("div");
        sourceRow.className = "tool-step-head";
        sourceRow.append(primary, source, status);
        const secondary = document.createElement("div");
        secondary.className = "tool-secondary meta";
        const errorLine = document.createElement("div");
        errorLine.className = "tool-secondary meta tool-error-code";
        errorLine.hidden = true;
        const argsBox = document.createElement("div");
        const outputBox = document.createElement("div");
        const images = document.createElement("div");
        images.className = "tool-images";
        images.hidden = true;
        row.append(head, sourceRow, secondary, errorLine, argsBox, outputBox, images);
        entry = {
          row,
          meta: timeEl,
          primary,
          source,
          status,
          secondary,
          errorLine,
          argsBox,
          outputBox,
          images,
        };
        toolRows.set(id, entry);
        messages.append(row);
      }
      return entry;
    };

    try {
      await streamAgentMessage(
        this.current,
        text,
        (event) => {
          if (event.type === "user") {
            if (event.turn) {
              messages.append(
                this.message({
                  ...event.turn,
                  status: event.turn.status ?? event.status,
                  finish_reason: event.turn.finish_reason ?? event.finish_reason,
                  error_code: event.turn.error_code ?? event.error_code,
                }),
              );
            }
            ensureTyping();
          } else if (event.type === "user_input") {
            const step = event.user_input ?? event.step ?? event;
            const messageId = step?.message_id ?? step?.id;
            if (messageId) {
              this.removeInboxItem(messageId);
              this.renderInboxQueue();
            }
            messages.append(this.userInputStepElement(step));
            ensureTyping();
          } else if (event.type === "delta") {
            ensureAgentRow();
            agentText.textContent += event.text;
          } else if (event.type === "tool_call") {
            const call = event.tool_call ?? {};
            const entry = ensureToolRow(call);
            const presentation = resolveToolPresentation({ call, event });
            entry.primary.textContent = `tool: ${presentation.description}`;
            entry.source.textContent = presentation.source;
            entry.source.className = `tool-source source-${presentation.source}`;
            const status = resolveToolStatus({ call, event, pending: true });
            entry.status.textContent = status;
            entry.status.className = `tool-status status-${status}`;
            entry.secondary.textContent = `name: ${presentation.name} · running`;
            entry.errorLine.hidden = true;
            entry.errorLine.textContent = "";
            entry.row.classList.remove("failed", "partial", "unknown");
            if (status === "unknown") entry.row.classList.add("unknown");
            if (status === "partial") entry.row.classList.add("partial");
            entry.meta.textContent = "running";
            entry.argsBox.replaceChildren(this.toolValueDetails("args", call.arguments));
            entry.outputBox.replaceChildren();
            entry.images.replaceChildren();
            entry.images.hidden = true;
            this.context?.status?.(`tool ${presentation.name}…`);
          } else if (event.type === "tool_result") {
            const result = event.tool_result ?? {};
            const call = event.tool_call ?? {};
            const entry = ensureToolRow(call, result);
            const ok = result.ok !== false;
            const presentation = resolveToolPresentation({ call, result, event });
            entry.primary.textContent = `tool: ${presentation.description}`;
            entry.source.textContent = presentation.source;
            entry.source.className = `tool-source source-${presentation.source}`;
            const status = resolveToolStatus({ call, result, event });
            const errorCode = resolveToolErrorCode({ call, result, event });
            entry.status.textContent = status;
            entry.status.className = `tool-status status-${status}`;
            entry.secondary.textContent = `name: ${presentation.name} · ${ok ? "ok" : "error"}`;
            entry.errorLine.textContent = errorCode ? `error_code: ${errorCode}` : "";
            entry.errorLine.hidden = !errorCode;
            entry.meta.textContent = ok ? "ok" : "error";
            const value = ok ? result.output : result.error ?? result.output;
            entry.argsBox.replaceChildren(this.toolValueDetails("args", call.arguments));
            entry.outputBox.replaceChildren(
              this.toolValueDetails(ok ? "output" : "error", value),
            );
            entry.images.replaceChildren();
            const refs = extractImageRefs(value);
            if (refs.length > 0) {
              this.appendImageRefs(entry.images, refs);
              entry.images.hidden = false;
            } else {
              entry.images.hidden = true;
            }
            entry.row.classList.toggle("failed", !ok || status === "error");
            entry.row.classList.toggle("partial", status === "partial");
            entry.row.classList.toggle("unknown", status === "unknown");
            this.context?.status?.(`${presentation.name}: ${ok ? "ok" : "error"}`);
          } else if (event.type === "done") {
            ensureAgentRow();
            if (!agentText.textContent && event.turn?.text) {
              agentText.textContent = event.turn.text;
            }
            if (agentRow !== null) {
              const lifecycle = resolveTurnLifecycle({
                turn: event.turn,
                status: event.status,
                finish_reason: event.finish_reason,
                error_code: event.error_code,
              });
              agentRow.dataset.turnStatus = lifecycle.status;
              agentRow.classList.add(`turn-status-${lifecycle.status}`);
              if (agentHead) {
                const lifecycleEls = this.turnLifecycleElements(lifecycle);
                if (lifecycleEls.childNodes.length > 0) agentHead.append(lifecycleEls);
              }
              if (!agentText.textContent && lifecycle.status !== "complete") {
                agentText.classList.add("empty");
                agentText.textContent = "—";
              }
              if (event.frame_id) {
                const details = document.createElement("details");
                details.className = "turn-meta";
                const summary = document.createElement("summary");
                summary.textContent = "детали";
                const frameLine = document.createElement("div");
                frameLine.className = "meta";
                frameLine.textContent = `frame ${event.frame_id}`;
                details.append(summary, frameLine);
                agentRow.append(details);
              }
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
          if (messages) messages.scrollTop = messages.scrollHeight;
        },
        { attachments, ...mention },
      );
      this.drafts.set(this.current, "");
      if (input) input.value = "";
      this.resizeInput();
      this.clearAttachments();
      this.clearMention();
      await this.loadTurns();
      if (this.current) void this.loadInbox(this.current);
    } catch (problem) {
      this.showError(`Отправка не удалась: ${problem.message ?? problem}`);
      await this.loadTurns();
    } finally {
      this.busy = false;
      this.setComposer(Boolean(this.current) || this.setupOpen);
      this.syncRangeButton();
      this.updateSelection();
      if (!this.flushQueuedSession()) this.focusComposer();
    }
  }

  /* New conversation from the inline setup form */

  async createSessionFromForm() {
    this.syncSetupFields();
    if (!this.setup.role) {
      this.showError("Нужна роль: выбери существующую или создай её в настройках");
      const select = this.q("#agent-role");
      if (select && !select.disabled) select.focus();
      return;
    }
    const cwd = (this.setup.cwd ?? "").trim();
    if (!cwd) {
      this.showError("Нужна рабочая директория");
      this.q("#agent-cwd")?.focus();
      return;
    }
    await this.createSession({ ...this.setup }, "");
  }

  async createSession({ role, cwd, project = "", approvalId = null }, text = "") {
    this.showError("");
    this.queuedSession = null;
    this.busy = true;
    this.setComposer(false, "Создаю разговор…");
    let created = null;
    let failure = null;
    try {
      const payload = await createAgentSession({
        role,
        cwd,
        project: project ? project : null,
        approvalId: approvalId ?? null,
      });
      created = payload?.session ?? payload;
    } catch (problem) {
      failure = problem;
    }
    if (failure) {
      const approvalId =
        failure?.approvalId ??
        failure?.payload?.approval_id ??
        failure?.payload?.error?.approval_id;
      if (approvalId) {
        this.pending = { role, cwd, project, approvalId, text };
        this.showApproval(approvalId);
      } else {
        this.showError(`Сессия не создана: ${failure?.message ?? failure}`);
      }
      this.busy = false;
      this.setComposer(true);
      this.syncRangeButton();
      return false;
    }
    await this.loadSessions();
    this.setupOpen = false;
    this.setupDraft = "";
    this.setup = { role: "", cwd: DEFAULT_CWD, project: "" };
    this.markNewChatButton(false);
    this.hideApproval();
    this.pending = null;
    this.current = null;
    this.busy = false;
    if (created?.id) {
      this.sessionInfo = this.sessions.find((item) => item.id === created.id) ?? created;
      await this.selectSession(created);
      if (text) {
        this.setInputValue(text);
        await this.send();
        return true;
      }
    }
    this.renderSessions();
    this.renderHead();
    this.setComposer(true);
    this.syncRangeButton();
    return true;
  }

  /* Approvals queue (right params panel; single-banner flow stays below) */

  approvalErrorText(problem, action = "Approval") {
    return approvalErrorMessage(problem, action);
  }

  showApprovalsError(message) {
    const error = this.q("#approvals-error");
    if (!error) return;
    error.hidden = message === "";
    error.textContent = message;
  }

  async loadApprovals({ quiet = false } = {}) {
    if (!quiet) this.showApprovalsError("");
    const seq = ++this.approvalsLoadSeq;
    this.approvalsLoading = true;
    try {
      const payload = await listAgentApprovals();
      if (seq !== this.approvalsLoadSeq) return;
      this.approvals = dedupeApprovals(Array.isArray(payload?.approvals) ? payload.approvals : []);
      if (
        this.selectedApprovalId &&
        !this.approvals.some((item) => item.id === this.selectedApprovalId)
      ) {
        this.approvalDetailSeq += 1;
        this.selectedApprovalId = null;
        this.approvalDetail = null;
        this.clearApprovalReason();
        this.renderApprovalDetail();
      } else if (this.selectedApprovalId) {
        const selected = this.approvals.find((item) => item.id === this.selectedApprovalId);
        if (selected) {
          this.approvalDetail = { ...(this.approvalDetail ?? {}), ...selected };
          this.renderApprovalDetail();
        }
      }
      this.renderApprovals();
    } catch (problem) {
      if (seq !== this.approvalsLoadSeq) return;
      this.showApprovalsError(this.approvalErrorText(problem, "Список approvals"));
    } finally {
      if (seq === this.approvalsLoadSeq) this.approvalsLoading = false;
    }
  }

  renderApprovals() {
    const list = this.q("#approvals-list");
    if (!list) return;
    const count = this.q("#approvals-count");
    const pending = this.approvals.filter((item) => item?.status === "pending").length;
    if (count) count.textContent = `${pending}/${this.approvals.length}`;
    list.replaceChildren();
    if (this.approvals.length === 0) {
      const more = this.q("#approvals-more");
      if (more) more.hidden = true;
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "Одобрений нет.";
      list.append(empty);
      return;
    }
    const ordered = [...this.approvals].sort((left, right) => {
      const lp = left?.status === "pending" ? 0 : 1;
      const rp = right?.status === "pending" ? 0 : 1;
      return lp - rp;
    });
    let visible = ordered.slice(0, this.approvalLimit);
    if (
      this.selectedApprovalId &&
      !visible.some((item) => item.id === this.selectedApprovalId)
    ) {
      const selected = ordered.find((item) => item.id === this.selectedApprovalId);
      if (selected) visible = [selected, ...visible.slice(0, Math.max(0, this.approvalLimit - 1))];
    }
    const more = this.q("#approvals-more");
    if (more) {
      const rest = Math.max(0, ordered.length - visible.length);
      more.hidden = rest === 0;
      more.textContent = rest > 0 ? `Показать ещё (${rest})` : "Показать ещё";
    }
    for (const approval of visible) {
      if (!approval?.id) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `approval-item ${approval.status ?? "unknown"}`;
      button.classList.toggle("active", approval.id === this.selectedApprovalId);
      button.dataset.approvalId = approval.id;
      const title = document.createElement("strong");
      title.textContent = approval.id;
      const status = document.createElement("span");
      status.className = "approval-status";
      status.textContent = approval.status ?? "unknown";
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent =
        approvalMetaLines(approval).join(" · ") || "metadata не загружена";
      const decision = document.createElement("span");
      decision.className = "meta";
      decision.textContent = approvalDecisionLine(approval);
      decision.hidden = decision.textContent === "";
      button.append(title, status, meta, decision);
      button.addEventListener("click", () => {
        void this.selectApproval(approval.id);
      });
      list.append(button);
    }
  }

  clearApprovalReason() {
    const reason = this.q("#approval-deny-reason");
    if (reason) reason.value = "";
  }

  async selectApproval(approvalId) {
    if (!approvalId) return;
    const switching = this.selectedApprovalId !== approvalId;
    const seq = ++this.approvalDetailSeq;
    this.selectedApprovalId = approvalId;
    if (switching) {
      this.clearApprovalReason();
      this.approvalDetail = null;
      this.renderApprovalDetail();
    }
    this.showApprovalsError("");
    this.renderApprovals();
    const cached = this.approvals.find((item) => item.id === approvalId) ?? null;
    if (cached) {
      this.approvalDetail = { ...(this.approvalDetail ?? {}), ...cached };
      this.renderApprovalDetail();
    }
    try {
      const detail = await getAgentApproval(approvalId);
      if (seq !== this.approvalDetailSeq || this.selectedApprovalId !== approvalId) return;
      this.approvalDetail = { ...(this.approvalDetail ?? {}), ...(detail ?? {}), id: approvalId };
      this.renderApprovalDetail();
    } catch (problem) {
      if (seq !== this.approvalDetailSeq || this.selectedApprovalId !== approvalId) return;
      this.showApprovalsError(this.approvalErrorText(problem, "Загрузка approval"));
    }
  }

  renderApprovalDetail() {
    const box = this.q("#approval-detail");
    if (!box) return;
    const detail = this.approvalDetail;
    if (!detail?.id) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const title = this.q("#approval-detail-title");
    if (title) {
      title.textContent = `Одобрение ${detail.status ?? "pending"}: ${detail.id}`;
    }
    const meta = this.q("#approval-detail-meta");
    const metaText = approvalMetaLines(detail).join(" · ");
    if (meta) {
      meta.textContent = metaText;
      meta.hidden = metaText === "";
    }
    const decision = this.q("#approval-detail-decision");
    const decisionText = approvalDecisionLine(detail);
    if (decision) {
      decision.textContent = decisionText;
      decision.hidden = decisionText === "";
    }
    const pending = !detail.status || detail.status === "pending";
    const approve = this.q("#approval-approve");
    const deny = this.q("#approval-deny");
    const reason = this.q("#approval-deny-reason");
    if (approve) approve.disabled = !pending;
    if (deny) deny.disabled = !pending;
    if (reason) reason.disabled = !pending;
  }

  applyApprovalUpdate(approvalId, approval) {
    if (!approvalId) return;
    const index = this.approvals.findIndex((item) => item.id === approvalId);
    const merged = {
      ...(index >= 0 ? this.approvals[index] : {}),
      ...(approval ?? {}),
      id: approvalId,
    };
    const next = [...this.approvals];
    if (index >= 0) next[index] = merged;
    else next.unshift(merged);
    this.approvals = dedupeApprovals(next);
    if (this.selectedApprovalId === approvalId) {
      this.approvalDetailSeq += 1;
      this.approvalDetail = { ...(this.approvalDetail ?? {}), ...merged };
      this.renderApprovalDetail();
    }
    this.renderApprovals();
  }

  async approveQueueApproval() {
    const approvalId = this.selectedApprovalId ?? this.approvalDetail?.id;
    if (!approvalId) return;
    const button = this.q("#approval-approve");
    if (button) button.disabled = true;
    this.showApprovalsError("");
    try {
      const pending =
        this.pending?.approvalId === approvalId && this.pending?.role && this.pending?.cwd
          ? this.pending
          : null;
      const approval = await approveAgentApproval(approvalId);
      if (approval && typeof approval === "object") {
        this.applyApprovalUpdate(approvalId, approval);
        if (this.approvalInfo?.approvalId === approvalId) {
          this.showApproval(approvalId, approval);
        }
      }
      if (pending) {
        this.pending = null;
        await this.createSession(
          { role: pending.role, cwd: pending.cwd, project: pending.project ?? "", approvalId },
          pending.text ?? "",
        );
        this.hideApproval();
      } else if (this.current && !this.busy) {
        await this.loadTurns();
      }
      await this.loadApprovals({ quiet: true });
    } catch (problem) {
      this.showApprovalsError(this.approvalErrorText(problem, "Одобрение"));
    } finally {
      if (button) button.disabled = false;
    }
  }

  async denyQueueApproval() {
    const approvalId = this.selectedApprovalId ?? this.approvalDetail?.id;
    if (!approvalId) return;
    const button = this.q("#approval-deny");
    if (button) button.disabled = true;
    this.showApprovalsError("");
    try {
      const reason = this.q("#approval-deny-reason")?.value.trim() ?? "";
      const approval = await denyAgentApproval(approvalId, reason);
      if (approval && typeof approval === "object") {
        this.applyApprovalUpdate(approvalId, approval);
        if (this.approvalInfo?.approvalId === approvalId) {
          this.showApproval(approvalId, approval);
        }
      }
      if (this.pending?.approvalId === approvalId) {
        this.pending = null;
        this.hideApproval();
      }
      this.clearApprovalReason();
      await this.loadApprovals({ quiet: true });
    } catch (problem) {
      this.showApprovalsError(this.approvalErrorText(problem, "Отклонение"));
    } finally {
      if (button) button.disabled = false;
    }
  }

  /* Approvals (single-banner fallback for chat) */

  showApproval(approvalId, info = {}) {
    const box = this.q("#agent-approval");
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
    const box = this.q("#agent-approval");
    const info = this.approvalInfo;
    if (!box || !info) return;
    box.hidden = false;
    const decided = Boolean(info.decided_by || (info.status && info.status !== "pending"));
    const text = this.q("#agent-approval-text");
    if (text) {
      text.textContent = decided
        ? `Одобрение ${info.status ?? "decided"}: ${info.approvalId}`
        : `Требуется одобрение: ${info.approvalId}`;
    }
    const meta = this.q("#agent-approval-meta");
    const metaText = approvalMetaLines(info).join(" · ");
    if (meta) {
      meta.textContent = metaText;
      meta.hidden = metaText === "";
    }
    const decision = this.q("#agent-approval-decision");
    const decisionText = approvalDecisionLine(info);
    if (decision) {
      decision.textContent = decisionText;
      decision.hidden = decisionText === "";
    }
    const button = this.q("#agent-approve");
    if (button) {
      button.textContent =
        this.pending?.role && this.pending?.cwd ? "Одобрить и создать" : "Одобрить";
      button.hidden = decided;
    }
  }

  hideApproval() {
    const box = this.q("#agent-approval");
    if (box) box.hidden = true;
    this.approvalInfo = null;
  }

  async approveAndCreate() {
    const pending = this.pending;
    const approvalId = pending?.approvalId ?? this.approvalInfo?.approvalId;
    if (!approvalId) return;
    const button = this.q("#agent-approve");
    if (button) button.disabled = true;
    this.showError("");
    try {
      const approval = await approveAgentApproval(approvalId);
      if (approval && typeof approval === "object") {
        this.showApproval(approvalId, approval);
      }
      if (pending?.role && pending?.cwd) {
        const options = {
          role: pending.role,
          cwd: pending.cwd,
          project: pending.project ?? "",
        };
        const text = pending.text ?? "";
        this.pending = null;
        await this.createSession({ ...options, approvalId }, text);
      } else if (this.current && !this.busy) {
        await this.loadTurns();
      }
      this.hideApproval();
    } catch (problem) {
      this.showError(`Одобрение не удалось: ${this.approvalErrorText(problem, "Одобрение")}`);
    } finally {
      if (button) button.disabled = false;
    }
  }

  /* Agents */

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
    const box = this.q("#agent-agents");
    if (!box) return;
    box.replaceChildren();
    const count = this.q("#agent-agents-count");
    if (count) count.textContent = String(this.agents.size);
    if (this.agents.size === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "Агентов нет.";
      box.append(note);
      return;
    }
    for (const agent of this.agents.values()) {
      const card = document.createElement("article");
      card.className = "summary-card";
      const title = document.createElement("strong");
      title.textContent = `${agent.kind ?? agent.mode ?? "agent"} · ${agent.agent_id}`;
      const meta = document.createElement("span");
      meta.textContent = [
        agent.status ?? "unknown",
        agent.role ? `role=${agent.role}` : "",
        agent.project ? `project=${agent.project}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const result = document.createElement("p");
      const text = agent.result?.text ?? agent.result?.error ?? agent.report?.text ?? "";
      result.textContent = text || "—";
      card.append(title, meta, result);
      box.append(card);
    }
  }

  /* Runtime events */

  handleRuntimeEvent(event) {
    const type = event?.type;
    const data = event?.data ?? {};
    if (type === "session.user_input.queued") {
      if (data.session_id && data.session_id !== this.current) return;
      if (!this.current) return;
      this.upsertInboxItem({
        ...data,
        message_id: data.message_id ?? data.id,
        status: data.status ?? "queued",
      });
      this.renderInboxQueue();
      return;
    }
    if (type === "session.user_input.cancelled") {
      if (data.session_id && data.session_id !== this.current) return;
      const messageId = data.message_id ?? data.id;
      if (messageId) this.removeInboxItem(messageId);
      this.renderInboxQueue();
      return;
    }
    if (type === "session.user_input.delivered") {
      if (data.session_id && data.session_id !== this.current) return;
      const ids = Array.isArray(data.message_ids) ? data.message_ids : [];
      for (const id of ids) this.removeInboxItem(id);
      const items = Array.isArray(data.items) ? data.items : [];
      for (const item of items) {
        if (item?.message_id) this.removeInboxItem(item.message_id);
      }
      this.renderInboxQueue();
      if (this.current) this.scheduleTurnsReload();
      return;
    }
    if (type === "session.user_input") {
      if (data.session_id && data.session_id !== this.current) return;
      if (this.current) this.scheduleTurnsReload();
      return;
    }
    if (
      type === "session.note.created" ||
      type === "session.note.updated" ||
      type === "session.note.revised"
    ) {
      const sessionId = data.session_id ?? data.note?.session_id;
      if (sessionId && sessionId !== this.current) return;
      if (!this.current) return;
      this.scheduleNotesReload();
      return;
    }
    if (
      type === "session.compaction.created" ||
      type === "compaction.created" ||
      type === "session.compaction_created"
    ) {
      const sessionId =
        data.session_id ??
        data.compaction?.session_id ??
        data.checkpoint?.session_id;
      if (sessionId && sessionId !== this.current) return;
      if (!this.current) return;
      const item = data.compaction ?? data.checkpoint ?? data;
      if (item && typeof item === "object" && (item.id || item.checkpoint_id)) {
        this.compactions = normalizeCompactions([...this.compactions, item]);
        this.compactionsAvailable = true;
        this.renderCompactions();
      }
      this.scheduleCompactionsReload();
      return;
    }
    if (
      type === "session.participant.invocation.queued" ||
      type === "session.participant.invocation.started" ||
      type === "session.participant.invocation.completed" ||
      type === "session.participant.invocation.failed"
    ) {
      if (data.session_id && data.session_id !== this.current) return;
      const invocationId = data.invocation_id ?? data.id;
      if (!invocationId) return;
      this.upsertInvocation({ ...data, invocation_id: invocationId });
      this.renderInvocations();
      this.context?.status?.(
        `invocation ${invocationId}: ${invocationStatusLabel(data.status)}`,
      );
      if (
        type === "session.participant.invocation.completed" ||
        type === "session.participant.invocation.failed"
      ) {
        if (this.current) this.scheduleTurnsReload();
      }
      return;
    }
    if (type === "session.participant_added" || type === "session.participant_updated") {
      if (data.session_id && data.session_id !== this.current) return;
      if (this.current) void this.loadParticipants(this.current);
      return;
    }
    if (type === "approval.created") {
      const approvalId = data.approval_id ?? data.id;
      if (!approvalId) return;
      this.showApproval(approvalId, { ...data, sessionId: data.session_id });
      if (!data.session_id && data.role && data.cwd) {
        this.pending = { role: data.role, cwd: data.cwd, approvalId };
      } else {
        this.pending = null;
      }
      this.context?.status?.(`одобрение: ${approvalId}`);
      this.applyApprovalUpdate(approvalId, { ...data, status: data.status ?? "pending" });
      this.scheduleApprovalsReload();
      return;
    }
    if (type === "approval.decided") {
      const approvalId = data.id ?? data.approval_id;
      if (approvalId) {
        this.showApproval(approvalId, { ...data, detailsLoaded: true });
        this.applyApprovalUpdate(approvalId, data);
      } else {
        this.hideApproval();
      }
      this.scheduleApprovalsReload();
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

  setSession(entity) {
    void this.selectSession(entity);
  }
}

/* ── Settings: модель и роли ─────────────────────────────────────────── */

export class SettingsPanel extends Panel {
  constructor() {
    super({ id: "settings", title: "Настройки" });
    this.roles = [];
    this.editingRoleId = null;
    this.modelSettings = null;
    this.capabilities = null;
    this.dynSummarySupported = true;
    this.toolMaxResultTokensSupported = false;
  }

  async mount(root, context) {
    await super.mount(root, context);
    root.innerHTML = `
      <div class="settings-head">
        <h2>Настройки</h2>
        <p class="muted">Модель, роли и то, что умеет runtime. Настройки общие для всех разговоров.</p>
      </div>
      <section id="settings-capabilities" class="panel-card">
        <div class="panel-head">
          <h3>Возможности runtime</h3>
          <span id="capabilities-count" class="pill">—</span>
        </div>
        <div id="capabilities-list" class="chip-row"></div>
      </section>
      <section id="model-settings" class="panel-card">
        <div class="panel-head">
          <h3>Модель</h3>
          <button type="button" id="model-refresh" class="ghost small">Обновить</button>
        </div>
        <div id="model-settings-status" class="meta"></div>
        <div id="model-settings-error" class="error" hidden></div>
        <form id="model-settings-form">
          <div class="field-grid">
            <label class="field">URL <input id="model-url" type="url" autocomplete="off"></label>
            <label class="field">Model <input id="model-name" autocomplete="off"></label>
            <label class="field">API key <input id="model-api-key" type="password" autocomplete="off"></label>
            <label class="checkbox"><input id="model-api-key-clear" type="checkbox"> Очистить API key</label>
            <label class="field">Timeout <input id="model-timeout" type="number" step="any" min="0"></label>
            <label class="field">Context window <input id="model-context-window" type="number" min="1"></label>
            <label class="field">Max output <input id="model-max-output" type="number" min="1"></label>
            <label class="field">Tokenizer <input id="model-tokenizer" autocomplete="off"></label>
          </div>
          <label class="field">Tools (через запятую; true/false — все/без)
            <textarea id="model-tools" rows="2"></textarea>
          </label>
          <div class="field-grid">
            <label class="field">Tool max result tokens
              <input id="model-tool-max-result-tokens" type="number" min="1" step="1"
                value="4000" placeholder="4000; пусто/off — выключено">
            </label>
          </div>
          <div id="model-tool-max-result-state" class="meta"></div>
          <fieldset class="model-description-settings">
            <legend>Описания инструментов</legend>
            <p class="hint left model-cost-warning">
              Description model вызывает API выбранной модели для описаний tool-шагов
              и расходует токены API. Пустое поле — генератор описаний выключен.
            </p>
            <div class="field-grid">
              <label class="field">Description model
                <input id="model-description-model" autocomplete="off"
                  placeholder="provider/model; пусто — выключено">
              </label>
              <label class="field">Description max chars
                <input id="model-description-max-chars" type="number" min="1" step="1">
              </label>
              <label class="field">Description timeout
                <input id="model-description-timeout" type="number" step="any" min="0">
              </label>
            </div>
            <div id="model-description-state" class="meta"></div>
          </fieldset>
          <fieldset class="model-description-settings model-dyn-summary-settings">
            <legend>Динамические выжимки</legend>
            <p class="hint left model-cost-warning">
              Dyn summary model вызывает API выбранной модели для динамических выжимок
              и расходует токены API. Пустое поле — генератор выжимок выключен.
            </p>
            <div class="field-grid">
              <label class="field">Dyn summary model
                <input id="model-dyn-summary-model" autocomplete="off"
                  placeholder="provider/model; пусто — выключено">
              </label>
              <label class="field">Dyn summary max chars
                <input id="model-dyn-summary-max-chars" type="number" min="1" step="1">
              </label>
              <label class="field">Dyn summary timeout
                <input id="model-dyn-summary-timeout" type="number" step="any" min="0">
              </label>
            </div>
            <div id="model-dyn-summary-state" class="meta"></div>
          </fieldset>
          <div id="model-restart" class="notice" hidden>Настройки сохранены, требуется перезапуск runtime.</div>
          <div class="setup-actions">
            <button type="submit" id="model-save" class="primary">Сохранить модель</button>
          </div>
        </form>
      </section>
      <section id="role-editor" class="panel-card">
        <div class="panel-head">
          <h3>Роли</h3>
          <button type="button" id="role-new" class="ghost small">Новая роль</button>
        </div>
        <label class="field">Роль
          <select id="role-editor-select"></select>
        </label>
        <form id="role-form">
          <div class="field-grid">
            <label class="field">ID <input id="role-id" required autocomplete="off"></label>
            <label class="field">Model <input id="role-model" required autocomplete="off"></label>
            <label class="field">Version <input id="role-version" value="1"></label>
            <label class="field">Max depth <input id="role-max-depth" type="number" min="0" value="0"></label>
            <label class="field">Budget turns <input id="role-budget-turns" type="number" min="1"></label>
            <label class="field">Budget tokens <input id="role-budget-tokens" type="number" min="1"></label>
            <label class="field">CWD <input id="role-cwd" autocomplete="off"></label>
            <label class="field">Extends <input id="role-extends" autocomplete="off"></label>
            <label class="checkbox"><input id="role-interrupt" type="checkbox" checked> Interrupt</label>
          </div>
          <label class="field">Tools (через запятую) <textarea id="role-tools" rows="2"></textarea></label>
          <label class="field">Persona <textarea id="role-persona" rows="3"></textarea></label>
          <div id="role-editor-error" class="error" hidden></div>
          <div class="setup-actions">
            <button type="submit" id="role-save" class="primary">Создать роль</button>
          </div>
        </form>
      </section>
    `;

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
    this.root.querySelector("#model-description-model").addEventListener("input", () => {
      this.renderDescriptionState();
    });
    this.root.querySelector("#model-dyn-summary-model").addEventListener("input", () => {
      this.renderDynSummaryState();
    });
    this.root.querySelector("#model-tool-max-result-tokens").addEventListener("input", () => {
      this.renderToolMaxResultState();
    });
    await this.loadRoles();
    await this.loadModelSettings();
  }

  setCapabilities(payload) {
    this.capabilities = payload ?? null;
    const caps = Array.isArray(payload?.capabilities) ? payload.capabilities : [];
    const models = Array.isArray(payload?.models) ? payload.models : [];
    const tools = Array.isArray(payload?.tools) ? payload.tools : [];
    const count = this.root?.querySelector("#capabilities-count");
    if (count) {
      count.textContent = `${caps.length} возм. · ${models.length} моделей · ${tools.length} инструментов`;
    }
    const list = this.root?.querySelector("#capabilities-list");
    if (!list) return;
    list.replaceChildren();
    const items = [
      ...caps.map((item) => ({ label: capabilityLabel(item), kind: "возможность" })),
      ...models.map((item) => ({ label: capabilityLabel(item), kind: "модель" })),
      ...tools.map((item) => ({ label: capabilityLabel(item), kind: "инструмент" })),
    ].filter((item) => item.label);
    if (items.length === 0) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "runtime не сообщил возможности.";
      list.append(note);
      return;
    }
    for (const item of items.slice(0, 48)) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = item.label;
      chip.title = item.kind;
      list.append(chip);
    }
  }

  /* Roles */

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
      this.showRoleError(this.roleErrorText(problem));
    }
  }

  renderRoleSelectors() {
    const editor = this.root.querySelector("#role-editor-select");
    const currentEditor = this.editingRoleId ?? editor.value;
    editor.replaceChildren();
    if (this.roles.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "нет ролей";
      editor.append(option);
      return;
    }
    for (const role of this.roles) {
      const option = document.createElement("option");
      option.value = role.id;
      option.textContent = `${role.id} · rev=${role.rev}`;
      editor.append(option);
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
      this.context?.onRolesChanged?.();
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

  /* Model settings */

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
    this.dynSummarySupported = Boolean(
      settings &&
        ("dyn_summary_model" in settings ||
          "dyn_summary_max_chars" in settings ||
          "dyn_summary_timeout" in settings ||
          "dyn_summary_configured" in settings),
    );
    this.toolMaxResultTokensSupported = Boolean(
      settings && "tool_max_result_tokens" in settings,
    );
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
    set("model-description-model", settings?.description_model ?? "");
    set("model-description-max-chars", settings?.description_max_chars ?? 120);
    set("model-description-timeout", settings?.description_timeout ?? 5);
    set("model-dyn-summary-model", settings?.dyn_summary_model ?? "");
    set("model-dyn-summary-max-chars", settings?.dyn_summary_max_chars ?? 800);
    set("model-dyn-summary-timeout", settings?.dyn_summary_timeout ?? 30);
    set(
      "model-tool-max-result-tokens",
      this.toolMaxResultTokensSupported
        ? settings?.tool_max_result_tokens === null
          ? ""
          : (settings?.tool_max_result_tokens ?? 4000)
        : 4000,
    );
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
    this.renderDescriptionState();
    this.renderDynSummaryState();
    this.renderToolMaxResultState();
    const status = this.root.querySelector("#model-settings-status");
    if (status) {
      status.textContent = [
        `configured: ${Boolean(settings?.configured)}`,
        `model: ${settings?.model ?? "—"}`,
        `provider: ${settings?.provider ?? "—"}`,
        `url_configured: ${Boolean(settings?.url_configured)}`,
        `api_key_set: ${Boolean(settings?.api_key_set)}`,
        `description_configured: ${Boolean(settings?.description_configured)}`,
        `description_model: ${settings?.description_model ?? "—"}`,
        `dyn_summary_configured: ${Boolean(settings?.dyn_summary_configured ?? settings?.dyn_summary_model)}`,
        `dyn_summary_model: ${settings?.dyn_summary_model ?? "—"}`,
        `tool_max_result_tokens: ${settings?.tool_max_result_tokens === null ? "off" : settings?.tool_max_result_tokens ?? "—"}`,
        `saved: ${Boolean(settings?.saved)}`,
        `applied: ${Boolean(settings?.applied)}`,
        `restart_required: ${Boolean(settings?.restart_required)}`,
      ].join(" · ");
    }
    const restart = this.root.querySelector("#model-restart");
    if (restart) restart.hidden = !settings?.restart_required;
  }

  renderDescriptionState() {
    const input = this.root?.querySelector("#model-description-model");
    const state = this.root?.querySelector("#model-description-state");
    if (!state) return;
    const value = input?.value.trim() ?? "";
    state.textContent = value
      ? `description_configured: true · ${value} (расходует токены API)`
      : "description_configured: false · пусто — описания выключены";
    state.dataset.configured = String(Boolean(value));
  }

  renderDynSummaryState() {
    const input = this.root?.querySelector("#model-dyn-summary-model");
    const state = this.root?.querySelector("#model-dyn-summary-state");
    if (!state) return;
    const value = input?.value.trim() ?? "";
    state.textContent = value
      ? `dyn_summary_configured: true · ${value} (расходует токены API)`
      : "dyn_summary_configured: false · пусто — выжимки выключены";
    state.dataset.configured = String(Boolean(value));
  }

  renderToolMaxResultState() {
    const input = this.root?.querySelector("#model-tool-max-result-tokens");
    const state = this.root?.querySelector("#model-tool-max-result-state");
    if (!state) return;
    const raw = input?.value.trim() ?? "";
    let value;
    try {
      value = parseToolMaxResultTokens(raw);
    } catch {
      state.textContent = "tool_max_result_tokens: invalid (целое >= 1 или off/пусто)";
      state.dataset.value = "invalid";
      return;
    }
    if (value === null) {
      state.textContent = "tool_max_result_tokens: off (null)";
      state.dataset.value = "off";
    } else {
      state.textContent = `tool_max_result_tokens: ${value}`;
      state.dataset.value = String(value);
    }
    if (!this.toolMaxResultTokensSupported) {
      state.textContent += " · default (runtime fallback)";
    }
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
      description_model: text("model-description-model") || null,
      description_max_chars: integer("model-description-max-chars") ?? 120,
      description_timeout: positive("model-description-timeout") ?? 5,
    };
    if (this.dynSummarySupported) {
      body.dyn_summary_model = text("model-dyn-summary-model") || null;
      body.dyn_summary_max_chars = integer("model-dyn-summary-max-chars") ?? 800;
      body.dyn_summary_timeout = positive("model-dyn-summary-timeout") ?? 30;
    }
    if (this.toolMaxResultTokensSupported) {
      body.tool_max_result_tokens = parseToolMaxResultTokens(
        text("model-tool-max-result-tokens"),
      );
    }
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
}
