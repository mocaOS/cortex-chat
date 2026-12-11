import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// STRUCTURAL GATE (explicitly not behavioral): both ask proxies must strip the
// three chat-local identifiers (`session_id`, `assistant_id`, `project_id`)
// before forwarding upstream. Since backend 1.2.0 a leaked `session_id` gets
// 403 (ENABLE_SESSIONS off) or 400 session_conflict (with client-carried
// history/memory), so the two strip lists must stay in sync. Behavioral
// route-level tests need a Next request context and are recorded as a gap in
// docs/regeneration/index.md; this gate catches the documented failure mode
// of editing one list without the other.

const REPO = process.cwd();
const STREAM_ROUTE = readFileSync(
  resolve(REPO, "src/app/api/ask/stream/route.ts"),
  "utf8"
);
const GENERIC_PROXY = readFileSync(
  resolve(REPO, "src/app/api/proxy/[...path]/route.ts"),
  "utf8"
);

const IDS = ["session_id", "assistant_id", "project_id"];

test("structural: the streaming route deletes all three chat-local identifiers from the forwarded body", () => {
  for (const id of IDS) {
    assert.ok(
      STREAM_ROUTE.includes(`delete parsedBody.${id}`),
      `stream route must delete ${id} before forwarding`
    );
  }
});

test("structural: the generic proxy deletes all three chat-local identifiers from the forwarded body", () => {
  for (const id of IDS) {
    assert.ok(
      GENERIC_PROXY.includes(`delete parsed.${id}`),
      `generic proxy must delete ${id} before forwarding`
    );
  }
});

// v2 has no streaming v1 passthrough left to retry: the route streams the
// in-process engine (`streamCortexV2Ask`), whose recall + writer calls carry
// their own timeouts. The v1 upstream URL must be gone for good — a leftover
// `${apiUrl}/api/ask/stream` fetch would silently bypass the v2 engine.
test("structural: the streaming route runs the Cortex v2 engine, not the v1 passthrough", () => {
  assert.ok(
    STREAM_ROUTE.includes("streamCortexV2Ask("),
    "the SSE route must stream through the Cortex v2 ask engine"
  );
  assert.ok(
    !STREAM_ROUTE.includes("/api/ask/stream`"),
    "the v1 streaming passthrough must not remain in the SSE route"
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
    assert.ok(
      STREAM_ROUTE.includes(needle),
      `the SSE route must keep ${needle}`
    );
  }
});
