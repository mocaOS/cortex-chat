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
  the caller's **content key**, with the 20 MB per-file cap preflighted and
  upstream 413/429/507 mapped to clear correlated errors. Fire-and-forget
  targeted `POST /v1/enrich`; `usage_events` (`kind: "upload"`) and
  `X-Request-ID` preserved; response keeps `{ok, filename, collectionId}` and
  adds `jobId`.
- Web import discover → in-process `discoverLinks` (SSRF-safe), returning
  `{source_url, domain, links}`; import → `crawlWebPages` per URL + v2 ingest,
  returning `{task_id, accepted_urls, message}` so `WebImportForm` polling is
  unchanged.
- Admin library routes: zod-validated document list (`limit`, `offset`,
  `collection_id → scope`, `enrichment`, `q`) with cross-scope aggregation when
  no scope is named; DELETE/reprocess/process-pending accept
  `?scope=`/`?collection_id=` or JSON body and forward the scope; graph routes
  forward `collection_id → scope` where the v2 functions accept it.
- Groups/content-roles: collection ids normalised to `scope:` form on write;
  upload allowlists match bare and prefixed ids (old keys keep working).
- `DocumentsTab`: `encodeURIComponent(doc.id)` on every dynamic `[id]` call plus
  `?collection_id=…`; polling stops on settled `partial`/Tier D states; Tier D /
  Embedded / Basic / Partial badges. `UploadTab`: 20 MB preflight + 413 batch
  abort.

## Changed files

- `src/app/api/me/upload/route.ts` — v2 ingest batch, cap/error mapping,
  enrichment, usage logging.
- `src/app/api/me/web-import/route.ts`, `…/discover/route.ts` — v2 crawler.
- `src/app/api/me/upload-scope/route.ts` — normalized scope filter.
- `src/app/api/admin/library/documents/route.ts`,
  `documents/[id]/route.ts`, `documents/[id]/reprocess/route.ts`,
  `documents/process-pending/route.ts` — validated, scope-aware.
- `src/app/api/admin/library/graph/{status,relationships/analyze,communities/detect,communities/summarize,cleanup}/route.ts`
  — scope forwarding.
- `src/app/api/admin/groups/route.ts`, `groups/[id]/route.ts`,
  `content-roles/route.ts` — `scope:` normalization + exported mint helpers.
- `src/app/upload/_components/DocumentsTab.tsx`, `UploadTab.tsx`.
- `tests/cortex-v2-routes-admin.test.ts` (new) — 20 route contracts.
- `README.md`, `.claude/guides/cortex-backend-integration.md`, this record.

`src/app/api/admin/library/collections/**`, `stats`, `tasks`, `tasks/[id]`
were read and verified to delegate cleanly to the v2 client; no change was
needed (slice 1 already URL-encodes `scope:*` ids).

## Gates (run in the worktree, Node 26.15.0, TMPDIR under orchestration state)

- `npm run typecheck` — pass.
- `npm test` — **208/208 pass** (188 baseline + 20 new). No live Cortex, no
  browser: the route tests mock `globalThis.fetch` and use a throwaway migrated
  SQLite file for `usage_events`; the crawler uses its injected transport seam.

## Explicit non-claims

- Not pushed/merged; Slice 2A files untouched.
- No browser/e2e verification and no real daemon integration in this slice.
- Web-import progress polling relies on Slice 2A's proxy mapping
  `/api/proxy/api/tasks/{id}` onto `/v1/ingest/status`; only the route contract
  is proven here.
