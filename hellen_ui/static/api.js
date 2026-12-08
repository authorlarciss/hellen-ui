const API_HEADER = "X-Agora-Api";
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

async function request(path) {
  const response = await fetch(path, {
    headers: { [API_HEADER]: API_VERSION },
    credentials: "same-origin",
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: { code: "bad_json", message: text.slice(0, 300) } };
    }
  }
  if (!response.ok) {
    throw new ApiError(response.status, payload);
  }
  return payload;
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
