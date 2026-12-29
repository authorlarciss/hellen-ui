const RUNTIME_HEADER = "X-Hellen-Api";
const API_VERSION = "1";

export class ApiError extends Error {
  constructor(status, payload) {
    const message =
      payload?.error?.message || payload?.message || `HTTP ${status}`;
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
    this.code = payload?.code || payload?.error?.code || null;
    this.approvalId =
      payload?.approval_id || payload?.error?.approval_id || null;
  }
}

export function debounce(fn, delay = 250) {
  let timer = null;
  return (...args) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, delay);
  };
}

async function request(
  path,
  { method = "GET", body = null, apiHeader = RUNTIME_HEADER } = {},
) {
  const headers = { [apiHeader]: API_VERSION };
  let payload = null;
  if (body !== null) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(path, {
    method,
    headers,
    body: payload,
    credentials: "same-origin",
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: { code: "bad_json", message: text.slice(0, 300) } };
    }
  }
  if (!response.ok) {
    throw new ApiError(response.status, data);
  }
  return data;
}

function archiveParams({ kind = "", text = "", limit = 50, offset = 0 } = {}) {
  const params = new URLSearchParams();
  if (kind) params.set("kind", kind);
  if (text) params.set("text", text);
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return params;
}

export async function listEntities(options = {}) {
  return request(`/api/v1/entities?${archiveParams(options).toString()}`);
}

export async function listWorkspace(sessionId, path = "") {
  const params = new URLSearchParams();
  if (path) params.set("path", path);
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/workspace${suffix ? `?${suffix}` : ""}`,
  );
}

export async function readWorkspaceFile(sessionId, path) {
  const params = new URLSearchParams();
  params.set("path", String(path ?? ""));
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/workspace/file?${params.toString()}`,
  );
}

export async function deleteWorkspaceFile(sessionId, path) {
  const params = new URLSearchParams();
  params.set("path", String(path ?? ""));
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/workspace/file?${params.toString()}`,
    { method: "DELETE" },
  );
}

export async function moveWorkspaceFile(sessionId, source, destination) {
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/workspace/move`,
    {
      method: "POST",
      body: { source_path: source, destination_path: destination },
    },
  );
}

export async function writeWorkspaceFile(
  sessionId,
  path,
  content,
  expectedSha256 = null,
) {
  const params = new URLSearchParams();
  params.set("path", String(path ?? ""));
  const body = { content: String(content ?? "") };
  if (typeof expectedSha256 === "string" && expectedSha256) {
    body.expected_sha256 = expectedSha256;
  }
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/workspace/file?${params.toString()}`,
    { method: "PUT", body },
  );
}

export async function getEntity(id) {
  return request(`/api/v1/entities/${encodeURIComponent(id)}`);
}

export async function listArchiveEntities(
  archiveId,
  { kind = "", q = "", includeDeleted = false, limit = 50, offset = 0 } = {},
) {
  const params = new URLSearchParams();
  if (kind) params.set("kind", kind);
  if (q) params.set("q", q);
  params.set("include_deleted", includeDeleted ? "true" : "false");
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return request(
    `/api/v1/archives/${encodeURIComponent(archiveId)}/entities?${params.toString()}`,
  );
}

export async function listArchives({
  owner = "",
  status = "",
  favorite = "",
  title = "",
  sort_by = "updated_at",
  order = "desc",
  limit = 20,
  offset = 0,
  includeDeleted = false,
} = {}) {
  const params = new URLSearchParams();
  if (owner) params.set("owner", owner);
  if (status) params.set("status", status);
  if (favorite !== "" && favorite !== null && favorite !== undefined) {
    params.set("favorite", String(favorite));
  }
  if (title) params.set("title", title);
  if (sort_by) params.set("sort_by", sort_by);
  if (order) params.set("order", order);
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  if (includeDeleted) params.set("include_deleted", "true");
  return request(`/api/v1/archives?${params.toString()}`);
}

export async function getArchive(archiveId) {
  return request(`/api/v1/archives/${encodeURIComponent(archiveId)}`);
}

export async function createArchive(archive) {
  return request("/api/v1/archives", { method: "POST", body: archive });
}

export async function updateArchive(archiveId, archive) {
  return request(`/api/v1/archives/${encodeURIComponent(archiveId)}`, {
    method: "PATCH",
    body: archive,
  });
}

export async function deleteArchive(archiveId, expectedRev) {
  return request(`/api/v1/archives/${encodeURIComponent(archiveId)}`, {
    method: "DELETE",
    body: { expected_rev: expectedRev },
  });
}

export async function restoreArchive(archiveId, expectedRev) {
  return request(`/api/v1/archives/${encodeURIComponent(archiveId)}/restore`, {
    method: "POST",
    body: { expected_rev: expectedRev },
  });
}

export async function deleteArchiveEntity(archiveId, entityId, expectedRev = null) {
  const body = {};
  if (Number.isInteger(expectedRev) && expectedRev >= 0) body.expected_rev = expectedRev;
  return request(
    `/api/v1/archives/${encodeURIComponent(archiveId)}/entities/${encodeURIComponent(entityId)}`,
    { method: "DELETE", body },
  );
}

export async function exportArchive(archiveId) {
  return request(`/api/v1/archives/${encodeURIComponent(archiveId)}/export`);
}

export async function importArchive(bundle, targetArchiveId) {
  return request("/api/v1/archives/import", {
    method: "POST",
    body: { bundle, target_archive_id: targetArchiveId },
  });
}

export async function queryArchives({
  archives = [],
  kind = null,
  q = null,
  includeDeleted = false,
  limit = 50,
  offset = 0,
} = {}) {
  const body = {
    archives: Array.isArray(archives) ? archives : [],
    include_deleted: Boolean(includeDeleted),
    limit,
    offset,
  };
  if (kind) body.kind = kind;
  if (q) body.q = q;
  return request("/api/v1/query", { method: "POST", body });
}

export async function getEntityGraph(archiveId, entityId) {
  return request(
    `/api/v1/archives/${encodeURIComponent(archiveId)}/entities/${encodeURIComponent(entityId)}/graph`,
  );
}

export async function similarArchiveEntities(
  archiveId,
  entityId,
  { k = 10, excludeSource = true, model = null } = {},
) {
  const body = {
    entity_id: entityId,
    k,
    exclude_source: Boolean(excludeSource),
  };
  if (model) body.model = model;
  return request(`/api/v1/archives/${encodeURIComponent(archiveId)}/similar`, {
    method: "POST",
    body,
  });
}

export async function restoreArchiveEntity(archiveId, entityId, expectedRev = null) {
  const body = {};
  if (Number.isInteger(expectedRev) && expectedRev >= 0) body.expected_rev = expectedRev;
  return request(
    `/api/v1/archives/${encodeURIComponent(archiveId)}/entities/${encodeURIComponent(entityId)}/restore`,
    { method: "POST", body },
  );
}

export async function refreshArchiveStats(archiveId, expectedRev = null) {
  const body = {};
  if (Number.isInteger(expectedRev) && expectedRev >= 0) body.expected_rev = expectedRev;
  return request(`/api/v1/archives/${encodeURIComponent(archiveId)}/stats/refresh`, {
    method: "POST",
    body,
  });
}

export async function updateArchiveStats(archiveId, stats) {
  return request(`/api/v1/archives/${encodeURIComponent(archiveId)}/stats`, {
    method: "PATCH",
    body: stats,
  });
}

export async function getCapabilities() {
  return request("/api/v1/capabilities");
}

export async function getModelSettings() {
  return request("/api/v1/model-settings");
}

export async function updateModelSettings(settings) {
  return request("/api/v1/model-settings", { method: "PUT", body: settings });
}

export async function listAgentSessions({ project = null, role = null } = {}) {
  const params = new URLSearchParams();
  if (project) params.set("project", project);
  if (role) params.set("role", role);
  const suffix = params.toString();
  return request(`/api/v1/sessions${suffix ? `?${suffix}` : ""}`);
}

export async function listAgents({ project = null } = {}) {
  const params = new URLSearchParams();
  if (project) params.set("project", project);
  const suffix = params.toString();
  return request(`/api/v1/agents${suffix ? `?${suffix}` : ""}`);
}

export async function createAgentSession({
  role,
  cwd,
  project = null,
  approvalId = null,
  parentSessionId = null,
}) {
  const body = { role, cwd };
  if (project !== null) body.project = project;
  if (approvalId !== null) body.approval_id = approvalId;
  if (parentSessionId !== null) body.parent_session_id = parentSessionId;
  return request("/api/v1/sessions", { method: "POST", body });
}

export async function getAgentSession(sessionId) {
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}`);
}

export async function listSessionParticipants(sessionId, includeImplicit = true) {
  const params = new URLSearchParams();
  if (!includeImplicit) params.set("include_implicit", "0");
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/participants${suffix ? `?${suffix}` : ""}`,
  );
}

export async function listSessionInvocations(sessionId, status = null) {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/invocations${suffix ? `?${suffix}` : ""}`,
  );
}

export async function listSessionNotes(
  sessionId,
  { owner = null, activeOnly = true } = {},
) {
  const params = new URLSearchParams();
  if (owner) params.set("owner", owner);
  params.set("active_only", activeOnly ? "1" : "0");
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/notes?${params.toString()}`,
  );
}

export async function createSessionNote(
  sessionId,
  { text, author = "user", owner = null, supersedes = null } = {},
) {
  const body = { text, author };
  if (owner) body.owner = owner;
  if (supersedes) body.supersedes = supersedes;
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/notes`, {
    method: "POST",
    body,
  });
}

export async function updateSessionNote(
  sessionId,
  noteId,
  { text, owner = null } = {},
) {
  const params = new URLSearchParams();
  if (owner) params.set("owner", owner);
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/notes/${encodeURIComponent(noteId)}${suffix ? `?${suffix}` : ""}`,
    { method: "PATCH", body: { text } },
  );
}

export async function reviseSessionNote(
  sessionId,
  noteId,
  { text, author = null, owner = null } = {},
) {
  const params = new URLSearchParams();
  if (owner) params.set("owner", owner);
  const suffix = params.toString();
  const body = { text };
  if (author) body.author = author;
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/notes/${encodeURIComponent(noteId)}/revise${suffix ? `?${suffix}` : ""}`,
    { method: "POST", body },
  );
}

export async function listSessionCompactions(sessionId, owner = null) {
  const params = new URLSearchParams();
  if (owner) params.set("owner", owner);
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/compactions${suffix ? `?${suffix}` : ""}`,
  );
}

export async function createSessionCompaction(sessionId, compaction) {
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/compactions`, {
    method: "POST",
    body: compaction,
  });
}

export async function listSessionShellJobs(sessionId, { status = null, owner = null } = {}) {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (owner) params.set("owner", owner);
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/shell-jobs${suffix ? `?${suffix}` : ""}`,
  );
}

export async function getSessionShellJobOutput(
  sessionId,
  jobId,
  { offset = 0, limit = null, owner = null } = {},
) {
  const params = new URLSearchParams();
  params.set("offset", String(offset));
  if (limit !== null && limit !== "") params.set("limit", String(limit));
  if (owner) params.set("owner", owner);
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/shell-jobs/${encodeURIComponent(jobId)}/output?${params.toString()}`,
  );
}

export async function killSessionShellJob(sessionId, jobId, { owner = null } = {}) {
  const params = new URLSearchParams();
  if (owner) params.set("owner", owner);
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/shell-jobs/${encodeURIComponent(jobId)}/kill${suffix ? `?${suffix}` : ""}`,
    { method: "POST", body: {} },
  );
}

export async function listAgentRoles() {
  return request("/api/v1/roles");
}

export async function createRole(role) {
  return request("/api/v1/roles", { method: "POST", body: role });
}

export async function updateRole(roleId, role) {
  return request(`/api/v1/roles/${encodeURIComponent(roleId)}`, {
    method: "PUT",
    body: role,
  });
}

export async function getAgentTurns(sessionId) {
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/history`);
}

export async function getAgentRead(sessionId) {
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/read`);
}

export async function getAgentLine(sessionId) {
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/line`);
}

export async function getAgentSteps(sessionId, turnId = null) {
  const params = new URLSearchParams();
  if (turnId) params.set("turn_id", turnId);
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/steps${suffix ? `?${suffix}` : ""}`,
  );
}

export async function uploadBlob({ mediaType, dataBase64 }) {
  return request("/api/v1/blobs", {
    method: "POST",
    body: { media_type: mediaType, data_base64: dataBase64 },
  });
}

export function blobUrl(sha256) {
  return `/api/v1/blobs/${encodeURIComponent(sha256)}`;
}

export async function sendAgentMessage(
  sessionId,
  text,
  approvalId = null,
  attachments = [],
  { participantId = null, targetParticipantId = null } = {},
) {
  const body = { text };
  if (approvalId !== null) body.approval_id = approvalId;
  if (attachments.length > 0) body.attachments = attachments;
  if (participantId) body.participant_id = participantId;
  if (targetParticipantId) body.target_participant_id = targetParticipantId;
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`, {
    method: "POST",
    body,
  });
}

export async function queueSessionInbox(
  sessionId,
  {
    messageId,
    text,
    attachments = [],
    inboxId = null,
    participantId = null,
    targetParticipantId = null,
  } = {},
) {
  if (!messageId) throw new Error("messageId is required");
  const body = { message_id: messageId, text };
  if (inboxId) body.inbox_id = inboxId;
  if (Array.isArray(attachments) && attachments.length > 0) body.attachments = attachments;
  if (participantId) body.participant_id = participantId;
  if (targetParticipantId) body.target_participant_id = targetParticipantId;
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/inbox`, {
    method: "POST",
    body,
  });
}

export async function listSessionInbox(sessionId, status = "queued") {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  const suffix = params.toString();
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/inbox${suffix ? `?${suffix}` : ""}`,
  );
}

export async function cancelSessionInbox(sessionId, messageId) {
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/inbox/${encodeURIComponent(messageId)}/cancel`,
    { method: "POST", body: {} },
  );
}

export async function getAgentApproval(approvalId) {
  return request(`/api/v1/approvals/${encodeURIComponent(approvalId)}`);
}

export function approvalMetaLines(data = {}) {
  const lines = [];
  if (data.tool_name) lines.push(`tool_name: ${data.tool_name}`);
  if (data.tool_call_id) lines.push(`tool_call_id: ${data.tool_call_id}`);
  if (data.input_hash) lines.push(`input_hash: ${data.input_hash}`);
  if (data.session_id) lines.push(`session: ${data.session_id}`);
  if (data.role) lines.push(`role: ${data.role}`);
  if (data.cwd) lines.push(`cwd: ${data.cwd}`);
  return lines;
}

export function approvalDecisionLine(data = {}) {
  const parts = [];
  if (data.status && (data.status !== "pending" || data.decided_by || data.reason)) {
    parts.push(`status: ${data.status}`);
  }
  if (data.decided_by) parts.push(`decided_by: ${data.decided_by}`);
  if (data.reason) parts.push(`reason: ${data.reason}`);
  return parts.join(" · ");
}

export function approvalErrorMessage(problem, action = "Approval") {
  const status = problem?.status;
  const code = problem?.code;
  if (status === 403 || code === "forbidden") {
    return `${action}: нет прав (403)`;
  }
  if (status === 404 || code === "approval_not_found") {
    return `${action}: approval не найден (404)`;
  }
  if (status === 409 || code === "approval_already_decided") {
    return `${action}: approval уже решён (409)`;
  }
  return `${action}: ${problem?.message ?? problem}`;
}

export async function approveAgentApproval(approvalId) {
  return request(`/api/v1/approvals/${encodeURIComponent(approvalId)}/approve`, {
    method: "POST",
    body: {},
  });
}

export async function denyAgentApproval(approvalId, reason = "") {
  return request(`/api/v1/approvals/${encodeURIComponent(approvalId)}/deny`, {
    method: "POST",
    body: { reason },
  });
}

export async function listAgentApprovals(status = null) {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  const suffix = params.toString();
  return request(`/api/v1/approvals${suffix ? `?${suffix}` : ""}`);
}

export async function setAgentLineTip(sessionId, tip) {
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/line`, {
    method: "POST",
    body: { tip },
  });
}

export async function listAgentRangeSummaries(sessionId) {
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/range-summaries`,
  );
}

export async function createAgentRangeSummary(sessionId, turns, ratio) {
  return request(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/range-summaries`,
    {
      method: "POST",
      body: { turns, ratio },
    },
  );
}

function parseData(line) {
  const raw = line.slice(6).trim();
  return raw ? JSON.parse(raw) : {};
}

function parseSseBlock(block) {
  let eventName = "";
  let data = "";
  for (const rawLine of block.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith("event:")) eventName = line.slice(6).trim();
    else if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  if (!data) return null;
  const payload = parseData(`data: ${data}`);
  return { eventName: eventName || payload.type || "message", payload };
}

export function mapStreamEvent(eventName, payload) {
  if (eventName === "message.start") {
    return {
      type: "user",
      turn: payload.turn,
      status: payload.status ?? payload.turn?.status,
      finish_reason: payload.finish_reason ?? payload.turn?.finish_reason,
      error_code: payload.error_code ?? payload.turn?.error_code,
    };
  }
  if (eventName === "message.delta") {
    return { type: "delta", text: payload.text ?? "" };
  }
  if (eventName === "message.done") {
    return {
      type: "done",
      turn: payload.turn,
      frame_id: payload.frame_id,
      usage: payload.usage,
      stop_reason: payload.stop_reason,
      status: payload.status ?? payload.turn?.status,
      finish_reason: payload.finish_reason ?? payload.turn?.finish_reason,
      error_code: payload.error_code ?? payload.turn?.error_code,
    };
  }
  if (eventName === "message.error") {
    return {
      type: "error",
      code: payload.code,
      message: payload.message || payload.error || "stream error",
      approval_id: payload.approval_id,
      stop_reason: payload.stop_reason,
    };
  }
  if (eventName === "message.tool_call") {
    return { ...payload, type: "tool_call" };
  }
  if (eventName === "message.tool_result") {
    return { ...payload, type: "tool_result" };
  }
  if (eventName === "message.user_input") {
    return { ...payload, type: "user_input" };
  }
  return { ...payload, type: payload.type || eventName };
}

export async function streamAgentMessage(
  sessionId,
  text,
  onEvent,
  { approvalId = null, attachments = [], participantId = null, targetParticipantId = null } = {},
) {
  const body = { text };
  if (approvalId !== null) body.approval_id = approvalId;
  if (attachments.length > 0) body.attachments = attachments;
  if (participantId) body.participant_id = participantId;
  if (targetParticipantId) body.target_participant_id = targetParticipantId;
  const response = await fetch(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages/stream`,
    {
      method: "POST",
      headers: { [RUNTIME_HEADER]: API_VERSION, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    },
  );
  if (!response.ok || !response.body) {
    const textPayload = await response.text();
    let payload = null;
    try {
      payload = JSON.parse(textPayload);
    } catch {
      payload = { error: { message: textPayload } };
    }
    throw new ApiError(response.status, payload);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index = buffer.indexOf("\n\n");
    while (index >= 0) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const parsed = parseSseBlock(block);
      if (parsed) {
        onEvent(mapStreamEvent(parsed.eventName, parsed.payload));
      }
      index = buffer.indexOf("\n\n");
    }
  }
}

export function normalizeRuntimeEvent(eventName, payload) {
  const envelope = payload && typeof payload === "object" ? payload : {};
  const data =
    envelope.data && typeof envelope.data === "object" ? envelope.data : envelope;
  return {
    type: envelope.type || eventName,
    event_id: envelope.event_id || null,
    data,
    raw: envelope,
  };
}

export function subscribeRuntimeEvents(onEvent) {
  const source = new EventSource("/api/v1/events");
  const names = [
    "approval.created",
    "approval.decided",
    "session.created",
    "session.message_sent",
    "session.user_input.queued",
    "session.user_input.delivered",
    "session.user_input.cancelled",
    "session.user_input",
    "session.participant_added",
    "session.participant_updated",
    "session.participant.invocation.queued",
    "session.participant.invocation.started",
    "session.participant.invocation.completed",
    "session.participant.invocation.failed",
    "session.compaction.created",
    "compaction.created",
    "session.compaction_created",
    "session.note.created",
    "session.note.updated",
    "session.note.revised",
    "archive.card.created",
    "archive.card.updated",
    "archive.card.deleted",
    "archive.card.restored",
    "archive.card.stats_updated",
    "agent.created",
    "agent.status",
    "agent.result",
  ];
  for (const name of names) {
    source.addEventListener(name, (event) => {
      let payload = {};
      try {
        payload = JSON.parse(event.data);
      } catch {
        payload = {};
      }
      onEvent(normalizeRuntimeEvent(name, payload));
    });
  }
  return () => source.close();
}
