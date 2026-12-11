import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { User } from "@/lib/db/schema";
import type { RawHttpResponse, CrawlRequest } from "@/lib/backend/web-crawl";
import { CORTEX_V2_MAX_FILE_BYTES } from "@/lib/upload-limits";

// Slice 2B route contracts: scope propagation on every admin library action,
// upload batching through the caller's content key, web-import discover/crawl,
// and group/content-role key minting. The backend is mocked at `globalThis.fetch`
// exactly like tests/cortex-v2-backend.test.ts; no live Cortex is required.

import {
  parseDocumentsQuery,
  listDocumentsForAdmin,
  decodeSourceUri,
  documentActionTarget,
  deleteDocumentForTarget,
  reprocessDocumentForTarget,
  processPendingForRequest,
  parseGraphScope,
  normalizeCollectionIds,
  mintGroupKey,
  normalizeContentScopes,
  mintContentKey,
} from "@/lib/backend/admin-routes";
import {
  handleUpload,
  isCollectionAllowed,
  filterCollectionsByScope,
} from "@/lib/backend/upload-routes";
import {
  runWebImport,
  discoverForUrl,
  toDiscoverPayload,
  handleWebImport,
  WebImportError,
} from "@/lib/backend/web-import-routes";

const workDir = mkdtempSync(join(tmpdir(), "cortex-chat-s2b-routes-"));
process.env.DATABASE_PATH = join(workDir, "routes.db");
process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

let sqlite: Database.Database;

before(() => {
  sqlite = new Database(process.env.DATABASE_PATH!);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite), {
    migrationsFolder: resolve(process.cwd(), "src/lib/db/migrations"),
  });
  // usage_events.user_id is a foreign key; the admin uploader must exist.
  sqlite
    .prepare(
      "INSERT INTO users (id, email, password_hash, username, role) VALUES (?, ?, ?, ?, ?)"
    )
    .run("user_admin", "admin@example.com", "unusable", "", "admin");
});

after(() => {
  try {
    sqlite.close();
  } catch {
    // best-effort
  }
  try {
    rmSync(workDir, { recursive: true, force: true });
  } catch {
    // best-effort
  }
});

const realFetch = globalThis.fetch;
const ORIGINAL_ENV = {
  CORTEX_API_URL: process.env.CORTEX_API_URL,
  BACKEND_ADMIN_API_KEY: process.env.BACKEND_ADMIN_API_KEY,
};

interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

let calls: RecordedCall[] = [];
let handler: (call: RecordedCall) => Response | Promise<Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function parseBody(init?: RequestInit): unknown {
  if (typeof init?.body !== "string") return undefined;
  try {
    return JSON.parse(init.body);
  } catch {
    return init.body;
  }
}

beforeEach(() => {
  calls = [];
  process.env.BACKEND_ADMIN_API_KEY = "cortex_ad_test";
  delete process.env.CORTEX_API_URL;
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
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function adminUser(): User {
  return {
    id: "user_admin",
    role: "admin",
    email: "admin@example.com",
  } as unknown as User;
}

function htmlRequest(html: string): CrawlRequest {
  return async (target): Promise<RawHttpResponse> => ({
    status: 200,
    headers: { "content-type": "text/html" },
    url: target.url.toString(),
    body: (async function* () {
      yield new TextEncoder().encode(html);
    })(),
  });
}

// --- Admin documents: list scope propagation --------------------------------

test("parseDocumentsQuery validates and maps collection_id onto the list params", () => {
  const params = parseDocumentsQuery(
    new URL(
      "http://localhost/api/admin/library/documents?limit=25&offset=10" +
        "&collection_id=scope%3Ateam&enrichment=partial&q=hand&status=completed"
    )
  );
  assert.deepEqual(params, {
    limit: 25,
    offset: 10,
    collection_id: "scope:team",
    scope: undefined,
    q: "hand",
    query: undefined,
    enrichment: "partial",
    status: "completed",
    sourceType: undefined,
  });

  assert.throws(() => parseDocumentsQuery(new URL("http://x?limit=0")));
  assert.throws(() => parseDocumentsQuery(new URL("http://x?limit=not-a-number")));
});

test("listDocumentsForAdmin forwards an explicit scope to /v1/documents", async () => {
  handler = (call) => {
    const url = new URL(call.url);
    assert.equal(url.pathname, "/v1/documents");
    assert.equal(url.searchParams.get("scope"), "scope:team");
    assert.equal(url.searchParams.get("limit"), "50");
    return json({
      success: true,
      documents: [{ sourceUri: "upload://handbook.md", filename: "handbook.md" }],
      total: 1,
    });
  };

  const page = await listDocumentsForAdmin({
    collection_id: "team",
    limit: 50,
  });
  assert.equal(page.scope, "team");
  assert.equal(page.documents[0].collection_id, "scope:team");
  assert.equal(page.total, 1);
});

test("listDocumentsForAdmin aggregates across scopes when no scope is given", async () => {
  handler = (call) => {
    const url = new URL(call.url);
    if (url.pathname === "/v1/scopes/stats") {
      return json({
        success: true,
        scopes: [
          { id: "scope:private", name: "Private" },
          { id: "scope:team", name: "Team" },
        ],
      });
    }
    if (url.pathname === "/v1/documents") {
      const scope = url.searchParams.get("scope");
      return json({
        success: true,
        documents: [
          {
            sourceUri: `upload://${scope}.md`,
            filename: `${scope}.md`,
            recordedAt: scope === "scope:team" ? 2_000 : 1_000,
          },
        ],
        total: 1,
      });
    }
    throw new Error(`unexpected ${url.pathname}`);
  };

  const page = await listDocumentsForAdmin({ limit: 10 });
  assert.equal(page.total, 2);
  assert.equal(page.scope, undefined);
  assert.deepEqual(
    page.documents.map((doc) => doc.id),
    ["upload://scope:team.md", "upload://scope:private.md"]
  );
  // Each document keeps the scope it was actually listed under.
  assert.deepEqual(
    page.documents.map((doc) => doc.collection_id),
    ["scope:team", "scope:private"]
  );
});

// --- Admin documents: delete / reprocess / process-pending ------------------

test("decodeSourceUri tolerates Next's already-decoded ids and encoded slashes", () => {
  assert.equal(decodeSourceUri("upload%3A%2F%2Fhandbook.md"), "upload://handbook.md");
  assert.equal(decodeSourceUri("upload%3a%2f%2fhandbook.md"), "upload://handbook.md");
  assert.equal(decodeSourceUri("upload://handbook.md"), "upload://handbook.md");
  // Literal percent-escapes in a filename must NOT be double-decoded.
  assert.equal(decodeSourceUri("upload://Q1%20review.md"), "upload://Q1%20review.md");
  assert.equal(decodeSourceUri("upload://100%.md"), "upload://100%.md");
});

test("documentActionTarget resolves scope from query or JSON body", async () => {
  const fromQuery = await documentActionTarget(
    "upload%3A%2F%2Fhandbook.md",
    new Request(
      "http://localhost/api/admin/library/documents/x?collection_id=scope%3Ateam&reason=stale"
    )
  );
  assert.deepEqual(fromQuery, {
    sourceUri: "upload://handbook.md",
    scopeId: "scope:team",
    reason: "stale",
  });

  const fromBody = await documentActionTarget(
    "upload%3A%2F%2Fhandbook.md",
    new Request("http://localhost/api/admin/library/documents/x", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "team", reason: "duplicate" }),
    })
  );
  assert.deepEqual(fromBody, {
    sourceUri: "upload://handbook.md",
    scopeId: "team",
    reason: "duplicate",
  });
});

test("deleteDocumentForTarget retracts the document in its explicit scope", async () => {
  handler = (call) => {
    assert.equal(call.url, "http://localhost:8787/v1/documents");
    assert.equal(call.method, "DELETE");
    assert.deepEqual(call.body, {
      sourceUri: "upload://handbook.md",
      scope: "scope:team",
      reason: "duplicate",
    });
    return json({ success: true, retractedEvidenceIds: ["ev_1"] });
  };

  const result = await deleteDocumentForTarget(
    "upload%3A%2F%2Fhandbook.md",
    new Request(
      "http://localhost/api/admin/library/documents/upload%3A%2F%2Fhandbook.md?collection_id=team&reason=duplicate"
    )
  );
  assert.deepEqual(result, { success: true, retractedEvidenceIds: ["ev_1"] });
});

test("reprocessDocumentForTarget enriches the document inside its scope", async () => {
  handler = (call) => {
    assert.equal(call.url, "http://localhost:8787/v1/enrich");
    assert.equal(call.method, "POST");
    assert.deepEqual(call.body, {
      scope: "scope:team",
      sourceUri: "upload://handbook.md",
    });
    return json({ success: true, jobId: "enrich_1" });
  };

  await reprocessDocumentForTarget(
    "upload%3A%2F%2Fhandbook.md",
    new Request("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ collection_id: "team" }),
    })
  );
});

test("processPendingForRequest scopes the enrichment pass", async () => {
  handler = (call) => {
    assert.equal(call.url, "http://localhost:8787/v1/enrich");
    assert.deepEqual(call.body, { scope: "scope:team" });
    return json({ success: true, jobId: "enrich_pending" });
  };

  await processPendingForRequest(
    new Request("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "team" }),
    })
  );
});

test("parseGraphScope prefers scope and falls back to collection_id", () => {
  assert.equal(
    parseGraphScope(new URL("http://x?collection_id=team")),
    "team"
  );
  assert.equal(
    parseGraphScope(new URL("http://x?collection_id=team&scope=org")),
    "org"
  );
  assert.equal(parseGraphScope(new URL("http://x")), undefined);
});

// --- Upload batching through the caller's content key -----------------------

test("isCollectionAllowed matches bare and scope:-prefixed ids; empty means all", () => {
  assert.equal(isCollectionAllowed("scope:team", ["team"]), true);
  assert.equal(isCollectionAllowed("team", ["scope:team"]), true);
  assert.equal(isCollectionAllowed("scope:team", ["scope:other"]), false);
  assert.equal(isCollectionAllowed("scope:team", []), true);
  assert.equal(isCollectionAllowed("scope:team", ["*"]), true);
  assert.equal(isCollectionAllowed(null, ["team"]), true);
});

test("handleUpload batches the file through ingestFilesBatch with the v2 scope", async () => {
  handler = (call) => {
    if (call.url.endsWith("/v1/ingest/batch")) {
      assert.equal(call.method, "POST");
      assert.equal(call.headers.get("X-API-Key"), "cortex_ad_test");
      const body = call.body as {
        scopeId: string;
        chunk: boolean;
        files: { name: string; contentBase64: string }[];
      };
      assert.equal(body.scopeId, "scope:team");
      assert.equal(body.chunk, true);
      assert.equal(body.files[0].name, "handbook.md");
      assert.equal(
        Buffer.from(body.files[0].contentBase64, "base64").toString("utf8"),
        "# Handbook\n\nCortex v2 upload body."
      );
      return json({ success: true, jobId: "job_upload" });
    }
    throw new Error(`unexpected ${call.url}`);
  };

  const form = new FormData();
  form.set(
    "file",
    new File(["# Handbook\n\nCortex v2 upload body."], "handbook.md", {
      type: "text/markdown",
    })
  );
  form.set("collection_id", "scope:team");

  const response = await handleUpload({
    user: adminUser(),
    request: new Request("http://localhost/api/me/upload", {
      method: "POST",
      body: form,
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Request-ID") !== null, true);
  const data = (await response.json()) as Record<string, unknown>;
  assert.equal(data.ok, true);
  assert.equal(data.filename, "handbook.md");
  assert.equal(data.collectionId, "scope:team");
  assert.equal(data.jobId, "job_upload");

  // No eager /v1/enrich: Cortex v2's own maybeAutoEnrich runs on ingest
  // completion, so the route must not race it.
  await new Promise((resolveTick) => setTimeout(resolveTick, 10));
  assert.equal(calls.some((call) => call.url.endsWith("/v1/enrich")), false);

  const usage = sqlite
    .prepare("SELECT kind, collection_id, metadata FROM usage_events")
    .all() as { kind: string; collection_id: string; metadata: string }[];
  assert.equal(usage.length, 1);
  assert.equal(usage[0].kind, "upload");
  assert.equal(usage[0].collection_id, "scope:team");
  assert.equal(JSON.parse(usage[0].metadata).jobId, "job_upload");
});

test("handleUpload rejects files above Cortex v2's 20 MB per-file cap before upload", async () => {
  const big = new File(["x"], "big.bin");
  Object.defineProperty(big, "size", { value: CORTEX_V2_MAX_FILE_BYTES + 1 });

  const form = new FormData();
  form.set("file", big);

  // Bypass multipart serialization so the overridden size is what the route
  // sees (a real Request would re-materialize the File with its true size).
  const request = new Request("http://localhost/api/me/upload", { method: "POST" });
  Object.defineProperty(request, "formData", { value: async () => form });

  const response = await handleUpload({
    user: adminUser(),
    request,
  });

  assert.equal(response.status, 413);
  const data = (await response.json()) as { error: string };
  assert.match(data.error, /20 MB/);
  assert.equal(calls.length, 0);
});

test("handleUpload forwards Retry-After from an upstream 429", async () => {
  handler = () =>
    new Response(JSON.stringify({ error: "slow down" }), {
      status: 429,
      headers: { "content-type": "application/json", "Retry-After": "7" },
    });

  const form = new FormData();
  form.set("file", new File(["x"], "note.md"));

  const response = await handleUpload({
    user: adminUser(),
    request: new Request("http://localhost/api/me/upload", {
      method: "POST",
      body: form,
    }),
  });

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "7");
  assert.equal(response.headers.get("X-Request-ID") !== null, true);
});

// --- Web import: discover + crawl -------------------------------------------

test("toDiscoverPayload returns source_url/domain and form-compatible links", () => {
  const payload = toDiscoverPayload({
    url: "https://docs.example.com/guide",
    title: "Guide",
    links: ["https://docs.example.com/guide/install"],
    discovered: 1,
  });
  assert.equal(payload.source_url, "https://docs.example.com/guide");
  assert.equal(payload.domain, "docs.example.com");
  assert.deepEqual(payload.links, [
    { url: "https://docs.example.com/guide/install", title: "/guide/install" },
  ]);
});

test("discoverForUrl discovers same-site links with the SSRF-safe crawler", async () => {
  const payload = await discoverForUrl("http://1.1.1.1/docs", {
    request: htmlRequest(
      '<html><head><title>Docs</title></head><body><p>hello docs</p>' +
        '<a href="/quickstart">Quickstart</a><a href="https://other.example/x">off</a>' +
        "</body></html>"
    ),
  });
  assert.equal(payload.source_url, "http://1.1.1.1/docs");
  assert.equal(payload.domain, "1.1.1.1");
  assert.deepEqual(payload.links, [
    { url: "http://1.1.1.1/quickstart", title: "/quickstart" },
  ]);
});

const CRAWL_HTML =
  "<html><head><title>Guides</title></head><body>" +
  "<h1>Guides</h1><p>Everything you need to run the platform end to end.</p>" +
  "</body></html>";

test("runWebImport crawls every URL and ingests it into the requested scope", async () => {
  handler = (call) => {
    if (call.url.endsWith("/v1/ingest/batch")) {
      assert.equal(call.headers.get("X-API-Key"), "cortex_in_user");
      const body = call.body as { scopeId: string; chunk: boolean };
      assert.equal(body.scopeId, "scope:team");
      assert.equal(body.chunk, true);
      return json({ success: true, jobId: `job_${calls.length}` });
    }
    if (new URL(call.url).pathname === "/v1/ingest/status") {
      // The 5 s ingest wait polls this; answer completed so enrichment is
      // triggered only after the chunks exist.
      return json({
        success: true,
        job: { id: "job", status: "completed", totalFiles: 1, processedFiles: 1 },
      });
    }
    if (call.url.endsWith("/v1/enrich")) {
      return json({ success: true, jobId: "enrich_web" });
    }
    throw new Error(`unexpected ${call.url}`);
  };

  const result = await runWebImport({
    urls: ["http://1.1.1.1/one", "http://1.1.1.1/two"],
    collectionId: "scope:team",
    apiKey: "cortex_in_user",
    request: htmlRequest(CRAWL_HTML),
  });

  assert.equal(result.accepted_urls, 2);
  assert.equal(result.failed_urls, 0);
  assert.equal(result.job_ids.length, 2);
  assert.equal(result.task_id, result.job_ids[0]);
  assert.match(result.message, /Harvested 2 pages/);
  assert.equal(
    calls.filter((call) => call.url.endsWith("/v1/ingest/batch")).length,
    2
  );
  // Enrichment runs only after the ingest status reports completion.
  assert.equal(calls.some((call) => call.url.endsWith("/v1/enrich")), true);
});

test("runWebImport counts invalid URLs as failures and still imports the rest", async () => {
  handler = (call) => {
    if (call.url.endsWith("/v1/ingest/batch")) {
      return json({ success: true, jobId: "job_ok" });
    }
    if (new URL(call.url).pathname === "/v1/ingest/status") {
      return json({ success: true, job: { id: "job_ok", status: "completed" } });
    }
    if (call.url.endsWith("/v1/enrich")) {
      return json({ success: true, jobId: "enrich_ok" });
    }
    throw new Error(`unexpected ${call.url}`);
  };

  const result = await runWebImport({
    urls: ["not-a-url", "http://1.1.1.1/ok"],
    apiKey: "cortex_in_user",
    request: htmlRequest(CRAWL_HTML),
  });
  assert.equal(result.accepted_urls, 1);
  assert.equal(result.failed_urls, 1);
});

test("runWebImport reports 400 when every URL is invalid or SSRF-blocked", async () => {
  handler = () => {
    throw new Error("fetch should not run for invalid URLs");
  };

  await assert.rejects(
    () =>
      runWebImport({
        urls: ["not-a-url", "ftp://example.com/file"],
        apiKey: "cortex_in_user",
        request: htmlRequest(CRAWL_HTML),
      }),
    (err: unknown) =>
      err instanceof WebImportError &&
      err.status === 400 &&
      /not a valid/.test(err.message)
  );
  assert.equal(calls.length, 0);
});

test("runWebImport rejects a batch above the 20-URL cap", async () => {
  await assert.rejects(
    () =>
      runWebImport({
        urls: Array.from({ length: 21 }, (_, i) => `http://1.1.1.1/p${i}`),
        apiKey: "cortex_in_user",
        request: htmlRequest(CRAWL_HTML),
      }),
    (err: unknown) =>
      err instanceof WebImportError &&
      err.status === 400 &&
      /At most 20 URLs/.test(err.message)
  );
  assert.equal(calls.length, 0);
});

test("handleWebImport forwards Retry-After from an upstream 429", async () => {
  handler = (call) => {
    if (call.url.endsWith("/v1/ingest/batch")) {
      return new Response(JSON.stringify({ error: "slow down" }), {
        status: 429,
        headers: { "content-type": "application/json", "Retry-After": "9" },
      });
    }
    throw new Error(`unexpected ${call.url}`);
  };

  const response = await handleWebImport({
    user: adminUser(),
    body: { urls: ["http://1.1.1.1/x"], collection_id: null },
    request: new Request("http://localhost/api/me/web-import", {
      method: "POST",
    }),
    transport: htmlRequest(CRAWL_HTML),
  });

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "9");});

// --- Groups / content roles: key minting ------------------------------------

test("normalizeCollectionIds canonicalises bare slugs and preserves the wildcard", () => {
  assert.deepEqual(normalizeCollectionIds(["team", "scope:org", "*"]), [
    "scope:team",
    "scope:org",
    "*",
  ]);
  assert.deepEqual(normalizeContentScopes(["docs"]), ["scope:docs"]);
});

test("mintGroupKey mints a read key with scope:-prefixed ids", async () => {
  handler = (call) => {
    assert.equal(call.url, "http://localhost:8787/v1/keys");
    assert.equal(call.method, "POST");
    assert.deepEqual(call.body, {
      name: "cortex-chat group:Platform",
      role: "read",
      scopes: ["scope:team", "scope:org"],
    });
    return json(
      {
        success: true,
        key: "cortex_ro_group",
        record: {
          id: "key_group",
          name: "cortex-chat group:Platform",
          role: "read",
          scopes: ["scope:team", "scope:org"],
        },
      },
      201
    );
  };

  const created = await mintGroupKey("Platform", ["team", "scope:org"]);
  assert.equal(created.id, "key_group");
  assert.equal(created.permission, "read");
  assert.deepEqual(created.collection_ids, ["scope:team", "scope:org"]);
});

test("mintContentKey mints an ingest-role (manage) key scoped to the user's collections", async () => {
  handler = (call) => {
    assert.equal(call.url, "http://localhost:8787/v1/keys");
    assert.deepEqual(call.body, {
      name: "cortex-chat content:user@example.com",
      role: "ingest",
      scopes: ["scope:team"],
    });
    return json(
      {
        success: true,
        key: "cortex_in_user",
        record: {
          id: "key_content",
          name: "cortex-chat content:user@example.com",
          role: "ingest",
          scopes: ["scope:team"],
        },
      },
      201
    );
  };

  const created = await mintContentKey("user@example.com", ["team"]);
  assert.equal(created.permission, "manage");
  assert.deepEqual(created.collection_ids, ["scope:team"]);
});

test("filterCollectionsByScope keeps old bare slugs and v2 scope ids in sync", () => {
  const collections = [
    { id: "scope:team", name: "Team" },
    { id: "scope:private", name: "Private" },
  ];
  assert.deepEqual(
    filterCollectionsByScope(collections, ["team"]).map((c) => c.id),
    ["scope:team"]
  );
  assert.deepEqual(
    filterCollectionsByScope(collections, ["scope:private"]).map((c) => c.id),
    ["scope:private"]
  );
  assert.equal(filterCollectionsByScope(collections, []).length, 2);
  assert.equal(filterCollectionsByScope(collections, ["*"]).length, 2);
});
