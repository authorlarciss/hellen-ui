import assert from "node:assert/strict";
import test from "node:test";

import {
  approvalDecisionLine,
  approvalErrorMessage,
  approvalMetaLines,
  approveAgentApproval,
  blobUrl,
  cancelSessionInbox,
  createArchive,
  createRole,
  createSessionCompaction,
  createSessionNote,
  deleteArchive,
  deleteArchiveEntity,
  deleteWorkspaceFile,
  exportArchive,
  debounce,
  denyAgentApproval,
  getAgentApproval,
  getArchive,
  getEntityGraph,
  getModelSettings,
  getSessionShellJobOutput,
  importArchive,
  killSessionShellJob,
  listAgentApprovals,
  listAgents,
  listArchiveEntities,
  listArchives,
  listSessionCompactions,
  listSessionInbox,
  listSessionInvocations,
  listSessionNotes,
  listSessionParticipants,
  listSessionShellJobs,
  listWorkspace,
  mapStreamEvent,
  moveWorkspaceFile,
  readWorkspaceFile,
  reviseSessionNote,
  refreshArchiveStats,
  similarArchiveEntities,
  restoreArchiveEntity,
  queryArchives,
  queueSessionInbox,
  restoreArchive,
  normalizeRuntimeEvent,
  streamAgentMessage,
  subscribeRuntimeEvents,
  updateArchive,
  updateArchiveStats,
  updateModelSettings,
  updateSessionNote,
  uploadBlob,
  updateRole,
  writeWorkspaceFile,
} from "../../hellen_ui/static/api.js";
import {
  capabilityLabel,
  compactionErrorMessage,
  compactionStatusLabel,
  contextModeLabel,
  dedupeApprovals,
  dedupeInboxItems,
  isUserInputStep,
  newClientMessageId,
  effectiveParticipants,
  effectiveSessionProfile,
  entityKindLabel,
  extractImageRefs,
  findModelMetadata,
  formatContextChars,
  formatModelTools,
  invocationErrorText,
  invocationPath,
  invocationStatusLabel,
  isSessionKind,
  archiveErrorMessage,
  formatBytes,
  normalizeArchives,
  normalizeCompactions,
  normalizeDescriptionSource,
  normalizeWorkspaceEntries,
  parentWorkspacePath,
  workspaceEntryPath,
  workspaceErrorMessage,
  normalizeInvocations,
  normalizeParticipants,
  normalizeNotes,
  normalizeQueryItems,
  normalizeShellJobs,
  normalizeSimilarHits,
  normalizeTurnStatus,
  noteErrorMessage,
  noteVisibilityLabel,
  parseCompactionPrefix,
  parseToolMaxResultTokens,
  participantDisplayName,
  resolveToolErrorCode,
  resolveToolPresentation,
  resolveTurnLifecycle,
  resolveToolStatus,
  sessionLabel,
  shellJobErrorMessage,
  shellJobStatusLabel,
  userInputStatusLabel,
  sessionMeta,
  timeLabel,
  truncateText,
} from "../../hellen_ui/static/panels.js";

class FakeEventSource {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.listeners = new Map();
    this.closed = false;
    FakeEventSource.instances.push(this);
  }

  addEventListener(name, callback) {
    const list = this.listeners.get(name) ?? [];
    list.push(callback);
    this.listeners.set(name, list);
  }

  emit(name, payload) {
    for (const callback of this.listeners.get(name) ?? []) {
      callback({ data: JSON.stringify(payload) });
    }
  }

  close() {
    this.closed = true;
  }
}

test("normalizeRuntimeEvent unwraps SSE envelope", () => {
  const event = normalizeRuntimeEvent("approval.created", {
    event_id: "evt-1",
    type: "approval.created",
    data: { approval_id: "a1", session_id: "s1" },
  });
  assert.equal(event.type, "approval.created");
  assert.equal(event.event_id, "evt-1");
  assert.deepEqual(event.data, { approval_id: "a1", session_id: "s1" });
});

test("mapStreamEvent preserves tool_call/tool_result type", () => {
  const call = mapStreamEvent("message.tool_call", {
    type: "message.tool_call",
    tool_call: { id: "c1", name: "archive" },
  });
  assert.equal(call.type, "tool_call");
  assert.equal(call.tool_call.name, "archive");

  const result = mapStreamEvent("message.tool_result", {
    type: "message.tool_result",
    tool_call: { id: "c1", name: "archive" },
    tool_result: { call_id: "c1", ok: true, output: { total: 1 } },
  });
  assert.equal(result.type, "tool_result");
  assert.equal(result.tool_result.ok, true);

  assert.equal(
    mapStreamEvent("message.delta", { type: "message.delta", text: "hi" }).type,
    "delta",
  );
  assert.equal(
    mapStreamEvent("message.done", { type: "message.done", frame_id: "f" }).type,
    "done",
  );
});

test("subscribeRuntimeEvents unwraps runtime envelopes and closes", () => {
  const previous = globalThis.EventSource;
  FakeEventSource.instances = [];
  globalThis.EventSource = FakeEventSource;
  try {
    const received = [];
    const close = subscribeRuntimeEvents((event) => received.push(event));
    const source = FakeEventSource.instances.at(-1);
    assert.equal(source.url, "/api/v1/events");

    source.emit("approval.created", {
      event_id: "evt-1",
      type: "approval.created",
      data: { approval_id: "a1" },
    });
    source.emit("agent.created", {
      event_id: "evt-2",
      type: "agent.created",
      data: { agent_id: "ag-1", status: "running" },
    });
    source.emit("agent.result", {
      event_id: "evt-3",
      type: "agent.result",
      data: { agent_id: "ag-1", result: { text: "done" } },
    });
    source.emit("session.message_sent", {
      event_id: "evt-4",
      type: "session.message_sent",
      data: { session_id: "s1" },
    });
    source.emit("session.user_input.queued", {
      event_id: "evt-5",
      type: "session.user_input.queued",
      data: { session_id: "s1", message_id: "m1", status: "queued" },
    });
    source.emit("session.participant_added", {
      event_id: "evt-6",
      type: "session.participant_added",
      data: { session_id: "s1", participant: { participant_id: "alice" } },
    });
    source.emit("session.participant.invocation.queued", {
      event_id: "evt-7",
      type: "session.participant.invocation.queued",
      data: { invocation_id: "inv-1", session_id: "s1", status: "queued" },
    });
    source.emit("session.compaction.created", {
      event_id: "evt-8",
      type: "session.compaction.created",
      data: { session_id: "s1", compaction: { id: "cmp-1" } },
    });
    source.emit("session.note.created", {
      event_id: "evt-9",
      type: "session.note.created",
      data: { session_id: "s1", note: { id: "note-1", text: "hello" } },
    });
    for (const type of [
      "archive.card.created",
      "archive.card.updated",
      "archive.card.deleted",
      "archive.card.restored",
      "archive.card.stats_updated",
    ]) {
      source.emit(type, {
        event_id: `evt-${type}`,
        type,
        data: { archive_id: "arc-1" },
      });
    }

    assert.deepEqual(
      received.map((event) => event.type),
      [
        "approval.created",
        "agent.created",
        "agent.result",
        "session.message_sent",
        "session.user_input.queued",
        "session.participant_added",
        "session.participant.invocation.queued",
        "session.compaction.created",
        "session.note.created",
        "archive.card.created",
        "archive.card.updated",
        "archive.card.deleted",
        "archive.card.restored",
        "archive.card.stats_updated",
      ],
    );
    assert.equal(received[0].data.approval_id, "a1");
    assert.equal(received[2].data.result.text, "done");
    assert.equal(received[4].data.message_id, "m1");
    close();
    assert.equal(source.closed, true);
  } finally {
    globalThis.EventSource = previous;
  }
});

test("streamAgentMessage maps tool_call/tool_result without breaking done", async () => {
  const previousFetch = globalThis.fetch;
  const body = [
    'event: message.start\ndata: {"type":"message.start","turn":{"id":"t1","author":"user","text":"hi"}}\n\n',
    'event: message.delta\ndata: {"type":"message.delta","text":"before "}\n\n',
    'event: message.tool_call\ndata: {"type":"message.tool_call","tool_call":{"id":"c1","name":"archive","arguments":{"kind":"session"}}}\n\n',
    'event: message.tool_result\ndata: {"type":"message.tool_result","tool_call":{"id":"c1","name":"archive"},"tool_result":{"call_id":"c1","name":"archive","ok":true,"output":{"total":1}}}\n\n',
    'event: message.delta\ndata: {"type":"message.delta","text":"after"}\n\n',
    'event: message.done\ndata: {"type":"message.done","turn":{"id":"t2","author":"agent","text":"before after"},"frame_id":"sha256:x"}\n\n',
  ].join("");
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(body));
          controller.close();
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
  try {
    const events = [];
    await streamAgentMessage("s1", "hi", (event) => events.push(event));
    assert.deepEqual(
      events.map((event) => event.type),
      ["user", "delta", "tool_call", "tool_result", "delta", "done"],
    );
    assert.equal(events[2].tool_call.name, "archive");
    assert.equal(events[3].tool_result.output.total, 1);
    assert.equal(events[5].frame_id, "sha256:x");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("debounce coalesces rapid reload events", async () => {
  let calls = 0;
  const debounced = debounce(() => {
    calls += 1;
  }, 20);
  debounced();
  debounced();
  debounced();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(calls, 1);
});

test("listAgents calls runtime agents endpoint", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ agents: [{ agent_id: "ag-1" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const payload = await listAgents();
    assert.equal(payload.agents[0].agent_id, "ag-1");
    assert.equal(calls[0].url, "/api/v1/agents");
    assert.equal(calls[0].options.headers["X-Hellen-Api"], "1");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("approval metadata helpers expose tool fields and decision", () => {
  const info = {
    tool_name: "workspace.write",
    tool_call_id: "call-1",
    input_hash: "sha256:abc",
    session_id: "s1",
    status: "denied",
    decided_by: "user:approver",
    reason: "no",
  };
  assert.deepEqual(approvalMetaLines(info), [
    "tool_name: workspace.write",
    "tool_call_id: call-1",
    "input_hash: sha256:abc",
    "session: s1",
  ]);
  assert.equal(
    approvalDecisionLine(info),
    "status: denied · decided_by: user:approver · reason: no",
  );
});

test("getAgentApproval loads full approval metadata", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(
      JSON.stringify({
        id: "a1",
        tool_name: "workspace.write",
        tool_call_id: "call-1",
        input_hash: "sha256:abc",
        decided_by: "user:x",
        reason: "ok",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const approval = await getAgentApproval("a1");
    assert.equal(approval.tool_name, "workspace.write");
    assert.equal(approval.input_hash, "sha256:abc");
    assert.equal(approval.decided_by, "user:x");
    assert.equal(calls[0].url, "/api/v1/approvals/a1");
    assert.equal(calls[0].options.headers["X-Hellen-Api"], "1");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("role API client creates and updates roles", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ id: "role-dev", model: "echo" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const created = await createRole({ id: "role-dev", model: "echo" });
    assert.equal(created.id, "role-dev");
    await updateRole("role-dev", { id: "role-dev", model: "echo-2" });
    assert.equal(calls[0].url, "/api/v1/roles");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(calls[0].options.headers["X-Hellen-Api"], "1");
    assert.equal(calls[1].url, "/api/v1/roles/role-dev");
    assert.equal(calls[1].options.method, "PUT");
    assert.equal(JSON.parse(calls[1].options.body).model, "echo-2");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("model settings client reads and updates safe payload", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(
      JSON.stringify({
        configured: true,
        model: "m1",
        provider: "http",
        url_configured: true,
        api_key_set: true,
        description_model: "desc/desc-1",
        description_max_chars: 80,
        description_timeout: 2.5,
        description_configured: true,
        dyn_summary_model: "summary/summary-1",
        dyn_summary_max_chars: 800,
        dyn_summary_timeout: 30,
        dyn_summary_configured: true,
        tool_max_result_tokens: 4000,
        saved: true,
        applied: false,
        restart_required: true,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const settings = await getModelSettings();
    assert.equal(settings.restart_required, true);
    await updateModelSettings({
      url: "http://localhost:1/v1",
      model: "m2",
      api_key: "secret",
      timeout: 5,
      context_window: 4096,
      max_output: 512,
      tokenizer: "heuristic",
      tools: ["echo"],
      description_model: "desc/desc-1",
      description_max_chars: 80,
      description_timeout: 2.5,
      dyn_summary_model: "summary/summary-1",
      dyn_summary_max_chars: 800,
      dyn_summary_timeout: 30,
      tool_max_result_tokens: 4000,
    });
    assert.equal(calls[0].url, "/api/v1/model-settings");
    assert.equal(calls[0].options.method, "GET");
    assert.equal(calls[1].url, "/api/v1/model-settings");
    assert.equal(calls[1].options.method, "PUT");
    const body = JSON.parse(calls[1].options.body);
    assert.equal(body.url, "http://localhost:1/v1");
    assert.equal(body.api_key, "secret");
    assert.equal(body.tools[0], "echo");
    assert.equal(body.description_model, "desc/desc-1");
    assert.equal(body.description_max_chars, 80);
    assert.equal(body.description_timeout, 2.5);
    assert.equal(body.dyn_summary_model, "summary/summary-1");
    assert.equal(body.dyn_summary_max_chars, 800);
    assert.equal(body.dyn_summary_timeout, 30);
    assert.equal(body.tool_max_result_tokens, 4000);
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("blob upload and message attachments payload", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url === "/api/v1/sessions/s1/messages/stream") {
      const body = [
        'event: message.start\ndata: {"type":"message.start","turn":{"id":"t1","author":"user","text":"hi","attachments":[{"sha256":"' + "a".repeat(64) + '","media_type":"image/png","size":2}]}}\n\n',
        'event: message.done\ndata: {"type":"message.done","turn":{"id":"t2","author":"agent","text":"ok"},"frame_id":"f"}\n\n',
      ].join("");
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    return new Response(
      JSON.stringify({
        sha256: "a".repeat(64),
        media_type: "image/png",
        size: 2,
      }),
      { status: 201, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const uploaded = await uploadBlob({ mediaType: "image/png", dataBase64: "aGk=" });
    assert.equal(uploaded.sha256, "a".repeat(64));
    assert.equal(blobUrl(uploaded.sha256), `/api/v1/blobs/${"a".repeat(64)}`);
    await streamAgentMessage("s1", "hi", () => {}, {
      attachments: [{ sha256: uploaded.sha256, media_type: "image/png", size: 2 }],
    });
    const uploadBody = JSON.parse(calls[0].options.body);
    assert.equal(calls[0].url, "/api/v1/blobs");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(uploadBody.media_type, "image/png");
    assert.equal(uploadBody.data_base64, "aGk=");
    const streamBody = JSON.parse(calls[1].options.body);
    assert.equal(streamBody.attachments[0].sha256, "a".repeat(64));
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("extractImageRefs finds blob_ref/sha256/uri in object and JSON string results", () => {
  const sha = "b".repeat(64);
  const objectResult = {
    blob_ref: { sha256: sha, media_type: "image/png", size: 12 },
    uri: `blob://${sha}`,
    nested: [{ sha256: "c".repeat(64), media_type: "image/jpeg", size: 3 }],
  };
  const refs = extractImageRefs(objectResult);
  assert.deepEqual(refs, [
    { sha256: sha, media_type: "image/png", size: 12 },
    { sha256: "c".repeat(64), media_type: "image/jpeg", size: 3 },
  ]);

  const fromString = extractImageRefs(
    JSON.stringify({ sha256: sha, media_type: "image/webp", size: 5 }),
  );
  assert.deepEqual(fromString, [{ sha256: sha, media_type: "image/webp", size: 5 }]);

  const fromUri = extractImageRefs({ uri: `blob://${sha}` });
  assert.deepEqual(fromUri, [{ sha256: sha, media_type: "image/*", size: null }]);

  assert.deepEqual(extractImageRefs({ media_type: "text/plain", sha256: sha }), []);
  assert.deepEqual(extractImageRefs({ data_base64: "aGk=" }), []);
});

test("shell helpers: session guards, labels and context formatting", () => {
  assert.equal(isSessionKind("session"), true);
  assert.equal(isSessionKind("hellen.agent.session"), true);
  assert.equal(isSessionKind("turn"), false);
  assert.equal(isSessionKind(null), false);

  assert.equal(sessionLabel({ role: "role-dev" }), "role-dev");
  assert.equal(sessionLabel({}), "разговор");

  const now = Date.parse("2026-12-09T12:00:00");
  assert.equal(timeLabel("2026-12-09T09:30:00", now), "09:30");
  assert.equal(timeLabel("2026-12-08T18:10:00", now), "вчера");
  assert.equal(timeLabel("not-a-date", now), "");
  assert.equal(timeLabel("", now), "");

  const meta = sessionMeta(
    { role: "role-dev", cwd: "/work/hellen-ui", created_at: "2026-12-09T09:30:00" },
    now,
  );
  assert.equal(meta, "hellen-ui · 09:30");
  assert.equal(
    sessionMeta({ project: "hellen-ui", cwd: "/work/other", created_at: "2026-12-09T09:30:00" }, now),
    "hellen-ui · 09:30",
  );
  assert.equal(sessionMeta({}, now), "—");

  assert.equal(entityKindLabel("hellen.agent.session"), "разговор");
  assert.equal(entityKindLabel("turn"), "сообщение");
  assert.equal(entityKindLabel("hellen.artifact"), "артефакт");
  assert.equal(entityKindLabel("custom.kind"), "custom.kind");
  assert.equal(entityKindLabel(""), "объект");

  assert.equal(contextModeLabel("dynamic"), "динамика");
  assert.equal(contextModeLabel("static"), "статика");
  assert.equal(contextModeLabel("other"), "—");

  assert.equal(formatContextChars(0), "0 симв.");
  assert.match(formatContextChars(1240), /1.240 симв\./);
  assert.match(formatContextChars(150000), /150k симв\./);
});


test("effectiveSessionProfile uses profile and legacy role fallback", () => {
  const profileSession = {
    id: "s1",
    profile: {
      tools: ["echo", "workspace.write"],
      capabilities: ["chat", "stream"],
      context_limit: 8192,
      max_depth: 2,
      workspace_scope: "/work",
      architecture: "agent.v1",
    },
  };
  assert.deepEqual(effectiveSessionProfile(profileSession, { tools: ["ignored"] }), {
    declared: true,
    source: "profile",
    tools: ["echo", "workspace.write"],
    capabilities: ["chat", "stream"],
    context_limit: 8192,
    max_depth: 2,
    workspace_scope: "/work",
    architecture: "agent.v1",
  });

  const legacy = effectiveSessionProfile(
    { id: "old", profile: null },
    { tools: ["echo"], max_depth: 3 },
  );
  assert.deepEqual(legacy, {
    declared: false,
    source: "legacy",
    tools: ["echo"],
    capabilities: [],
    context_limit: null,
    max_depth: 3,
    workspace_scope: null,
    architecture: "",
  });
  assert.equal(
    effectiveSessionProfile({ id: "old" }, { tools: [], max_depth: 0 }).max_depth,
    null,
  );
});

test("model metadata lookup exposes vision and tools metadata", () => {
  const capabilities = {
    models: [
      { key: "echo", provider_id: "echo", model: "echo", vision: false, tools: ["echo"] },
      { key: "http", provider_id: "http", model: "vision-model", vision: true, tools: true },
    ],
  };
  const echo = findModelMetadata(capabilities, { model: "echo" });
  assert.equal(echo.vision, false);
  assert.equal(formatModelTools(echo.tools), "echo");
  const http = findModelMetadata(capabilities, { model: "VISION-MODEL" });
  assert.equal(http.vision, true);
  assert.equal(formatModelTools(http.tools), "включены");
  assert.equal(findModelMetadata(capabilities, { model: "missing" }), null);
  assert.equal(formatModelTools(undefined), "—");
});

test("capabilityLabel renders readable labels for runtime capability objects", () => {
  assert.equal(capabilityLabel("chat"), "chat");
  assert.equal(capabilityLabel({ name: "echo" }), "echo");
  assert.equal(capabilityLabel({ key: "qwen2.5-coder", provider_id: "local" }), "qwen2.5-coder");
  assert.equal(capabilityLabel({ model: "qwen2.5" }), "qwen2.5");
  assert.equal(capabilityLabel({ command: "hellen-agent" }), "hellen-agent");
  assert.equal(capabilityLabel({ anything: 1 }), "");
  assert.equal(capabilityLabel(null), "");
});


test("approval queue API client lists and decides approvals", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url === "/api/v1/approvals") {
      return new Response(
        JSON.stringify({
          approvals: [
            { id: "a1", status: "pending", tool_name: "workspace.write" },
            { id: "a2", status: "denied", decided_by: "user:x", reason: "no" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ id: "a2", status: "denied" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const listed = await listAgentApprovals();
    assert.equal(listed.approvals.length, 2);
    await denyAgentApproval("a2", "no");
    await approveAgentApproval("a1");
    assert.equal(calls[0].url, "/api/v1/approvals");
    assert.equal(calls[1].url, "/api/v1/approvals/a2/deny");
    assert.equal(calls[1].options.method, "POST");
    assert.equal(JSON.parse(calls[1].options.body).reason, "no");
    assert.equal(calls[2].url, "/api/v1/approvals/a1/approve");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("approval error messages distinguish 403/404/409", () => {
  assert.match(approvalErrorMessage({ status: 403 }, "Одобрение"), /403/);
  assert.match(approvalErrorMessage({ status: 404 }, "Одобрение"), /404/);
  assert.match(approvalErrorMessage({ status: 409 }, "Одобрение"), /409/);
  assert.match(
    approvalErrorMessage({ code: "approval_already_decided" }, "Отклонение"),
    /409/,
  );
});


test("tool presentation uses description/source with safe fallbacks", () => {
  const step = {
    description: "Проверить <b>архив</b>",
    description_source: "tool",
    tool_call: { name: "archive", arguments: { kind: "session" } },
    tool_result: { name: "archive", ok: true, output: { total: 1 } },
  };
  const presentation = resolveToolPresentation({ step });
  assert.equal(presentation.description, "Проверить <b>архив</b>");
  assert.equal(presentation.name, "archive");
  assert.equal(presentation.source, "tool");
  assert.equal(presentation.hasDescription, true);

  const fallback = resolveToolPresentation({ call: { name: "echo" } });
  assert.equal(fallback.description, "echo");
  assert.equal(fallback.source, "none");
  assert.equal(fallback.hasDescription, false);

  const specFallback = resolveToolPresentation({
    call: { name: "image.edit", spec: { description: "Edit image" } },
  });
  assert.equal(specFallback.description, "Edit image");
  assert.equal(specFallback.source, "tool");

  const agent = resolveToolPresentation({
    call: { name: "archive", description: "Agent description" },
    event: { description_source: "AGENT" },
  });
  assert.equal(agent.description, "Agent description");
  assert.equal(agent.source, "agent");

  assert.equal(normalizeDescriptionSource("generator"), "generator");
  assert.equal(normalizeDescriptionSource("unknown"), "none");
});

test("truncateText limits length and keeps markup as text", () => {
  const long = "x".repeat(500);
  const limited = truncateText(long, 20);
  assert.equal(limited.length, 20);
  assert.ok(limited.endsWith("…"));
  assert.equal(truncateText("<script>alert(1)</script>", 100), "<script>alert(1)</script>");
});


test("tool status resolves partial/unknown/error and error_code with fallback", () => {
  const partialStep = {
    tool_result: { ok: true, status: "partial", error_code: "phase_partial" },
  };
  assert.equal(resolveToolStatus({ step: partialStep }), "partial");
  assert.equal(resolveToolErrorCode({ step: partialStep }), "phase_partial");

  const unknown = { status: "unknown", error_code: "timeout" };
  assert.equal(resolveToolStatus({ result: unknown }), "unknown");
  assert.equal(resolveToolErrorCode({ result: unknown }), "timeout");

  assert.equal(resolveToolStatus({ step: { tool_result: { ok: true } } }), "ok");
  assert.equal(resolveToolStatus({ step: { tool_result: { ok: false } } }), "error");
  assert.equal(
    resolveToolStatus({ step: { tool_result: { ok: false, status: "partial" } } }),
    "partial",
  );
  assert.equal(resolveToolStatus({ call: { name: "archive" }, pending: true }), "unknown");
  assert.equal(
    resolveToolErrorCode({ event: { error_code: "permission_denied" } }),
    "permission_denied",
  );
});


test("dedupeApprovals merges duplicates and drops invalid items", () => {
  const deduped = dedupeApprovals([
    { id: "a1", status: "pending", tool_name: "archive" },
    { id: "a2", status: "denied" },
    { id: "a1", status: "approved", decided_by: "user:x" },
    null,
    { status: "pending" },
  ]);
  assert.deepEqual(deduped, [
    { id: "a1", status: "approved", tool_name: "archive", decided_by: "user:x" },
    { id: "a2", status: "denied" },
  ]);
});


test("mapStreamEvent maps message.user_input", () => {
  const event = mapStreamEvent("message.user_input", {
    type: "message.user_input",
    kind: "user_input",
    session_id: "s1",
    message_id: "m1",
    text: "injected input",
    status: "delivered",
    step: { kind: "user_input", message_id: "m1", text: "injected input" },
  });
  assert.equal(event.type, "user_input");
  assert.equal(event.message_id, "m1");
  assert.equal(event.user_input ?? event.step?.message_id, "m1");
});

test("inbox API client queues, lists and cancels input", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/inbox?status=queued")) {
      return new Response(
        JSON.stringify({
          session_id: "s1",
          items: [{ message_id: "m1", status: "queued", text: "later" }],
          inbox: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/inbox/m1/cancel")) {
      return new Response(
        JSON.stringify({ message_id: "m1", status: "cancelled" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        message_id: "m2",
        status: "queued",
        item: { message_id: "m2", status: "queued" },
      }),
      { status: 201, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const queued = await queueSessionInbox("s1", {
      messageId: "m2",
      text: "queue me",
      attachments: [{ sha256: "a".repeat(64), media_type: "image/png", size: 2 }],
    });
    assert.equal(queued.status, "queued");
    const listed = await listSessionInbox("s1", "queued");
    assert.equal(listed.items[0].message_id, "m1");
    const cancelled = await cancelSessionInbox("s1", "m1");
    assert.equal(cancelled.status, "cancelled");
    assert.equal(calls[0].url, "/api/v1/sessions/s1/inbox");
    assert.equal(calls[0].options.method, "POST");
    const body = JSON.parse(calls[0].options.body);
    assert.equal(body.message_id, "m2");
    assert.equal(body.attachments[0].size, 2);
    assert.equal(calls[1].url, "/api/v1/sessions/s1/inbox?status=queued");
    assert.equal(calls[2].url, "/api/v1/sessions/s1/inbox/m1/cancel");
    assert.equal(calls[2].options.method, "POST");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("user input helpers normalize queued/injected/cancelled and dedupe", () => {
  assert.equal(isUserInputStep({ kind: "user_input" }), true);
  assert.equal(isUserInputStep({ type: "user_input" }), true);
  assert.equal(isUserInputStep({ tool_call: { id: "c1" }, tool_result: {} }), false);
  assert.equal(userInputStatusLabel("queued"), "queued");
  assert.equal(userInputStatusLabel("delivered"), "injected");
  assert.equal(userInputStatusLabel("cancelled"), "cancelled");
  assert.equal(userInputStatusLabel(undefined), "injected");
  assert.deepEqual(
    dedupeInboxItems([
      { message_id: "m1", status: "queued", text: "a" },
      { message_id: "m1", status: "delivered", text: "b" },
      { id: "m2", status: "queued" },
      { status: "queued" },
    ]),
    [
      { message_id: "m1", status: "delivered", text: "b" },
      { id: "m2", message_id: "m2", status: "queued" },
    ],
  );
  assert.match(newClientMessageId(), /^user-input-/);
});


test("participant helpers normalize roster and fallback implicit user", () => {
  const normalized = normalizeParticipants({
    participants: [
      { participant_id: "user", kind: "user", display_name: "User", implicit: true },
      { participant_id: "alice", kind: "agent", display_name: "Alice", status: "active" },
      { participant_id: "bob", kind: "agent", display_name: "Bob", status: "disabled" },
    ],
  });
  assert.equal(normalized.length, 3);
  assert.equal(normalized[2].status, "disabled");
  assert.equal(participantDisplayName(normalized, "alice", "fallback"), "Alice");
  assert.equal(participantDisplayName(normalized, "missing", "fallback"), "fallback");
  assert.deepEqual(effectiveParticipants({ items: [] }, { participants: [] }), [
    {
      participant_id: "user",
      id: "user",
      kind: "user",
      display_name: "User",
      status: "active",
      implicit: true,
    },
  ]);
  const fromSession = effectiveParticipants(null, {
    participants: [{ participant_id: "s-user", kind: "user", display_name: "S" }],
  });
  assert.equal(fromSession[0].participant_id, "s-user");
});

test("participants API and mention payload in stream request", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/participants")) {
      return new Response(
        JSON.stringify({
          session_id: "s1",
          participants: [
            { participant_id: "user", kind: "user", display_name: "User", implicit: true },
            { participant_id: "alice", kind: "agent", display_name: "Alice", status: "active" },
            { participant_id: "bob", kind: "agent", display_name: "Bob", status: "disabled" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      'event: message.done\ndata: {"type":"message.done","turn":{"id":"t2","author":"agent","text":"ok"},"frame_id":"f"}\n\n',
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
  };
  try {
    const payload = await listSessionParticipants("s1");
    assert.equal(payload.participants.length, 3);
    assert.equal(calls[0].url, "/api/v1/sessions/s1/participants");
    await streamAgentMessage("s1", "hello", () => {}, {
      participantId: "alice",
      targetParticipantId: "alice",
    });
    const body = JSON.parse(calls[1].options.body);
    assert.equal(body.participant_id, "alice");
    assert.equal(body.target_participant_id, "alice");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("invocation helpers normalize chains and errors", () => {
  const normalized = normalizeInvocations({
    invocations: [
      {
        invocation_id: "inv-1",
        from_participant_id: "alice",
        target_participant_id: "bob",
        status: "running",
        hop: 2,
        chain: ["alice", "bob"],
        error_code: "timeout",
        error: "too slow",
      },
      { invocation_id: "inv-1", status: "completed" },
      { id: "inv-2", status: "failed", error_code: "participant_disabled" },
    ],
  });
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].status, "completed");
  assert.equal(invocationPath(normalized[0]), "alice → bob");
  assert.equal(invocationStatusLabel("running"), "running");
  assert.equal(invocationStatusLabel("weird"), "weird");
  assert.equal(invocationErrorText(normalized[0]), "timeout: too slow");
  assert.equal(invocationErrorText(normalized[1]), "participant_disabled");
  assert.equal(invocationStatusLabel(undefined), "unknown");
});

test("invocations API lists session invocations", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(
      JSON.stringify({
        invocations: [
          {
            invocation_id: "inv-1",
            session_id: "s1",
            from_participant_id: "alice",
            target_participant_id: "bob",
            status: "completed",
            hop: 1,
            user_turn_id: "t-user",
            agent_turn_id: "t-alice",
            exchange_id: "ex-1",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const payload = await listSessionInvocations("s1");
    assert.equal(payload.invocations[0].invocation_id, "inv-1");
    assert.equal(calls[0].url, "/api/v1/sessions/s1/invocations");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("compaction helpers parse prefix, normalize and map errors", () => {
  const normalized = normalizeCompactions({
    compactions: [
      {
        id: "cmp-1",
        owner: "shared",
        status: "active",
        sealed: true,
        turn_ids: ["t-1", "t-2"],
        tip: "t-2",
        source_hash: "sha256:abc",
        created_at: "2026-12-26T00:00:00+00:00",
        text: "summary",
      },
      { checkpoint_id: "cmp-1", status: "stale" },
      { id: "cmp-2", status: "sealed", sealed: false },
    ],
  });
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].status, "stale");
  assert.equal(normalized[0].turn_ids[0], "t-1");
  const fromEvent = normalizeCompactions({
    compaction: { id: "cmp-9", owner: "shared", turn_ids: ["t-9"] },
  });
  assert.equal(fromEvent[0].id, "cmp-9");
  assert.equal(fromEvent[0].turn_ids[0], "t-9");
  assert.equal(parseCompactionPrefix(""), null);
  assert.equal(parseCompactionPrefix("3"), 3);
  assert.deepEqual(parseCompactionPrefix("t-1, t-2"), ["t-1", "t-2"]);
  assert.equal(compactionStatusLabel("superseded"), "superseded");
  assert.equal(compactionStatusLabel(undefined), "unknown");
  assert.match(compactionErrorMessage({ status: 400 }, "Создание"), /400/);
  assert.match(compactionErrorMessage({ status: 404 }, "Создание"), /404/);
  assert.match(compactionErrorMessage({ status: 403 }, "Создание"), /403/);
});

test("compactions API client lists and creates checkpoints", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (options?.method === "POST") {
      return new Response(
        JSON.stringify({ id: "cmp-1", status: "active", checkpoint: { id: "cmp-1" } }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({ compactions: [{ id: "cmp-1", owner: "shared", status: "active" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const listed = await listSessionCompactions("s1");
    assert.equal(listed.compactions[0].id, "cmp-1");
    await createSessionCompaction("s1", {
      text: "summary",
      prefix: 2,
      owner: "participant:alice",
    });
    assert.equal(calls[0].url, "/api/v1/sessions/s1/compactions");
    assert.equal(calls[1].url, "/api/v1/sessions/s1/compactions");
    assert.equal(calls[1].options.method, "POST");
    const body = JSON.parse(calls[1].options.body);
    assert.equal(body.text, "summary");
    assert.equal(body.prefix, 2);
    assert.equal(body.owner, "participant:alice");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("shell job helpers normalize jobs and errors", () => {
  const jobs = normalizeShellJobs({
    jobs: [
      {
        id: "job-1",
        job_id: "job-1",
        status: "completed",
        command: "echo hi",
        cwd: "/work",
        exit_code: 0,
        truncated: false,
      },
      { id: "job-1", status: "killed" },
      { job_id: "job-2", status: "running", command: "sleep 10", cwd: "/tmp" },
    ],
  });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].status, "killed");
  assert.equal(jobs[0].command, "echo hi");
  assert.equal(shellJobStatusLabel("running"), "running");
  assert.equal(shellJobStatusLabel(undefined), "unknown");
  assert.match(shellJobErrorMessage({ status: 409 }, "Kill"), /409/);
  assert.match(shellJobErrorMessage({ status: 404 }, "Output"), /404/);
  assert.match(shellJobErrorMessage({ status: 503 }, "List"), /503/);
});

test("shell jobs API client lists, reads output and kills", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/output")) {
      return new Response(
        JSON.stringify({
          id: "job-1",
          status: "completed",
          exit_code: 0,
          stdout: "out",
          stderr: "err",
          offset: 0,
          limit: 4,
          truncated: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("/kill")) {
      return new Response(JSON.stringify({ id: "job-1", status: "killed" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({ jobs: [{ id: "job-1", status: "running" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const listed = await listSessionShellJobs("s1", {
      status: "running",
      owner: "participant:alice",
    });
    assert.equal(listed.jobs[0].id, "job-1");
    await getSessionShellJobOutput("s1", "job-1", {
      offset: 0,
      limit: 4,
      owner: "participant:alice",
    });
    await killSessionShellJob("s1", "job-1", { owner: "shared" });
    assert.equal(
      calls[0].url,
      "/api/v1/sessions/s1/shell-jobs?status=running&owner=participant%3Aalice",
    );
    assert.equal(
      calls[1].url,
      "/api/v1/sessions/s1/shell-jobs/job-1/output?offset=0&limit=4&owner=participant%3Aalice",
    );
    assert.equal(calls[2].url, "/api/v1/sessions/s1/shell-jobs/job-1/kill?owner=shared");
    assert.equal(calls[2].options.method, "POST");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("turn lifecycle resolves status/finish_reason/error_code with complete default", () => {
  assert.deepEqual(resolveTurnLifecycle({}), {
    status: "complete",
    finishReason: null,
    errorCode: null,
  });
  assert.deepEqual(
    resolveTurnLifecycle({
      status: "partial",
      finish_reason: "max_output",
      error_code: "token_limit",
    }),
    { status: "partial", finishReason: "max_output", errorCode: "token_limit" },
  );
  assert.deepEqual(
    resolveTurnLifecycle({
      turn: { status: "failed", finish_reason: "error", error_code: "boom" },
    }),
    { status: "failed", finishReason: "error", errorCode: "boom" },
  );
  assert.deepEqual(
    resolveTurnLifecycle({
      turn: { status: "interrupted" },
      status: "complete",
      finish_reason: "interrupted",
    }),
    { status: "interrupted", finishReason: "interrupted", errorCode: null },
  );
  assert.equal(normalizeTurnStatus("bogus"), "complete");
  assert.equal(normalizeTurnStatus(undefined), "complete");
});

test("mapStreamEvent preserves turn lifecycle on message.start/done", () => {
  const start = mapStreamEvent("message.start", {
    type: "message.start",
    turn: { id: "t1", status: "complete", finish_reason: "stop" },
  });
  assert.equal(start.type, "user");
  assert.equal(start.status, "complete");
  assert.equal(start.finish_reason, "stop");

  const done = mapStreamEvent("message.done", {
    type: "message.done",
    turn: { id: "t2", status: "partial" },
    frame_id: "f",
    finish_reason: "max_output",
    error_code: "limit",
  });
  assert.equal(done.type, "done");
  assert.equal(done.status, "partial");
  assert.equal(done.finish_reason, "max_output");
  assert.equal(done.error_code, "limit");
});


test("tool_max_result_tokens parser supports 4000/off/empty/default", () => {
  assert.equal(parseToolMaxResultTokens("4000"), 4000);
  assert.equal(parseToolMaxResultTokens(" 128 "), 128);
  assert.equal(parseToolMaxResultTokens(""), null);
  assert.equal(parseToolMaxResultTokens("off"), null);
  assert.equal(parseToolMaxResultTokens("NULL"), null);
  assert.throws(() => parseToolMaxResultTokens("0"), /positive integer/);
  assert.throws(() => parseToolMaxResultTokens("abc"), /positive integer/);
});


test("notes helpers normalize notes and visibility/errors", () => {
  const notes = normalizeNotes({
    notes: [
      {
        id: "n1",
        author: "user",
        owner: "shared",
        visibility: "shared",
        text: "a",
        supersedes: null,
      },
      { id: "n1", text: "b" },
      { note_id: "n2", author: "agent", owner: "participant:alice", visibility: "participant" },
    ],
  });
  assert.equal(notes.length, 2);
  assert.equal(notes[0].text, "b");
  assert.equal(noteVisibilityLabel(notes[0]), "shared");
  assert.equal(noteVisibilityLabel(notes[1]), "participant");
  assert.equal(noteVisibilityLabel({ owner: "participant:bob" }), "participant");
  assert.match(noteErrorMessage({ status: 400 }, "Note"), /400/);
  assert.match(noteErrorMessage({ status: 409 }, "Note"), /409/);
  assert.match(noteErrorMessage({ status: 404 }, "Note"), /404/);
  assert.match(noteErrorMessage({ status: 403 }, "Note"), /403/);
});

test("notes API client lists, creates, updates and revises", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(
      JSON.stringify({ id: "note-1", note_id: "note-1", text: "note" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const listed = await listSessionNotes("s1", { owner: "participant:alice", activeOnly: false });
    assert.equal(listed.id, "note-1");
    await createSessionNote("s1", { text: "create", author: "agent", owner: "shared" });
    await updateSessionNote("s1", "note-1", { text: "edit", owner: "shared" });
    await reviseSessionNote("s1", "note-1", {
      text: "revise",
      author: "user",
      owner: "shared",
    });
    assert.equal(
      calls[0].url,
      "/api/v1/sessions/s1/notes?owner=participant%3Aalice&active_only=0",
    );
    assert.equal(calls[1].url, "/api/v1/sessions/s1/notes");
    assert.equal(calls[1].options.method, "POST");
    assert.equal(JSON.parse(calls[1].options.body).author, "agent");
    assert.equal(calls[2].url, "/api/v1/sessions/s1/notes/note-1?owner=shared");
    assert.equal(calls[2].options.method, "PATCH");
    assert.equal(JSON.parse(calls[2].options.body).text, "edit");
    assert.equal(calls[3].url, "/api/v1/sessions/s1/notes/note-1/revise?owner=shared");
    assert.equal(calls[3].options.method, "POST");
    assert.equal(JSON.parse(calls[3].options.body).author, "user");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("archive catalog helpers normalize cards and errors", () => {
  const cards = normalizeArchives({
    archives: [
      {
        archive_id: "arc-1",
        title: "Alpha",
        primary_type_id: "hellen.session",
        status: "active",
        owner: "alice",
        tags: ["a"],
        favorite: true,
        object_count: 3,
        storage_bytes: 2048,
        updated_at: "2026-01-01T00:00:00Z",
        rev: 2,
      },
      { archive_id: "arc-1", title: "Alpha 2", rev: 3 },
      { card: { archive_id: "arc-2", title: "Beta", type_id: "acme.notes" } },
    ],
  });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, "Alpha 2");
  assert.equal(cards[0].rev, 3);
  const wrapped = normalizeArchives({ card: { archive_id: "arc-2", title: "Beta", type_id: "acme.notes" } });
  assert.equal(wrapped[0].primary_type_id, "acme.notes");
  assert.match(archiveErrorMessage({ status: 409 }, "Архив"), /409/);
  assert.match(archiveErrorMessage({ status: 404 }, "Архив"), /404/);
  assert.match(archiveErrorMessage({ status: 403 }, "Архив"), /403/);
  assert.match(archiveErrorMessage({ status: 409, code: "reference_in_use" }, "Архив"), /reference_in_use/);
  assert.match(archiveErrorMessage({ status: 409, code: "entity_conflict" }, "Архив"), /entity_conflict/);
  assert.match(archiveErrorMessage({ status: 409, code: "archive_empty" }, "Архив"), /archive_empty/);
  assert.match(archiveErrorMessage({ status: 409, code: "archive_conflict" }, "Архив"), /409/);
  assert.match(archiveErrorMessage({ status: 409, code: "embedding_missing" }, "Архив"), /embedding_missing/);
  assert.match(archiveErrorMessage({ status: 409, code: "model_mismatch" }, "Архив"), /model_mismatch/);
  assert.match(archiveErrorMessage({ status: 409, code: "archive_not_empty" }, "Архив"), /archive_not_empty/);
  assert.match(archiveErrorMessage({ status: 400, code: "archive_bundle_error" }, "Архив"), /archive_bundle_error/);
  assert.match(archiveErrorMessage({ status: 413 }, "Архив"), /413/);
  assert.match(archiveErrorMessage({ status: 405 }, "Архив"), /405/);
  assert.match(archiveErrorMessage({ status: 403 }, "Архив"), /403/);
  const queryItems = normalizeQueryItems({
    items: [
      {
        id: "e-1",
        archive_id: "arc-1",
        kind: "hellen.session",
        object_ref: "hellen://archive/arc-1/entity/e-1",
        score: 0.5,
      },
      { archive_id: "arc-1" },
    ],
  });
  assert.equal(queryItems.length, 1);
  assert.equal(queryItems[0].id, "e-1");
  assert.equal(queryItems[0].archive_id, "arc-1");
  assert.equal(queryItems[0].score, 0.5);
  const hits = normalizeSimilarHits({
    hits: [
      { id: "e-2", archive_id: "arc-1", score: 0.8 },
      { id: "e-3", archive_id: "arc-1", score: "bad" },
      { archive_id: "arc-1" },
    ],
  });
  assert.deepEqual(hits, [
    { id: "e-2", archive_id: "arc-1", score: 0.8 },
    { id: "e-3", archive_id: "arc-1", score: null },
  ]);
  assert.match(archiveErrorMessage({ status: 404, code: "entity_not_found" }, "Архив"), /404/);
  assert.match(archiveErrorMessage({ status: 503 }, "Архив"), /503/);
  assert.equal(formatBytes(1024), "1.0 KiB");
  assert.equal(formatBytes(10), "10 B");
});

test("archives API client list/get/create/update/delete/restore/stats", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ archive_id: "arc-1", rev: 1 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await listArchives({
      owner: "alice",
      status: "archived",
      favorite: "true",
      title: "alpha",
      sort_by: "title",
      order: "asc",
      limit: 10,
      offset: 20,
    });
    await getArchive("arc-1");
    await createArchive({ archive_id: "arc-1", title: "Alpha", primary_type_id: "hellen.session" });
    await updateArchive("arc-1", { expected_rev: 1, title: "New" });
    await deleteArchive("arc-1", 2);
    await restoreArchive("arc-1", 3);
    await updateArchiveStats("arc-1", { expected_rev: 4, object_count: 5 });
    await listArchiveEntities("arc-1", {
      kind: "session",
      q: "needle",
      includeDeleted: true,
      limit: 10,
      offset: 20,
    });
    await restoreArchiveEntity("arc-1", "entity-1", 5);
    await deleteArchiveEntity("arc-1", "entity-2", 6);
    await refreshArchiveStats("arc-1", 7);
    await similarArchiveEntities("arc-1", "entity-1", { k: 10, excludeSource: true });
    await exportArchive("arc-1");
    await importArchive({ format: "hellen.archive.bundle", entities: [] }, "arc-2");
    await getEntityGraph("arc-1", "entity-1");
    await queryArchives({
      archives: ["arc-1", "arc-other"],
      kind: "session",
      q: "needle",
      includeDeleted: true,
      limit: 10,
      offset: 0,
    });
    assert.equal(
      calls[0].url,
      "/api/v1/archives?owner=alice&status=archived&favorite=true&title=alpha&sort_by=title&order=asc&limit=10&offset=20",
    );
    assert.equal(calls[1].url, "/api/v1/archives/arc-1");
    assert.equal(calls[2].url, "/api/v1/archives");
    assert.equal(calls[2].options.method, "POST");
    assert.equal(calls[3].url, "/api/v1/archives/arc-1");
    assert.equal(calls[3].options.method, "PATCH");
    assert.equal(JSON.parse(calls[3].options.body).expected_rev, 1);
    assert.equal(calls[4].url, "/api/v1/archives/arc-1");
    assert.equal(calls[4].options.method, "DELETE");
    assert.equal(JSON.parse(calls[4].options.body).expected_rev, 2);
    assert.equal(calls[5].url, "/api/v1/archives/arc-1/restore");
    assert.equal(calls[5].options.method, "POST");
    assert.equal(JSON.parse(calls[5].options.body).expected_rev, 3);
    assert.equal(calls[6].url, "/api/v1/archives/arc-1/stats");
    assert.equal(calls[6].options.method, "PATCH");
    assert.equal(JSON.parse(calls[6].options.body).object_count, 5);
    assert.equal(
      calls[7].url,
      "/api/v1/archives/arc-1/entities?kind=session&q=needle&include_deleted=true&limit=10&offset=20",
    );
    assert.equal(
      calls[8].url,
      "/api/v1/archives/arc-1/entities/entity-1/restore",
    );
    assert.equal(calls[8].options.method, "POST");
    assert.equal(JSON.parse(calls[8].options.body).expected_rev, 5);
    assert.equal(calls[9].url, "/api/v1/archives/arc-1/entities/entity-2");
    assert.equal(calls[9].options.method, "DELETE");
    assert.equal(JSON.parse(calls[9].options.body).expected_rev, 6);
    assert.equal(calls[10].url, "/api/v1/archives/arc-1/stats/refresh");
    assert.equal(calls[10].options.method, "POST");
    assert.equal(JSON.parse(calls[10].options.body).expected_rev, 7);
    assert.equal(calls[11].url, "/api/v1/archives/arc-1/similar");
    assert.equal(calls[11].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[11].options.body), {
      entity_id: "entity-1",
      k: 10,
      exclude_source: true,
    });
    assert.equal(calls[12].url, "/api/v1/archives/arc-1/export");
    assert.equal(calls[12].options.method, "GET");
    assert.equal(calls[13].url, "/api/v1/archives/import");
    assert.equal(calls[13].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[13].options.body), {
      bundle: { format: "hellen.archive.bundle", entities: [] },
      target_archive_id: "arc-2",
    });
    assert.equal(calls[14].url, "/api/v1/archives/arc-1/entities/entity-1/graph");
    assert.equal(calls[14].options.method, "GET");
    assert.equal(calls[15].url, "/api/v1/query");
    assert.equal(calls[15].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[15].options.body), {
      archives: ["arc-1", "arc-other"],
      kind: "session",
      q: "needle",
      include_deleted: true,
      limit: 10,
      offset: 0,
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("workspace helpers handle entries, paths and errors", () => {
  const entries = normalizeWorkspaceEntries({
    entries: [
      { name: "notes.txt", type: "file", size: 12, readable: true },
      { name: "subdir", type: "dir", size: null, readable: true },
      { name: "escape.txt", type: "symlink", size: null, readable: false },
      { name: "bad", type: "other", size: -1, readable: 0 },
      null,
    ],
  });
  assert.equal(entries.length, 4);
  assert.equal(entries[2].type, "symlink");
  assert.equal(entries[2].readable, false);
  assert.equal(entries[3].size, null);
  assert.equal(workspaceEntryPath(".", "notes.txt"), "notes.txt");
  assert.equal(workspaceEntryPath("subdir", "nested.txt"), "subdir/nested.txt");
  assert.equal(parentWorkspacePath("subdir/nested.txt"), "subdir");
  assert.equal(parentWorkspacePath("subdir"), ".");
  assert.equal(parentWorkspacePath("."), ".");
  assert.match(workspaceErrorMessage({ status: 400 }, "Workspace"), /400/);
  assert.match(workspaceErrorMessage({ status: 403 }, "Workspace"), /403/);
  assert.match(workspaceErrorMessage({ status: 404 }, "Workspace"), /404/);
  assert.match(workspaceErrorMessage({ status: 413 }, "Workspace"), /413/);
  assert.match(workspaceErrorMessage({ status: 415 }, "Workspace"), /415/);
  assert.match(workspaceErrorMessage({ status: 503 }, "Workspace"), /503/);
  assert.match(workspaceErrorMessage({ status: 409, code: "sha256_conflict" }, "Workspace"), /sha256_conflict/);
  assert.match(workspaceErrorMessage({ status: 409, code: "destination_exists" }, "Workspace"), /destination_exists/);
  assert.match(workspaceErrorMessage({ status: 405 }, "Workspace"), /405/);
});

test("workspace API client lists and reads session workspace", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ session_id: "s-1", root: "/work", path: "subdir" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await listWorkspace("s-1", "");
    await listWorkspace("s-1", "subdir");
    await readWorkspaceFile("s-1", "subdir/nested file.txt");
    await writeWorkspaceFile("s-1", "subdir/nested file.txt", "new text", "a".repeat(64));
    await deleteWorkspaceFile("s-1", "old.txt");
    await moveWorkspaceFile("s-1", "old.txt", "new.txt");
    assert.equal(calls[0].url, "/api/v1/sessions/s-1/workspace");
    assert.equal(calls[1].url, "/api/v1/sessions/s-1/workspace?path=subdir");
    assert.equal(
      calls[2].url,
      "/api/v1/sessions/s-1/workspace/file?path=subdir%2Fnested+file.txt",
    );
    assert.equal(calls[0].options.method, "GET");
    assert.equal(calls[3].url, "/api/v1/sessions/s-1/workspace/file?path=subdir%2Fnested+file.txt");
    assert.equal(calls[3].options.method, "PUT");
    const writeBody = JSON.parse(calls[3].options.body);
    assert.equal(writeBody.content, "new text");
    assert.equal(writeBody.expected_sha256, "a".repeat(64));
    assert.equal(calls[4].url, "/api/v1/sessions/s-1/workspace/file?path=old.txt");
    assert.equal(calls[4].options.method, "DELETE");
    assert.equal(calls[5].url, "/api/v1/sessions/s-1/workspace/move");
    assert.equal(calls[5].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[5].options.body), {
      source_path: "old.txt",
      destination_path: "new.txt",
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
});
