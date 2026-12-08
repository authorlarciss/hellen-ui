const AGORA_HEADER = "X-Agora-Api";
const AGENT_HEADER = "X-Agent-Api";
const API_VERSION = "1";

export class ApiError extends Error {
  constructor(status, payload) {
    const message = payload?.error?.message || `HTTP ${status}`;
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

async function request(path, { method = "GET", body = null, apiHeader = AGORA_HEADER } = {}) {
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

export async function listEntities({ kind = "", text = "", limit = 50, offset = 0 } = {}) {
  const params = new URLSearchParams();
  if (kind) params.set("kind", kind);
  if (text) params.set("text", text);
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return request(`/api/v1/entities?${params.toString()}`);
}

export async function getEntity(id) {
  return request(`/api/v1/entities/${encodeURIComponent(id)}`);
}

export async function getProviders() {
  return request("/api/v1/providers");
}

export async function getSchema() {
  return request("/api/v1/schema");
}

export async function listAgentSessions() {
  return request("/runtime/api/v1/agent/sessions", { apiHeader: AGENT_HEADER });
}

export async function createAgentSession({ role, cwd, project = null, approvalId = null }) {
  return request("/runtime/api/v1/agent/sessions", {
    method: "POST",
    body: { role, cwd, project, approval_id: approvalId },
    apiHeader: AGENT_HEADER,
  });
}

export async function approveAgentApproval(approvalId) {
  return request(`/runtime/api/v1/agent/approvals/${encodeURIComponent(approvalId)}/approve`, {
    method: "POST",
    body: {},
    apiHeader: AGENT_HEADER,
  });
}

export async function denyAgentApproval(approvalId, reason = "") {
  return request(`/runtime/api/v1/agent/approvals/${encodeURIComponent(approvalId)}/deny`, {
    method: "POST",
    body: { reason },
    apiHeader: AGENT_HEADER,
  });
}

export async function listAgentRoles() {
  return request("/runtime/api/v1/agent/roles", { apiHeader: AGENT_HEADER });
}

export async function getAgentTurns(sessionId) {
  return request(`/runtime/api/v1/agent/sessions/${encodeURIComponent(sessionId)}/turns`, {
    apiHeader: AGENT_HEADER,
  });
}

export async function sendAgentMessage(sessionId, text) {
  return request(`/runtime/api/v1/agent/sessions/${encodeURIComponent(sessionId)}/messages`, {
    method: "POST",
    body: { text },
    apiHeader: AGENT_HEADER,
  });
}
