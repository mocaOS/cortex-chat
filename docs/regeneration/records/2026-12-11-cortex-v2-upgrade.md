# Cortex v2 upgrade — chat surface, upload, web import, admin library, keys (Slices 2A + 2B)

Checkpoints `cortex-v2-slice2b-20261211` (worktree
`…/cortex-chat-s2b`, branch `feat/cortex-v2-slice2b`) and
`cortex-v2-slice2a-20261211` (worktree `…/cortex-chat-s2a`, branch
`feat/cortex-v2-slice2a`, rebased onto merged `main` @ `3b03c37`). No push, no
merge initiated by either slice. Slice 1 (typed `src/lib/backend/*` v2 client +
`web-crawl.ts`) was already merged; Slice 2A (`ask`/`proxy`/`souls`/`health`/
`SourceModal`) ran in parallel on disjoint files and is documented at the end of
this record.

## Intent and boundary

Move the remaining v1 content/admin surface onto the Cortex v2 `/v1/*` contract
without changing the UI's outward shape:

- `POST /api/me/upload` → `POST /v1/ingest/batch` (`chunk: true`, base64
  payload, `scopeId` from `collection_id` through `ensureScopePrefix`), under
  the caller's **content key**, with the 20,000,000-byte per-file cap
  preflighted and upstream 413/429/507 mapped to clear correlated errors
  (`Retry-After` forwarded on 429). No eager `/v1/enrich`: Cortex v2's
  `maybeAutoEnrich` owns post-ingest enrichment. `usage_events`
  (`kind: "upload"`) and `X-Request-ID` preserved; response keeps
  `{ok, filename, collectionId}` and adds `jobId`.
- Web import discover → in-process `discoverLinks` (SSRF-safe), returning
  `{source_url, domain, links}`; import → `crawlWebPages` per URL with
  4-way bounded concurrency, a 20-URL cap and 55 s per-page budget, waiting up
  to 5 s for ingest before enrichment. Returns
  `{task_id, accepted_urls, failed_urls, job_ids, message}`; all-invalid/SSRF
  batches return 400.
- Admin library routes: zod-validated document list (`limit`, `offset`,
  `collection_id → scope`, `enrichment`, `q`) with cross-scope aggregation when
  no scope is named; DELETE/reprocess/process-pending accept
  `?scope=`/`?collection_id=` or JSON body and forward the scope; graph routes
  forward `collection_id → scope` where the v2 functions accept it.
- Groups/content-roles: collection ids normalised to `scope:` form on write;
  upload allowlists match bare and prefixed ids (old keys keep working).
- `DocumentsTab`: `encodeURIComponent(doc.id)` (`decodeSourceUri` only decodes
  encoded `%3A`/`%2F`, never a literal `%20`) plus `?collection_id=…` on every
  dynamic call; polling keyed off running jobs (`/tasks?status=running`,
  `pending_task_count`) and explicitly-active Tier states, so `partial`
  documents neither spin forever nor freeze the table; i18n'd Tier D /
  Embedded / Basic / Partial / Low signal / Enriching badges.
  `UploadTab`: 20,000,000-byte preflight + 413 batch abort.
- `ProcessingTab`: collection selector; every graph/process-pending action
  forwards the selected scope.
- `WebImportForm`: dead v1 `content_filter`/BM25 controls removed; completion
  reports `accepted_urls`/`failed_urls`, polling every returned job id for
  progress only.

## Changed files

- `src/lib/backend/upload-routes.ts`, `web-import-routes.ts`,
  `admin-routes.ts` (new) — all testable server-side route bodies, moved out of
  `route.ts` so Next.js 16 route handlers export only HTTP verbs + segment
  config.
- `src/lib/backend/index.ts` — `BackendError` now carries `Retry-After`.
- `src/lib/upload-limits.ts` — `CORTEX_V2_MAX_FILE_BYTES = 20_000_000`.
- `src/app/api/me/upload/route.ts` — thin v2 ingest batch delegate.
- `src/app/api/me/web-import/route.ts`, `…/discover/route.ts` — v2 crawler.
- `src/app/api/me/upload-scope/route.ts` — normalized scope filter.
- `src/app/api/admin/library/documents/route.ts`,
  `documents/[id]/route.ts`, `documents/[id]/reprocess/route.ts`,
  `documents/process-pending/route.ts` — validated, scope-aware.
- `src/app/api/admin/library/graph/{status,relationships/analyze,communities/detect,communities/summarize,cleanup}/route.ts`
  — scope forwarding.
- `src/app/api/admin/groups/route.ts`, `groups/[id]/route.ts`,
  `content-roles/route.ts` — `scope:` normalization via the shared helpers.
- `src/app/upload/_components/DocumentsTab.tsx`, `UploadTab.tsx`,
  `ProcessingTab.tsx`, `WebImportForm.tsx`; `src/lib/i18n.ts` — enrichment
  badge strings (EN/DE) and scope selector.
- `tests/cortex-v2-routes-admin.test.ts` — route contracts.
- `README.md`, `.claude/guides/cortex-backend-integration.md`,
  `docs/regeneration/index.md`, this record.

`src/app/api/admin/library/collections/**`, `stats`, `tasks`, `tasks/[id]`
were read and verified to delegate cleanly to the v2 client; no change was
needed (slice 1 already URL-encodes `scope:*` ids).

## Gates (run in the worktree, Node 26.15.0, TMPDIR under orchestration state)

- `npm run typecheck` — pass.
- `npm test` — **212/212 pass** (188 baseline + 24 new). No live Cortex, no
  browser: the route tests mock `globalThis.fetch` and use a throwaway migrated
  SQLite file for `usage_events`; the crawler uses its injected transport seam.

## Explicit non-claims

- Not pushed/merged; Slice 2A files untouched.
- No browser/e2e verification and no real daemon integration in this slice.
- Web-import progress polling relies on Slice 2A's proxy mapping
  `/api/proxy/api/tasks/{id}` onto `/v1/ingest/status`; only the route contract
  is proven here.

## Slice 2A — chat surface (completed)

Checkpoint `cortex-v2-slice2a-20261211`, worktree
`/home/clippy/.local/state/agent-orchestration/worktrees/cortex-chat-s2a` on
`feat/cortex-v2-slice2a`, rebased onto merged `main` @ `3b03c37` (Slice 2B). No
push.

### Intent and boundary

Move the chat-facing surface off the v1 passthrough without changing the UI's
outward shape: `/api/ask/stream` → the v2 engine (`POST /v1/recall` under the
group key + the app's OpenAI-compatible writer), `/api/proxy/[...path]` →
native v2 calls behind the same strict allowlist, `/api/me/souls/generate` →
recall-only research + the existing writer, plus a new public `/api/health`.
`SourceModal` learns the v2 id shapes (`ev_*`, `upload://…`).

### Changed files

- `src/lib/backend/chat-routes.ts` (new) — the only non-route home for the chat
  bodies: `handleAskStream`, `proxyRoute`, `isProxyAllowed`,
  `collectionAllowed` (re-exported from Slice 2B's `isCollectionAllowed`, so
  there is one scope matcher app-wide) and `isWriterConfigured()`
  (`getPersonalityLlmConfig() !== null`). Next.js 16 route handlers may only
  export HTTP verbs + segment config; the review blocker was moving these out
  of `route.ts`.
- `src/app/api/ask/stream/route.ts`, `src/app/api/proxy/[...path]/route.ts` —
  thin `POST`/`GET`+`POST` delegates (auth + correlation id only).
- `src/app/api/me/souls/generate/route.ts` — research via `recallCortex`
  (`k: 12`, `rerank: true`, scoped, `X-Request-ID`), writer unchanged; missing
  writer → **503** `Soul generation requires LLM_API_KEY (or a local
  LLM_BASE_URL)` (F7/F1 fix: stale 500/comment gone).
- `src/app/api/health/route.ts` (new) — public readiness probe (SQLite
  `SELECT 1` + 3 s Cortex `/health`), secret-free: `{ok, db, cortex:{reachable,
  status, version, tier}}`; 200 while the app serves, 503 on DB failure or
  `?strict=1` + Cortex unreachable.
- `src/components/SourceModal.tsx` — percent-encoded document id
  (`encodeURIComponent`), chunk identity fallback for highlighting after
  breadcrumb stripping, breadcrumb-stripped body comparison.
- `tests/cortex-v2-routes-chat.test.ts` (new), `tests/proxy-strip-parity.test.ts`
  (updated to read `chat-routes.ts`; the retired v1 retry-helper assertion
  replaced by v2-engine + thin-delegate gates).
- `.claude/guides/cortex-backend-integration.md` — v2 chat-surface contracts.
  This record.

### Contracts proven by the gates

- Proxy allowlist boundary (`/api/file` → 404, method mismatches → 404, no
  Cortex round-trip), group-key 403, collections mapped + group-allowlist
  filtered, features flag, task polling normalization, document content
  assembly from `/v1/evidence/{id}` + `/v1/evidence/by-source` (and the
  `/api/evidence/{id}` alias), optional `?scope=`/`?collection_id=`
  enforcement on document reads, malformed ids → 400, non-stream `/api/ask`
  (strip + scope + usage + `{answer, sources, refused, truncated,
  finish_reason}`), 429 forwarding the daemon's own `Retry-After`
  (`BackendError.retryAfter`) with a per-minute fallback, `collection_id`
  type/question-length validation, streaming frames + server-only analytics
  injection, `X-Request-ID` on every early exit, and
  `/api/health` healthy/degraded/strict.
- Route-export gate: every `src/app/api/**/route.ts` exports only HTTP verbs
  and Next segment config (walked in `tests/cortex-v2-routes-chat.test.ts`).

### Gates (worktree, Node 26.15.0, TMPDIR under orchestration state)

- `npm run typecheck` — pass.
- `npm test` — **242/242 pass** (212 from `main` after Slice 2B + 30 chat-surface
  gates across the two files). Mocked `globalThis.fetch` + a throwaway migrated
  SQLite fixture; no live Cortex, no browser.
- `npx next build` — pass (Turbopack; validated against a hardlinked
  `node_modules` because Turbopack rejects a symlink pointing outside the
  project root, then the symlink was restored).

### Explicit non-claims

- No push/merge; no browser or real-daemon verification in this slice.
- The v1-era ask journey (`scripts/chat-journey-checks.ts`) still points at a
  synthetic `/api/ask/stream` upstream, which the v2 engine no longer calls; it
  is not v2 evidence and needs a refresh. `src/lib/upstream-sse.ts`
  (`fetchUpstreamWithRetry`) is no longer wired into a route but stays covered
  by `tests/upstream-retry.test.ts` as the documented v1 retry contract.
- `src/lib/api.ts`'s `fetchDocumentContent` helper is now unused (SourceModal
  fetches the proxy path itself with the encoded id); removal is a follow-up
  outside this slice's owned files.
