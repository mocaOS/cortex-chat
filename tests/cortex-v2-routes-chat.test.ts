import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";

// =============================================================================
// Cortex v2 chat-surface routes — behavioral gates.
//
// The allowlisted `/api/proxy` routes, the non-streaming `/api/ask`, the
// streaming `/api/ask/stream` engine wiring and the public `/api/health`
// probe are all exercised against MOCKED Cortex v2 `/v1/*` endpoints and a
// real (throwaway, migrated) SQLite database — same harness style as
// tests/sqlite-contracts.test.ts. Auth is injected through the routes'
// exported entry points (`proxyRoute`, `handleAskStream`) with a real
// users/groups/api_keys fixture, so group-key lookup, collection scope
// enforcement and usage accounting run for real.
// =============================================================================

const WORK_DIR = mkdtempSync(join(tmpdir(), "cortex-chat-v2-routes-"));
const DB_PATH = join(WORK_DIR, "routes.db");
const MIGRATIONS_FOLDER = resolve(process.cwd(), "src/lib/db/migrations");
const APP_KEY = Buffer.alloc(32, 7).toString("base64");

// Set BEFORE any module opens the database: the db client resolves
// DATABASE_PATH lazily on first use (inside `before()` below), and the routes
// resolve the backend URL per request.
process.env.DATABASE_PATH = DB_PATH;
process.env.APP_ENCRYPTION_KEY = APP_KEY;
process.env.CORTEX_API_URL = "http://cortex.test";
delete process.env.DEMO_MODE;

import { db } from "@/lib/db/client";
import {
  appSettings,
  users,
  groups,
  apiKeys,
  sessions,
  usageEvents,
} from "@/lib/db/schema";
import { encryptSecret } from "@/lib/auth/crypto";
import {
  proxyRoute,
  isProxyAllowed,
  handleAskStream,
  collectionAllowed,
  isWriterConfigured,
} from "@/lib/backend/chat-routes";
import { GET as healthGET } from "@/app/api/health/route";

const GROUP_KEY = "cortex_group_read_key";
const USER_ID = "fx-user";
const GROUP_ID = "fx-group";

type FixtureUser = typeof users.$inferSelect;
interface AuthContext {
  session: typeof sessions.$inferSelect;
  user: FixtureUser;
}

let ctx: AuthContext;

interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

let calls: RecordedCall[] = [];
type Handler = (call: RecordedCall) => Response | Promise<Response>;
let handler: Handler;
const realFetch = globalThis.fetch;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function sse(frames: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(frame));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } }
  );
}

function parseBody(init?: RequestInit): unknown {
  if (typeof init?.body !== "string") return undefined;
  try {
    return JSON.parse(init.body);
  } catch {
    return init.body;
  }
}

function unexpected(call: RecordedCall): Response {
  throw new Error(`unexpected fetch: ${call.method} ${call.url}`);
}

function callsTo(fragment: string): RecordedCall[] {
  return calls.filter((call) => call.url.includes(fragment));
}

before(() => {
  // Apply the repository's real migration journal to the throwaway DB.
  const bootstrap = new Database(DB_PATH);
  bootstrap.pragma("journal_mode = WAL");
  bootstrap.pragma("foreign_keys = ON");
  migrate(drizzle(bootstrap), { migrationsFolder: MIGRATIONS_FOLDER });
  bootstrap.close();

  db.insert(apiKeys)
    .values({
      id: "fx-key",
      backendKeyId: "bk_fx",
      encryptedValue: encryptSecret(GROUP_KEY),
      permission: "read",
      collectionIds: JSON.stringify(["scope:team-docs"]),
    })
    .run();
  db.insert(groups)
    .values({ id: GROUP_ID, name: "Fixture Group", chatKeyId: "fx-key" })
    .run();
  db.insert(users)
    .values({
      id: USER_ID,
      email: "fixture@example.invalid",
      passwordHash: "x",
      username: "Fixture",
      groupId: GROUP_ID,
    })
    .run();
  const session = {
    token: "fx-session-token",
    userId: USER_ID,
    ip: "",
    userAgent: "",
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  };
  db.insert(sessions).values(session).run();
  const user = db.select().from(users).where(eq(users.id, USER_ID)).get()!;
  ctx = { session, user };
});

after(() => {
  globalThis.fetch = realFetch;
  try {
    rmSync(WORK_DIR, { recursive: true, force: true });
  } catch {
    // best-effort cleanup
  }
});

beforeEach(() => {
  calls = [];
  handler = unexpected;
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_MODEL;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: parseBody(init),
    };
    calls.push(call);
    return handler(call);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function proxy(
  method: string,
  path: string,
  options: { body?: unknown; requestId?: string } = {}
): Promise<Response> {
  return proxyRoute({
    ctx,
    method,
    url: `http://app.test/api/proxy${path}`,
    requestId: options.requestId ?? "req-fixture",
    bodyText:
      options.body === undefined ? null : JSON.stringify(options.body),
  });
}

// ---------------------------------------------------------------------------
// Allowlist boundary
// ---------------------------------------------------------------------------

test("proxy allowlist: the chat surface is allowed, everything else (incl. /file) is 404 without touching Cortex", async () => {
  assert.equal(isProxyAllowed("GET", "/api/collections"), true);
  assert.equal(isProxyAllowed("GET", "/api/features"), true);
  assert.equal(isProxyAllowed("GET", "/api/tasks/task_1"), true);
  assert.equal(isProxyAllowed("GET", "/api/documents/ev_1/content"), true);
  assert.equal(isProxyAllowed("GET", "/api/evidence/ev_1"), true);
  assert.equal(isProxyAllowed("POST", "/api/ask"), true);
  // Boundaries: right path/wrong method, admin surfaces, and the /file alias.
  assert.equal(isProxyAllowed("POST", "/api/collections"), false);
  assert.equal(isProxyAllowed("GET", "/api/file"), false);
  assert.equal(isProxyAllowed("GET", "/api/documents"), false);
  assert.equal(isProxyAllowed("POST", "/api/search"), false);
  assert.equal(isProxyAllowed("DELETE", "/api/documents/ev_1/content"), false);

  for (const [method, path] of [
    ["GET", "/api/file"],
    ["POST", "/api/search"],
    ["GET", "/api/admin/keys"],
  ] as const) {
    const res = await proxy(method, path, { body: method === "POST" ? {} : undefined });
    assert.equal(res.status, 404, `${method} ${path} must stay outside the proxy`);
  }
  assert.equal(calls.length, 0, "rejected paths must never reach Cortex");
});

test("proxy without a group chat key returns 403", async () => {
  const user = db.select().from(users).where(eq(users.id, USER_ID)).get()!;
  const res = await proxyRoute({
    ctx: { session: ctx.session, user: { ...user, groupId: null } },
    method: "GET",
    url: "http://app.test/api/proxy/api/collections",
    requestId: "req-nokey",
  });
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------------------
// GET /api/collections, /api/features, /api/tasks/:id
// ---------------------------------------------------------------------------

test("GET /api/collections maps /v1/scopes/stats under the group key and filters by the collection allowlist", async () => {
  handler = (call) => {
    assert.match(call.url, /\/v1\/scopes\/stats$/);
    assert.equal(call.headers.get("x-api-key"), GROUP_KEY);
    return json({
      scopes: [
        { id: "scope:team-docs", name: "Team Docs", counts: { evidence: 3 } },
        { id: "scope:other", name: "Other", counts: { evidence: 9 } },
      ],
    });
  };
  const res = await proxy("GET", "/api/collections");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-request-id"), "req-fixture");
  const body = (await res.json()) as { collections: { id: string; document_count: number }[] };
  // Shaped for src/lib/api.ts fetchCollections (`data.collections || []`).
  assert.deepEqual(
    body.collections.map((c) => c.id),
    ["scope:team-docs"]
  );
  assert.equal(body.collections[0].document_count, 3);
  assert.equal(calls.length, 1);
});

test("GET /api/features reports the v2 crawl capability without a Cortex round-trip", async () => {
  const res = await proxy("GET", "/api/features");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    enable_web_crawl: true,
    cortex_version: 2,
    features: { web_crawl: true },
  });
  assert.equal(calls.length, 0);
});

test("GET /api/tasks/:id polls /v1/enrich/status and returns only the normalized polling contract", async () => {
  handler = (call) => {
    assert.match(call.url, /\/v1\/enrich\/status\?jobId=enrich_42$/);
    assert.equal(call.headers.get("x-api-key"), GROUP_KEY);
    return json({
      jobId: "enrich_42",
      status: "running",
      progress: { phase: "entities", total: 10, processed: 4 },
    });
  };
  const res = await proxy("GET", "/api/tasks/enrich_42");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    id: "enrich_42",
    status: "running",
    progress_percent: 40,
    message: "entities",
    result: { imported: 4, failed: 0, total: 10 },
    error: null,
  });
});

test("GET /api/tasks/:id maps a daemon 404 cleanly", async () => {
  handler = () => json({ error: "job not found" }, 404);
  const res = await proxy("GET", "/api/tasks/ingest_missing");
  assert.equal(res.status, 404);
});

// ---------------------------------------------------------------------------
// GET /api/documents/:id/content (+ /api/evidence/:id)
// ---------------------------------------------------------------------------

const EVIDENCE_ITEMS = [
  {
    id: "ev_b",
    sourceUri: "upload://docs/guide.md",
    content: "Install > Setup\n\nSecond chunk body.",
    metadata: { filename: "guide.md", chunkIndex: 1 },
  },
  {
    id: "ev_a",
    sourceUri: "upload://docs/guide.md",
    content: "Install > Setup\n\nFirst chunk body.",
    metadata: { filename: "guide.md", chunkIndex: 0 },
  },
];

test("GET /api/documents/:id/content assembles the whole source from /v1/evidence/:id + /v1/evidence/by-source", async () => {
  handler = (call) => {
    if (call.url.includes("/v1/evidence/by-source")) {
      const url = new URL(call.url);
      assert.equal(url.searchParams.get("sourceUri"), "upload://docs/guide.md");
      assert.equal(call.headers.get("x-api-key"), GROUP_KEY);
      return json({ items: EVIDENCE_ITEMS });
    }
    assert.match(call.url, /\/v1\/evidence\/ev_b$/);
    return json({ evidence: EVIDENCE_ITEMS[0] });
  };
  // Encoded evidence id: the proxy decodes before resolving the anchor.
  const res = await proxy("GET", "/api/documents/ev_b/content");
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    id: string;
    filename: string;
    sourceUri: string;
    chunks: { id: string; content: string; chunk_index: number }[];
  };
  assert.equal(body.id, "ev_b");
  assert.equal(body.filename, "guide.md");
  assert.equal(body.sourceUri, "upload://docs/guide.md");
  assert.deepEqual(
    body.chunks.map((c) => [c.id, c.chunk_index, c.content]),
    [
      ["ev_a", 0, "First chunk body."],
      ["ev_b", 1, "Second chunk body."],
    ]
  );
});

test("GET /api/documents/:id/content resolves upload:// source URIs straight from by-source", async () => {
  handler = (call) => {
    assert.match(call.url, /\/v1\/evidence\/by-source\?/);
    const url = new URL(call.url);
    assert.equal(url.searchParams.get("sourceUri"), "upload://docs/guide.md");
    return json({ items: EVIDENCE_ITEMS });
  };
  const encoded = encodeURIComponent("upload://docs/guide.md");
  const res = await proxy("GET", `/api/documents/${encoded}/content`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { chunks: unknown[] };
  assert.equal(body.chunks.length, 2);
  assert.equal(callsTo("/v1/evidence/ev_").length, 0, "a URI is not an evidence id");
});

test("GET /api/evidence/:id is an allowlisted alias for the same assembly", async () => {
  handler = (call) => {
    if (call.url.includes("/v1/evidence/by-source")) return json({ items: EVIDENCE_ITEMS });
    return json({ evidence: EVIDENCE_ITEMS[0] });
  };
  const res = await proxy("GET", "/api/evidence/ev_b");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { id: string; chunks: unknown[] };
  assert.equal(body.id, "ev_b");
  assert.equal(body.chunks.length, 2);
});

test("document reads enforce an optional ?scope=/?collection_id= against the group allowlist", async () => {
  handler = (call) => {
    if (call.url.includes("/v1/evidence/by-source")) {
      const url = new URL(call.url);
      assert.equal(url.searchParams.get("sourceUri"), "upload://docs/guide.md");
      assert.equal(url.searchParams.get("scope"), "scope:team-docs");
      return json({ items: EVIDENCE_ITEMS });
    }
    return json({ evidence: EVIDENCE_ITEMS[0] });
  };
  // Bare id in the query string is normalized before it reaches the daemon.
  const allowed = await proxy(
    "GET",
    "/api/documents/ev_b/content?collection_id=team-docs"
  );
  assert.equal(allowed.status, 200);

  const before = calls.length;
  const blocked = await proxy(
    "GET",
    "/api/evidence/ev_b?scope=scope:someone-elses-docs"
  );
  assert.equal(blocked.status, 403);
  assert.equal(calls.length, before, "an off-scope read never reaches Cortex");
});

test("malformed percent-encoding in a document/task id is a 400, never a 502", async () => {
  const document = await proxy("GET", "/api/documents/ev%ZZ/content");
  assert.equal(document.status, 400);
  assert.deepEqual(await document.json(), {
    error: "Invalid document or task identifier",
  });
  const task = await proxy("GET", "/api/tasks/enrich%ZZ");
  assert.equal(task.status, 400);
  assert.deepEqual(await task.json(), {
    error: "Invalid document or task identifier",
  });
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------------------
// POST /api/ask (non-streaming)
// ---------------------------------------------------------------------------

const RECALL_ITEMS = [
  {
    id: "ev_1",
    content: "The launch plan covers onboarding and a staged rollout.",
    sourceUri: "upload://docs/plan.md",
    metadata: { filename: "plan.md", chunkIndex: 0 },
  },
];

test("POST /api/ask strips chat-local ids, enforces scope, logs usage and answers through the v2 engine", async () => {
  handler = (call) => {
    if (call.url.includes("/v1/recall")) {
      assert.equal(call.headers.get("x-api-key"), GROUP_KEY);
      const body = call.body as Record<string, unknown>;
      assert.equal(body.query, "When do we launch?");
      assert.equal(body.scopeId, "scope:team-docs");
      assert.equal(body.k, 8);
      // Chat-local identifiers never leave this app.
      assert.equal("session_id" in body, false);
      assert.equal("assistant_id" in body, false);
      assert.equal("project_id" in body, false);
      return json({ status: "ok", items: RECALL_ITEMS });
    }
    assert.match(call.url, /\/chat\/completions$/);
    assert.equal(call.headers.get("authorization"), "Bearer llm-fixture-key");
    const body = call.body as { messages: { role: string; content: string }[] };
    const last = body.messages[body.messages.length - 1];
    assert.match(last.content, /When do we launch\?/);
    assert.match(last.content, /launch plan covers onboarding/);
    return json({
      choices: [
        { message: { content: "In Q3, per the launch plan." }, finish_reason: "stop" },
      ],
    });
  };
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  process.env.LLM_API_KEY = "llm-fixture-key";

  const before = db.select().from(usageEvents).all().length;
  const res = await proxy("POST", "/api/ask", {
    body: {
      question: "When do we launch?",
      collection_id: "team-docs", // bare form must match the stored scope: id
      session_id: "chat-session-local",
      assistant_id: "asst-local",
      project_id: "project-local",
      conversation_history: [
        { role: "user", content: "earlier question" },
        { role: "assistant", content: "earlier answer" },
      ],
    },
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    answer: string;
    sources: { document_id: string; chunk_id: string }[];
    refused: boolean;
    truncated: boolean;
    finish_reason: string;
  };
  assert.equal(body.answer, "In Q3, per the launch plan.");
  assert.equal(body.sources.length, 1);
  assert.equal(body.sources[0].document_id, "ev_1");
  assert.equal(body.refused, false);
  assert.equal(body.truncated, false);
  assert.equal(body.finish_reason, "stop");

  const logged = db.select().from(usageEvents).all();
  assert.equal(logged.length, before + 1);
  const latest = logged[logged.length - 1];
  assert.equal(latest.kind, "message");
  assert.equal(latest.collectionId, "team-docs");
  assert.match(latest.metadata, /"path":"\/api\/ask"/);
});

test("POST /api/ask rejects an off-scope collection with 403 before any Cortex call", async () => {
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  process.env.LLM_API_KEY = "llm-fixture-key";
  const res = await proxy("POST", "/api/ask", {
    body: { question: "q", collection_id: "scope:someone-elses-docs" },
  });
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test("POST /api/ask with an unconfigured writer returns an actionable 503", async () => {
  const res = await proxy("POST", "/api/ask", {
    body: { question: "q" },
  });
  assert.equal(res.status, 503);
  const body = (await res.json()) as { error: string };
  assert.match(body.error, /LLM_API_KEY is not configured/);
});

test("POST /api/ask maps daemon rate limits to 429 + Retry-After and passes 403 through", async () => {
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  process.env.LLM_API_KEY = "llm-fixture-key";
  handler = () => json({ error: "rate limited", code: "rate_limited" }, 429);
  const limited = await proxy("POST", "/api/ask", { body: { question: "q" } });
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("retry-after"));
  assert.equal(limited.headers.get("x-request-id"), "req-fixture");

  handler = () => json({ error: "scope forbidden", code: "scope.forbidden" }, 403);
  const forbidden = await proxy("POST", "/api/ask", { body: { question: "q" } });
  assert.equal(forbidden.status, 403);
});

test("POST /api/ask forwards the daemon's own Retry-After on 429 (per-minute fallback only when absent)", async () => {
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  process.env.LLM_API_KEY = "llm-fixture-key";
  handler = () =>
    json({ error: "rate limited", code: "rate_limited" }, 429, {
      "Retry-After": "17",
    });
  const withHeader = await proxy("POST", "/api/ask", { body: { question: "q" } });
  assert.equal(withHeader.status, 429);
  assert.equal(withHeader.headers.get("retry-after"), "17");

  handler = () => json({ error: "rate limited" }, 429);
  const withoutHeader = await proxy("POST", "/api/ask", {
    body: { question: "q" },
  });
  assert.equal(withoutHeader.status, 429);
  assert.equal(withoutHeader.headers.get("retry-after"), "60");
});

test("POST /api/ask validates collection_id type and question bounds", async () => {
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  process.env.LLM_API_KEY = "llm-fixture-key";
  const cases: unknown[] = [
    { question: "q", collection_id: 5 },
    { question: "q", collection_id: { id: "team-docs" } },
    { question: "   " },
    { question: "x".repeat(20_001) },
    { collection_id: "team-docs" },
  ];
  for (const body of cases) {
    const res = await proxy("POST", "/api/ask", { body });
    assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body).slice(0, 60)}`);
  }
  assert.equal(calls.length, 0, "invalid payloads never reach Cortex");
});

// ---------------------------------------------------------------------------
// POST /api/ask/stream — v2 engine wiring
// ---------------------------------------------------------------------------

function streamRequest(body: unknown, requestId = "req-stream") {
  return handleAskStream({
    ctx,
    bodyText: typeof body === "string" ? body : JSON.stringify(body),
    requestId,
    signal: new AbortController().signal,
  });
}

test("POST /api/ask/stream streams the v2 engine's frames and never forwards chat-local ids", async () => {
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  process.env.LLM_API_KEY = "llm-fixture-key";
  handler = (call) => {
    if (call.url.includes("/v1/recall")) {
      assert.equal(call.headers.get("x-api-key"), GROUP_KEY);
      assert.equal(call.headers.get("x-request-id"), "req-stream");
      const body = call.body as Record<string, unknown>;
      assert.equal(body.query, "When do we launch?");
      assert.equal(body.scopeId, "scope:team-docs");
      assert.equal("session_id" in body, false);
      return json({ status: "ok", items: RECALL_ITEMS });
    }
    assert.match(call.url, /\/chat\/completions$/);
    return sse([
      'data: {"choices":[{"delta":{"content":"In Q3"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":", per the plan."},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ]);
  };

  const res = await streamRequest({
    question: "When do we launch?",
    collection_id: "scope:team-docs",
    session_id: "chat-session-local",
    assistant_id: "asst-local",
    project_id: "project-local",
    use_agentic: false,
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/event-stream; charset=utf-8");
  assert.equal(res.headers.get("cache-control"), "no-cache, no-transform");
  assert.equal(res.headers.get("x-accel-buffering"), "no");
  assert.equal(res.headers.get("x-request-id"), "req-stream");

  const text = await res.text();
  const frames = text
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: "))
    .map((frame) => JSON.parse(frame.slice(6)));
  assert.deepEqual(frames[0], {
    status: { stage: "retrieving", message: "Searching the library…" },
  });
  const sources = frames.find((f) => f.sources);
  assert.equal(sources.sources.length, 1);
  assert.equal(sources.sources[0].document_id, "ev_1");
  assert.ok(frames.find((f) => f.retrieval_stats));
  const content = frames
    .filter((f) => typeof f.content === "string")
    .map((f) => f.content)
    .join("");
  assert.equal(content, "In Q3, per the plan.");
  const done = frames.find((f) => f.done);
  assert.deepEqual(done, {
    done: true,
    refused: false,
    truncated: false,
    finish_reason: "stop",
  });
  // No v1 passthrough request was made.
  assert.equal(callsTo("/api/ask").length, 0);
});

test("POST /api/ask/stream injects the analytics template into the writer message, never the client", async () => {
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  process.env.LLM_API_KEY = "llm-fixture-key";
  db.insert(appSettings)
    .values({ key: "cortexAnalyticsTemplate", value: "Analytics for $userName <$userEmail>" })
    .run();
  try {
    let writerMessages: { role: string; content: string }[] = [];
    handler = (call) => {
      if (call.url.includes("/v1/recall")) return json({ status: "ok", items: RECALL_ITEMS });
      assert.match(call.url, /\/chat\/completions$/);
      writerMessages = (call.body as { messages: { role: string; content: string }[] })
        .messages;
      return sse([
        'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
      ]);
    };
    const res = await streamRequest({ question: "When?" });
    const text = await res.text();
    assert.equal(text.includes("Analytics for"), false, "analytics block stays server-side");
    assert.equal(
      writerMessages[1].content,
      "Analytics for Fixture <fixture@example.invalid>"
    );
    assert.equal(writerMessages[1].role, "user");
  } finally {
    db.delete(appSettings).where(eq(appSettings.key, "cortexAnalyticsTemplate")).run();
  }
});

test("POST /api/ask/stream rejects an off-scope collection with 403", async () => {
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  process.env.LLM_API_KEY = "llm-fixture-key";
  const res = await streamRequest({ question: "q", collection_id: "scope:other" });
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test("POST /api/ask/stream with an unconfigured writer returns an actionable 503", async () => {
  const res = await streamRequest({ question: "q" });
  assert.equal(res.status, 503);
  const body = (await res.json()) as { error: string; detail: string };
  assert.match(body.error, /LLM_API_KEY is not configured/);
  assert.match(body.detail, /LLM_BASE_URL/);
});

test("POST /api/ask/stream rejects malformed bodies and missing auth", async () => {
  const malformed = await streamRequest("{not json");
  assert.equal(malformed.status, 400);
  const missingQuestion = await streamRequest({ question: "" });
  assert.equal(missingQuestion.status, 400);
  const unauthenticated = await handleAskStream({
    ctx: null,
    bodyText: JSON.stringify({ question: "q" }),
    requestId: "req-x",
    signal: new AbortController().signal,
  });
  assert.equal(unauthenticated.status, 401);
});

// ---------------------------------------------------------------------------
// Structural regression guards (the reviewer's F7/F1 fixes and the
// breadcrumb-safe source highlighting have no cheap behavioral harness:
// both live behind auth/cookies or React rendering).
// ---------------------------------------------------------------------------

test("structural: soul generation 503s on a missing writer model and researches via /v1/recall only", () => {
  const src = readFileSync(
    resolve(process.cwd(), "src/app/api/me/souls/generate/route.ts"),
    "utf8"
  );
  assert.ok(
    src.includes(
      '"Soul generation requires LLM_API_KEY (or a local LLM_BASE_URL)"'
    ),
    "the stale 500 must be the actionable 503 (reviewer F7)"
  );
  assert.ok(src.includes("status: 503"));
  assert.ok(!src.includes("status: 500"), "no stale 500 left for a missing writer");
  assert.ok(src.includes("recallCortex("), "research must ride /v1/recall");
  assert.ok(!src.includes("/api/search"), "the v1 search call must be gone");
  assert.ok(!src.includes("/api/ask/stream"), "the v1 ask passthrough must be gone");
});

test("structural: SourceModal percent-encodes the document id and falls back to the cited chunk id", () => {
  const src = readFileSync(
    resolve(process.cwd(), "src/components/SourceModal.tsx"),
    "utf8"
  );
  assert.ok(src.includes("encodeURIComponent(documentId)"));
  assert.ok(
    src.includes("c.id === source.chunk_id"),
    "highlighting must fall back to chunk identity after breadcrumb stripping"
  );
  assert.ok(
    src.includes("stripBreadcrumb("),
    "the passage's breadcrumb must be stripped before the body comparison"
  );
});

// ---------------------------------------------------------------------------
// Canonical helpers + route-export boundary
// ---------------------------------------------------------------------------

test("canonical helpers: one scope matcher (bare/scope:/wildcard) and one writer gate", () => {
  // Same rule the content routes use: an empty allowlist means all.
  assert.equal(collectionAllowed("team-docs", []), true);
  assert.equal(collectionAllowed("team-docs", ["scope:team-docs"]), true);
  assert.equal(collectionAllowed("scope:team-docs", ["team-docs"]), true);
  assert.equal(collectionAllowed("team-docs", ["*"]), true);
  assert.equal(collectionAllowed("other", ["scope:team-docs"]), false);
  // No collection named = the group key's own scope decides.
  assert.equal(collectionAllowed(null, ["scope:team-docs"]), true);

  // Venice (default endpoint) without a key is unconfigured; a keyless local
  // OpenAI-compatible router is configured.
  assert.equal(isWriterConfigured(), false);
  process.env.LLM_BASE_URL = "http://llm.test/v1";
  assert.equal(isWriterConfigured(), true);
});

test("X-Request-ID is echoed on every early exit in both handlers", async () => {
  const signal = new AbortController().signal;
  const earlyStream: { label: string; res: Response }[] = [];
  earlyStream.push({
    label: "stream 401",
    res: await handleAskStream({
      ctx: null,
      bodyText: "{}",
      requestId: "req-early",
      signal,
    }),
  });
  earlyStream.push({
    label: "stream 400 (bad json)",
    res: await streamRequest("{not json", "req-early"),
  });
  earlyStream.push({
    label: "stream 400 (bad payload)",
    res: await streamRequest({ question: "" }, "req-early"),
  });
  earlyStream.push({
    label: "stream 403 (off-scope)",
    res: await streamRequest(
      { question: "q", collection_id: "scope:other" },
      "req-early"
    ),
  });
  earlyStream.push({
    label: "stream 503 (no writer)",
    res: await streamRequest({ question: "q" }, "req-early"),
  });
  const url = "http://app.test/api/proxy";
  earlyStream.push({
    label: "proxy 401",
    res: await proxyRoute({
      ctx: null,
      method: "GET",
      url: `${url}/api/collections`,
      requestId: "req-early",
    }),
  });
  earlyStream.push({
    label: "proxy 404",
    res: await proxy("GET", "/api/file", { requestId: "req-early" }),
  });
  earlyStream.push({
    label: "proxy 400 (bad body)",
    res: await proxyRoute({
      ctx,
      method: "POST",
      url: `${url}/api/ask`,
      requestId: "req-early",
      bodyText: "{not json",
    }),
  });
  earlyStream.push({
    label: "proxy 503 (no writer)",
    res: await proxy("POST", "/api/ask", {
      body: { question: "q" },
      requestId: "req-early",
    }),
  });

  for (const { label, res } of earlyStream) {
    assert.ok(
      [400, 401, 403, 404, 503].includes(res.status),
      `${label} must be an early exit (got ${res.status})`
    );
    assert.equal(
      res.headers.get("x-request-id"),
      "req-early",
      `${label} must echo X-Request-ID`
    );
  }
  assert.equal(calls.length, 0, "early exits never reach Cortex");
});

function listRouteFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listRouteFiles(full);
    return entry.name === "route.ts" ? [full] : [];
  });
}

test("every src/app/api/**/route.ts exports only HTTP verbs + Next segment config", () => {
  // Next.js 16 route handlers may only export HTTP methods and route segment
  // config; helper exports belong in a `src/lib/**` module (Slice 2A review
  // blocker #1). This gate walks the whole API tree.
  const ALLOWED = new Set([
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "HEAD",
    "OPTIONS",
    "dynamic",
    "dynamicParams",
    "revalidate",
    "fetchCache",
    "runtime",
    "preferredRegion",
    "maxDuration",
    "experimental_ppr",
  ]);
  const root = resolve(process.cwd(), "src/app/api");
  const files = listRouteFiles(root);
  assert.ok(files.length >= 40, `expected the full API tree, found ${files.length}`);
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const rel = file.slice(process.cwd().length + 1);
    const named = [
      ...src.matchAll(
        /^export\s+(?:async\s+)?(?:const|let|var|function|class|interface|type|enum)\s+([A-Za-z0-9_$]+)/gm
      ),
    ].map((match) => match[1]);
    const grouped = [
      ...src.matchAll(/^export\s*\{([^}]*)\}/gm),
    ].flatMap((match) =>
      match[1]
        .split(",")
        .map((entry) => entry.trim().split(/\s+as\s+/).pop() ?? "")
        .filter(Boolean)
    );
    for (const name of [...named, ...grouped]) {
      assert.ok(ALLOWED.has(name), `${rel} exports non-route symbol "${name}"`);
    }
  }
});

// ---------------------------------------------------------------------------
// GET /api/health
// ---------------------------------------------------------------------------

async function health(query = ""): Promise<{
  status: number;
  body: {
    ok: boolean;
    db: string;
    cortex: { reachable: boolean; status: number | null; version: string | null; tier: string | null };
  };
}> {
  const res = await healthGET(new Request(`http://app.test/api/health${query}`));
  return { status: res.status, body: (await res.json()) as never };
}

test("GET /api/health reports db + Cortex readiness without leaking the daemon URL", async () => {
  handler = (call) => {
    assert.equal(call.url, "http://cortex.test/health");
    return json({ status: "ok", version: "2.4.0", capabilities: { tier: "D" } });
  };
  const healthy = await health();
  assert.equal(healthy.status, 200);
  assert.deepEqual(healthy.body, {
    ok: true,
    db: "ok",
    cortex: { reachable: true, status: 200, version: "2.4.0", tier: "D" },
  });
  const raw = JSON.stringify(healthy.body);
  assert.equal(raw.includes("cortex.test"), false);
  assert.equal(raw.includes("http"), false);

  handler = () => json({ error: "unavailable" }, 500);
  const degraded = await health();
  assert.deepEqual(degraded.body.cortex, {
    reachable: false,
    status: 500,
    version: null,
    tier: null,
  });
  assert.equal(degraded.status, 200, "app readiness does not depend on Cortex");
});

test("GET /api/health degrades to reachable:false when Cortex is down and 503s under ?strict=1", async () => {
  handler = () => {
    throw new Error("connect ECONNREFUSED http://cortex.test/health");
  };
  const lenient = await health();
  assert.equal(lenient.status, 200);
  assert.equal(lenient.body.ok, true);
  assert.equal(lenient.body.db, "ok");
  assert.deepEqual(lenient.body.cortex, {
    reachable: false,
    status: null,
    version: null,
    tier: null,
  });
  assert.equal(JSON.stringify(lenient.body).includes("ECONNREFUSED"), false);

  const strict = await health("?strict=1");
  assert.equal(strict.status, 503);
  assert.equal(strict.body.ok, true);
  assert.equal(strict.body.cortex.reachable, false);
});
