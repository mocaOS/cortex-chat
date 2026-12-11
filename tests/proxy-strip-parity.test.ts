import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// STRUCTURAL GATE (explicitly not behavioral): both ask paths must strip the
// three chat-local identifiers (`session_id`, `assistant_id`, `project_id`)
// before calling Cortex. Since backend 1.2.0 a leaked `session_id` gets
// 403 (ENABLE_SESSIONS off) or 400 session_conflict (with client-carried
// history/memory), so the two strip lists must stay in sync. Both bodies now
// live in `src/lib/backend/chat-routes.ts` (Next.js 16 route files export only
// HTTP verbs + segment config); the route files stay thin delegates.
// Behavioral route tests: `tests/cortex-v2-routes-chat.test.ts`.

const REPO = process.cwd();
const CHAT_ROUTES = readFileSync(
  resolve(REPO, "src/lib/backend/chat-routes.ts"),
  "utf8"
);
const STREAM_ROUTE = readFileSync(
  resolve(REPO, "src/app/api/ask/stream/route.ts"),
  "utf8"
);
const GENERIC_PROXY = readFileSync(
  resolve(REPO, "src/app/api/proxy/[...path]/route.ts"),
  "utf8"
);

const IDS = ["session_id", "assistant_id", "project_id"];

test("structural: the streaming path deletes all three chat-local identifiers from the forwarded body", () => {
  for (const id of IDS) {
    assert.ok(
      CHAT_ROUTES.includes(`delete parsedBody.${id}`),
      `stream path must delete ${id} before forwarding`
    );
  }
});

test("structural: the generic proxy deletes all three chat-local identifiers from the forwarded body", () => {
  for (const id of IDS) {
    assert.ok(
      CHAT_ROUTES.includes(`delete parsed.${id}`),
      `generic proxy must delete ${id} before forwarding`
    );
  }
});

// v2 has no streaming v1 passthrough left to retry: the route streams the
// in-process engine (`streamCortexV2Ask`), whose recall + writer calls carry
// their own timeouts. The v1 upstream URL must be gone for good — a leftover
// `${apiUrl}/api/ask/stream` fetch would silently bypass the v2 engine.
test("structural: the streaming path runs the Cortex v2 engine, not the v1 passthrough", () => {
  assert.ok(
    CHAT_ROUTES.includes("streamCortexV2Ask("),
    "the SSE path must stream through the Cortex v2 ask engine"
  );
  assert.ok(
    !CHAT_ROUTES.includes("/api/ask/stream`"),
    "the v1 streaming passthrough must not remain in the SSE path"
  );
  // The same secrets/locals boundary the v1 proxy enforced: caller's group
  // read key, request correlation, and the path/usage accounting stay local.
  for (const needle of [
    "getGroupChatKey(",
    "usageEvents",
    '"X-Request-ID"',
    "text/event-stream; charset=utf-8",
    "X-Accel-Buffering",
  ]) {
    assert.ok(CHAT_ROUTES.includes(needle), `the SSE path must keep ${needle}`);
  }
});

test("structural: both route files are thin HTTP-only delegates", () => {
  for (const [name, source, verb] of [
    ["ask/stream", STREAM_ROUTE, "POST"],
    ["proxy", GENERIC_PROXY, "GET"],
  ] as const) {
    assert.ok(
      source.includes(`export async function ${verb}(`),
      `${name} route must export its HTTP verb`
    );
    assert.ok(
      source.includes('export const dynamic = "force-dynamic"'),
      `${name} route must be dynamic`
    );
    assert.ok(
      source.includes("@/lib/backend/chat-routes"),
      `${name} route must delegate to the chat-routes module`
    );
    assert.ok(
      !source.includes("/api/ask/stream`") && !source.includes("getBackendUrl("),
      `${name} route must not call the v1 backend directly`
    );
  }
});
