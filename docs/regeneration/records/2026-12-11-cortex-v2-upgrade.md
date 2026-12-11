# Cortex v2 upgrade — upload, web import, admin library, keys (Slice 2B)

Checkpoint `cortex-v2-slice2b-20261211`, execution-only in worktree
`/home/clippy/.local/state/agent-orchestration/worktrees/cortex-chat-s2b` on
branch `feat/cortex-v2-slice2b` (base `main` @ `ce95e9f`). No push, no merge.
Slice 1 (typed `src/lib/backend/*` v2 client + `web-crawl.ts`) was already
merged; Slice 2A (`ask`/`proxy`/`souls`/`health`/`SourceModal`) runs in parallel
on disjoint files.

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
