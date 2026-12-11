# Cortex backend integration — scoped guide

Owns: how this app talks to the Cortex backend — keys, proxies, upload, web import, analytics injection, resilience behaviors, collection scoping.
Related gates: `tests/cortex-v2-routes-chat.test.ts` (chat surface: proxy allowlist, `/ask`, `/ask/stream`, `/api/health`, route-export boundary), `tests/cortex-v2-routes-admin.test.ts` (upload/web-import/admin v2 routes), `tests/upstream-retry.test.ts` (server-side retry matrix), `tests/streaming-contract.test.ts` (SSE client contract incl. 429/shutdown), `tests/api-fetch-retry.test.ts` (browser retry rules), `tests/proxy-strip-parity.test.ts` (identifier-stripping parity, structural), `tests/crypto-password.test.ts` (key envelope), `tests/rate-limit-message.test.ts`.

## API Keys — How we talk to Cortex

Behavioral ask-route gate: `scripts/chat-journey-checks.ts` drives **real Next
HTTP context** with fixture SQLite and controlled upstream; replay/results in
`docs/regeneration/records/2026-10-02-ask-memory-journey.md`. Both routes cover
auth, local-ID stripping, exact key/correlation/identity encoding, allowlist and
invisible context scope. `tests/chat-ask-oracle.test.ts` challenges forwarding
assertions. This is dev/HTTP evidence, not browser or real-backend-scope evidence.
That journey still stubs the v1 upstream and is therefore **not** v2 evidence:
the v2 chat surface is gated by `tests/cortex-v2-routes-chat.test.ts` (see
`docs/regeneration/records/2026-12-11-cortex-v2-upgrade.md`).

Frontend never sees backend keys. All keys are stored **encrypted at rest** in SQLite (`api_keys.encrypted_value`, AES-256-GCM, key from `APP_ENCRYPTION_KEY`) and injected by server routes as the `X-API-Key` header.

| Key | Permission | Stored where | Used for |
|-----|------------|--------------|----------|
| `BACKEND_ADMIN_API_KEY` (env) | `admin` | env only | Superadmin operations: mint per-group/per-user keys via `POST /v1/keys`, list scopes for the group editor |
| Group chat key | `read`, scoped to collections | `api_keys`, referenced by `groups.chat_key_id` | `/api/ask` + `/api/ask/stream` (→ `POST /v1/recall` under this key, plus the app-side writer) and every generic-proxy read (`/v1/scopes/stats`, `/v1/evidence/*`, task status) for that group |
| User content key | `manage`, scoped to collections | `api_keys`, referenced by `users.content_key_id` | `/api/me/upload` and `/api/me/web-import` — only users granted a content role can add documents |

## Cortex v2 API contract (`/v1/*`)

`src/lib/backend/index.ts` is the single typed client. Every call sends `X-API-Key` (admin env key by default, or the caller's narrower key) and a fresh `X-Request-ID`; errors surface as `BackendError` with the upstream status and an optional `code`, so routes keep their existing HTTP contract.

| App concern | Cortex v2 endpoint | Notes |
|---|---|---|
| Health | `GET /health` | Loopback-unauthenticated; powers `/api/admin/library/stats` capabilities |
| Collections | `GET /v1/scopes/stats`, `POST /v1/scopes`, `PATCH /v1/scopes/{id}` | Scope ids are `scope:`-prefixed; `ensureScopePrefix` keeps old bare slugs working |
| Delete collection | `DELETE /v1/documents` per document | v2 has no scope delete (provenance); retract every chunk instead |
| Documents | `GET /v1/documents?scope=&limit=&offset=&q=&enrichment=` | Returns `sourceUri`, `enrichmentStatus` (Tier A–D), chunk counters |
| Delete / reprocess | `DELETE /v1/documents`, `POST /v1/enrich` | Always pass `scope` so team-scope documents are found |
| Upload | `POST /v1/ingest/batch` (`{scopeId, chunk:true, files}`) | Base64 payload; **20,000,000-byte per-file cap** (`INGEST_MAX_FILE_BYTES`) |
| Web import | same `POST /v1/ingest/batch` | Crawl happens here; one Markdown file per page |
| Tasks | `GET /v1/ingest/status`, `/v1/ingest/jobs`, `/v1/enrich/status`, `/v1/reembed/status` | Normalised to the v1 `BackendTask` shape for the existing UI |
| Graph | `GET /v1/graph?mode=stats`, `POST /v1/enrich`, `POST /v1/prune` | v2 folds relationship/community work into the Tier D enrichment pass |
| Keys | `GET/POST/PATCH/DELETE /v1/keys` | `manage` maps to the `ingest` role; scope tokens are normalised (except `*`) |

**Scope propagation is mandatory.** v2 falls back to the daemon's default scope when none is named, so every admin action that names a collection (`collection_id`) or scope (`scope`) must forward it to the daemon (`ensureScopePrefix`). The documents list without a filter fans out across all scopes — otherwise team scopes would be hidden behind `scope:private`.

**Collection scoping** — `api_keys.collection_ids` is a JSON array; `[]` means all collections. Values are stored in `scope:`-prefixed form; upload/import allowlists match both bare and prefixed forms so keys minted before the v2 upgrade keep working. The backend automatically filters reads by the key's scope, so the chat dropdown will only show collections the user's group can access.

**The generic proxy is allowlisted and served natively by v2**: only the specific backend capabilities the chat UI needs may be proxied under the group read-key (`GET /api/collections`, `GET /api/features`, `GET /api/tasks/{id}`, `GET /api/documents/{id}/content`, the `GET /api/evidence/{id}` alias, `POST /api/ask`). The route bodies live in `src/lib/backend/chat-routes.ts` — `/api/proxy/[...path]/route.ts` is a thin/auth-only `GET`/`POST` delegate because Next.js 16 route handlers may export nothing but HTTP verbs + segment config. Add a rule when the UI needs a new endpoint — do not widen to a catch-all.

## Chat surface (v2)

All four chat-facing routes are implemented on the v2 client; the `route.ts` files export only HTTP verbs + `dynamic`, and the bodies live in `src/lib/backend/chat-routes.ts` (ask/stream + proxy) and the route itself (souls/health). The three authenticated routes (`/api/ask/stream`, `/api/proxy/[...path]`, `/api/me/souls/generate`) mint-or-reuse one `X-Request-ID` per user action, forward it (`/v1/recall`, writer model) and echo it — including on every early exit (401/403/400/404/429/503); `/api/health` is a lightweight unauthenticated readiness probe.

- **`POST /api/ask/stream` → `streamCortexV2Ask`.** No v1 passthrough: the route runs daemon recall (`POST /v1/recall` under the group key) and writes the answer with the app's OpenAI-compatible model, emitting the exact frame vocabulary the client parses (`status`, `sources`, `retrieval_stats`, `content`, `done` with `refused`/`truncated`/`finish_reason`, plus `error`). Local invariants run unchanged: auth, group-key lookup, demo throttle, body validation (zod), `session_id`/`assistant_id`/`project_id` extraction + strip (never sent to Cortex), soul body / project instructions / analytics blocks (server-side only, never echoed), `usage_events` (`kind: "message"`), the live-turn SSE tee, and the SSE headers (`text/event-stream; charset=utf-8`, `no-cache, no-transform`, `X-Accel-Buffering: no`). An explicitly named off-scope `collection_id` is a local **403**; a keyless Venice writer is an actionable **503** (`LLM_API_KEY is not configured`) instead of a cryptic mid-stream 401. Ids `nothing_known`/empty recall → an honest abstention frame, never a guess.
- **`POST /api/proxy/api/ask` → `completeCortexV2Ask`.** Non-streaming twin ("Stream responses" off). Strips the same three chat-local ids, enforces the collection allowlist (bare and `scope:` forms), logs `usage_events`, and returns `{ answer, sources, refused, truncated, finish_reason }`. `collection_id` must be a string (or absent) and `question` is capped at 20,000 chars — both are **400**s, not silent coercions.
- **Proxy reads** (group read key): `GET /api/collections` → `/v1/scopes/stats` mapped to the v1 `BackendCollection` shape and **filtered by the group allowlist** (defense-in-depth; the key is scoped upstream too); `GET /api/features` → `{ enable_web_crawl: true, cortex_version: 2, features: { web_crawl: true } }` with no Cortex round-trip; `GET /api/tasks/{id}` → the job-family status endpoints, normalized to exactly `{ id, status, progress_percent, message, result, error }` for `WebImportForm`; `GET /api/documents/{id}/content` and the `GET /api/evidence/{id}` alias → `assembleDocumentContent` (`/v1/evidence/{id}` anchor + `/v1/evidence/by-source` reassembly in read order, breadcrumbs stripped). **Scope on document reads:** an unscoped id lookup relies on the group's Cortex v2 read key — the daemon filters evidence by the key's scopes, so an out-of-scope id resolves to 404 upstream. A caller-named `?scope=`/`?collection_id=` is additionally checked against the group allowlist (**403** if outside it) and forwarded to the by-source lookup. Malformed percent-encoding in a document/task id is a **400** (`Invalid document or task identifier`). Anything outside the allowlist (including `/api/file`) is **404** without touching Cortex; a missing group key is **403**. `BackendError` maps through: **429** carries the daemon's own `Retry-After` (per-minute fallback only when the upstream header is absent), 403/404 pass through, everything else is **502**.
- **`POST /api/me/souls/generate` → recall-only research + writer.** Research rides `POST /v1/recall` (group read key, `k: 12`, `rerank: true`, scoped to `collectionId` when the builder is narrowed) and builds grounded excerpts/answers from the returned evidence + beliefs; the SOUL.md is still streamed by `streamChatCompletion` (`src/lib/personality-llm.ts`) over the unchanged client SSE frames (`thinking`, `status`, `content`, `error`, `done`) with keepalives. Missing writer model → **503** `{ error: "Soul generation requires LLM_API_KEY (or a local LLM_BASE_URL)" }` before any recall is spent. The canonical gate is `isWriterConfigured()` in `chat-routes.ts` (`getPersonalityLlmConfig() !== null`).
- **`GET /api/health` (public).** Lightweight readiness probe: local SQLite `SELECT 1` plus the daemon's `GET /health` (3 s timeout, non-throwing). Answers `{ ok, db, cortex: { reachable, status, version, tier } }`; `200` while the app can serve, `503` if the database fails or `?strict=1` and Cortex is unreachable. No URLs, keys or error strings are ever echoed.

## Upload flow — v2 ingest batch, "no extraction in UI"

`POST /api/me/upload` no longer proxies a multipart form to the v1 `/api/upload?start_processing=true` endpoint. It reads the uploaded file, base64-encodes it, and calls Cortex v2's `POST /v1/ingest/batch` with `{ scopeId, chunk: true, files: [{ name, contentBase64 }] }` using the caller's **content key** (`getUserContentKey`) — never the admin key for non-admins.

- **Scope enforcement.** The content key's `collection_ids` allowlist is checked against the submitted `collection_id`, matching both bare slugs and `scope:`-prefixed ids (empty allowlist = all). A mismatch is a 403.
- **Size ceilings.** `MAX_UPLOAD_BYTES` (200 MB, mirrored in `next.config.ts`) is the app/proxy cap. Cortex v2's live per-file ceiling is `INGEST_MAX_FILE_BYTES = 20_000_000` bytes (decimal, ~19.1 MiB) — both are preflighted locally with a 413 naming the exact limit. Upstream **429** (rate limit/quota) and **507** (disk-free guardrail) are defensive passthroughs: the status is forwarded with a friendly message and, for 429, the upstream `Retry-After` header.
- **Response.** `{ ok, filename, collectionId, jobId }` — the original fields plus the v2 ingest job id. `X-Request-ID` is minted-or-reused and echoed.
- **Processing.** The route does **not** fire `POST /v1/enrich` on the 202. Cortex v2 runs its own `maybeAutoEnrich` once ingest has persisted the chunks; an eager enrich would race that pass (and can 404 on a `sourceUri` that does not exist yet). Gap-closing after auto-enrich skips is the admin **Process Pending** action or the daemon's `CORTEX_AUTO_ENRICH` setting.
- **Usage logging.** A `usage_events` row (`kind: "upload"`) is written once the request passes validation (valid file, size and scope) and records filename/size/status/jobId. The write is best-effort telemetry and cannot fail an accepted upload; 400/403/413 preflight rejections are not logged as uploads.

**Multi-file:** `UploadTab` still uploads a multi-selection sequentially (one request per file, per-file status list, batch summary toast). A 413/429/507 aborts the rest of the batch (marked "skipped"); other per-file errors don't stop the batch. Re-submitting after a partial failure skips files already marked done. The `accept` list mirrors Cortex v2's supported extractors — includes `.epub`.

## Web Import — in-process SSRF-safe crawler

A second content-add path on the `/upload` surface, alongside file upload: paste URLs (or use **Discover links** to find same-site links), and harvest the pages into a collection as Markdown. UI is a mode toggle inside `UploadTab` (`WebImportForm.tsx`); same content-role gating as upload. Cortex v2 has no crawl service, so crawling happens in `src/lib/backend/web-crawl.ts` and ingestion reuses `POST /v1/ingest/batch`.

- **SSRF safety.** Each URL resolves through DNS **once**; the socket is pinned to that validated public address (custom `lookup`), so DNS rebinding cannot swap in a private IP. IPv4, IPv4-mapped/compatible IPv6, NAT64 and 6to4 forms are checked against an explicit private/reserved `BlockList`; every redirect hop is re-validated; response bytes are capped while streaming (500 KB/page) and HTML comments are stripped before link extraction or Markdown conversion.
- **Permission split.** Submit + discover are `MANAGE` actions → ride the **user content key** via dedicated routes (`/api/me/web-import`, `/api/me/web-import/discover`), with the same collection-scope enforcement as upload (bare and `scope:` ids). Progress polling stays `READ` through the generic proxy.
- **Discover** (`discoverLinks`) returns same-site http(s) links (deduped, assets skipped, max 50) mapped to `{ source_url, domain, links: [{ url, title }] }` — the shape `WebImportForm` renders.
- **Import** (`crawlWebPages`) fetches each submitted URL (bounded concurrency 4, one 55 s per-page budget), converts HTML to Markdown, ingests one document via `ingestFilesBatch` under the requested scope, waits up to **5 s** for ingest and only then triggers targeted enrichment (never a 0 ms race with `maybeAutoEnrich`). Batches are capped at **20 URLs** per request; every URL invalid/SSRF-blocked returns **400** (upstream/network failure stays 502).
- The route returns `{ task_id, accepted_urls, failed_urls, job_ids, message }`; `WebImportForm` polls all job ids for progress but reports the final imported count from `accepted_urls`, never a job's entity count.
- Logged as a `usage_events` row with `kind: "upload"`, `metadata.source: "web-import"` (no schema change).

## Cortex chat analytics

Admin-editable context block injected into every backend request, server-side, for backend agent skills to read (e.g. forwarding chat summaries to a CRM with the user's identity attached).

- **Storage:** `app_settings` table, key `cortexAnalyticsTemplate`. Edited from `/admin/settings`. Empty default — no injection unless an admin opts in.
- **Variables:** declared in `CORTEX_ANALYTICS_VARIABLES` (`src/lib/settings.ts`). v1 = `$userEmail`, `$userName`. Adding a new variable means extending that constant and the substitution map in `renderCortexAnalytics` — the admin info-icon popover reads from the API response, so the UI hint stays in sync automatically.
- **Substitution:** `renderCortexAnalytics(template, user)` in `src/lib/cortex-analytics.ts`. `$userName` falls back to `email` when `username` is blank. Returns `null` for an empty template so the caller can skip injection cleanly.
- **Injection (v2):** the rendered block is passed to the v2 engine as `analyticsBlock` and prepended to the writer messages — order: analytics (user), soul body (system), project instructions (system), then conversation history and the retrieved sources. The body-mutating `injectCortexAnalytics(bodyText, rendered)` helper is kept as the v1-compatible body injector (fails open on malformed JSON) and is still covered by `tests/cortex-analytics.test.ts`.
- **Invisibility:** the block never reaches the browser (proxy mutates the body server-side only) and is never written to `chat_messages`. Re-applied per request, so admin edits take effect immediately for in-flight sessions.
- **Truncation caveat:** the Cortex backend caps `conversation_history` (env `MAX_CONVERSATION_HISTORY=6`). Re-injecting at position 0 every turn keeps the block present in the *current* request — which is what skills see — even after older turns fall off.

## Backend resilience (v-next behaviors)

Adopted from the cortex-app v-next hand-off notes; all additive and backward-compatible.

- **429 + Retry-After.** Deployments with `RATE_LIMIT_QPM` return 429 with `Retry-After` on bursts (besides the monthly-quota 429). All proxy routes pass `Retry-After` through; the client never auto-retries a 429 — `apiFetch` throws `RateLimitError`, `askQuestionStream` calls `onRateLimited`, and the UI shows a localized message in chat and on upload. **Two 429 flavors** (backend 2026-07): the per-key burst limit (seconds-scale `Retry-After`) and the monthly unit quota `MAX_QUERIES_PER_MONTH` (Retry-After = seconds until the next UTC month). `rateLimitMessage()` (`src/lib/rate-limit-message.ts`) tells them apart by horizon (>6h ⇒ quota) and shows `quotaExhausted` with the reset date instead of a "wait N seconds" absurdity. Quota also gates processing endpoints (upload, reprocess, web-import, graph builds) — in-flight work always finishes; only *starting* work is blocked.
- **507 Insufficient Storage.** The backend's free-disk guardrail (`MIN_FREE_DISK_MB`, default 500) refuses uploads/reprocess/imports with 507 before disk-full can corrupt Neo4j. Upload UI and DocumentsTab show `serverStorageFull`.
- **413 body ceilings.** Backend middleware rejects oversized bodies (`MAX_REQUEST_BODY_MB` default 32 globally; `MAX_FILE_SIZE_MB` + slack on uploads). Our own client-side `MAX_UPLOAD_BYTES` check should stay ≤ the backend's upload cap so users get the friendly local message first.
- **Sanitized 5xx.** In production the backend returns generic 5xx bodies plus `request_id` — never parse specifics out of 5xx bodies; correlate via `X-Request-ID` in server logs.
- **Auth-store outage = 503, not 401 (backend 2026-07).** The backend no longer answers 401 when its key validation fails transiently (Neo4j restart/blip); those are 503 + `Retry-After`. A 401 through a route is therefore authoritative (revoked/deleted key or logged-out session) — never auto-retry it. Transient 5xx: browser `apiFetch` already retries GETs. The v1 SSE retry helper (`src/lib/upstream-sse.ts`, `fetchUpstreamWithRetry`: 2 retries, honors `Retry-After` capped at 3 s) no longer fronts a route — `/api/ask/stream` runs the in-process v2 engine, and daemon recall plus the writer carry their own timeouts. The helper and its matrix (`tests/upstream-retry.test.ts`) stay as the documented v1 contract.
- **Degraded / injection-flagged documents (2026-07).** `GET /api/documents` items carry `entity_count` (-1 = unknown), `unembedded_chunk_count`, `injection_flagged`, `injection_reason`. "Degraded" is derived client-side (completed + 0 entities or unembedded chunks) — DocumentsTab shows amber `degradedBadge`/`injectionFlaggedBadge` chips with the reason as tooltip. Reprocessing a degraded document bypasses the backend's "content unchanged" skip automatically.
- **Monthly usage & disk stats.** `GET /api/stats` now reports `monthly_usage_used/limit/query/processing` and `disk_free_mb`/`disk_total_mb`; ProcessingTab renders a usage meter (amber ≥80%, red when exhausted) and a disk-free KPI when present.
- **`event: shutdown` SSE frame.** On rolling restarts the backend ends active streams with `event: shutdown` instead of a dead socket. `askQuestionStream` transparently resubmits (max 2 reconnects, same `X-Request-ID`); `onReconnect` clears the partial assistant message so the regenerated answer streams clean.
  Actual consumer gate: `scripts/chat-shutdown-journey.ts <fresh-output> <fresh-id>
  http|browser` with owned root-backed TMPDIR; types in `scripts/tsconfig.chat-shutdown.json`.
  Raw shutdown after partial content, held content-free retries, exhaustion and exact
  HTTP/SQLite history/opaque memory are verified through Chromium, with settled/legacy
  and direct feedback/regenerate controls. Replay IDs remain stable; explicit new user
  actions get fresh IDs. Receipt: `docs/regeneration/records/2026-10-02-ask-shutdown.md`.
- **`X-Request-ID` correlation.** The client generates one id per user action (one per stream, stable across shutdown reconnects); every proxy route reuses-or-mints it, forwards it upstream, and echoes it on the response. The admin client (`src/lib/backend/index.ts`) mints one per call. Lines across chat → backend → cortex-helper share one id (`LOG_FORMAT=json` upstream).
- **Retry wrapper.** `apiFetch` retries 3 attempts with exponential backoff + jitter (0.5–4s): GETs on connect failure and 5xx; non-GETs only on fetch rejection (no response received — the browser approximation of connect-failure-before-send). Never on 429.
- **Collections cache.** `GET /api/collections` has no pagination upstream (verified); `fetchCollections` caches client-side for 60s with in-flight dedup.
- **Titles.** Chat titles come from the first user message (no LLM call) and are guarded once-per-session via `titleGeneratedRef` — nothing regenerates on reconnect/replay, so no tenant LLM budget is burned.
- **Keep `Accept-Encoding: identity`** on the writer request (`llmHeaders` in `src/lib/backend/v2-chat.ts`). The v-next nginx config disables buffering on `/api/ask/stream`, which will make it redundant once deployed everywhere — but it stays harmless; don't remove it this cycle.
- **Answer-quality flags (backend 2026-09-03).** The `done` frame carries `refused: true` when the stream was the prompt-injection safe refusal (the refusal `content` frame carries it too) and `truncated: true` when the writer hit its output-token cap; the non-streaming `/api/ask` response has the same two fields plus `finish_reason`. `askQuestionStream` folds them into `onDone(flags)`, `page.tsx` stamps `refused`/`truncated` on the message (persisted in metadata like `feedback`, accepted by the chats PATCH schema), and `MessageBubble` shows a neutral notice under the answer. Older backends send no flag — `isRefusalText()` (`src/lib/answer-flags.ts`) matches the canned text as a fallback. **`refusal_source` (backend 2026-09-15+)** rides beside `refused` (`heuristic` = regex validator, `classifier` = prompt-guard model, `model` = the writer emitted the deflection itself) and is stamped as `refusalSource`; the notice then names the safeguard ("Prompt guard" mono label) and, for the classifier, says it may be a false positive — the guard sees only the bare question and is known to flag ordinary phrasings ("where are the docs deployed?"). Since that backend release the gates also run on the non-streaming `POST /api/ask`, so "Stream responses" off no longer bypasses them. The personality generator skips refused research answers via the same flag.
- **`session_id` never goes upstream.** Since backend 1.2.0 `session_id` is a real ask-request field (server-side sessions): a foreign id gets 403 (`ENABLE_SESSIONS` off) or 400 `session_conflict` (with client-carried history/memory). The chat uses the field for its own live-turn relay, so BOTH ask paths strip `session_id`, `assistant_id`, `project_id` before any Cortex call — the streaming engine and the generic `/api/ask` (the path taken when "Stream responses" is off). Both strip lists live in `src/lib/backend/chat-routes.ts`; keep them in sync (structural gate: `tests/proxy-strip-parity.test.ts`).
- **No-content documents (backend 2026-08-15).** `GET /api/documents` items may carry `content_status` (`empty` | `encrypted`) + `content_note` on a `completed` document (zero-byte / zero-page / password-protected source — chunkless, invisible to retrieval, terminal). DocumentsTab shows a grey "No content"/"Protected" chip beside the status with the note as tooltip and excludes these from the degraded heuristic (upstream leaves `entity_count` unset for them, but don't rely on that).

## Collection Scoping (user-facing)

- Chat and Deep Research default to searching **all collections the user has access to** (i.e. the scope of their group's chat key). No `collection_id` is sent — the backend filters by key scope.
- Streaming delegates collection authorization to that backend key; generic ask
  also rejects an explicitly off-scope collection locally. Distinguish the two
  effect boundaries in evaluations rather than adding a new permission rule.
- Project membership scopes **context injection**, not permission to ask generally.
  An inaccessible `project_id` adds no project instructions; `/api/ask/stream` still
  uses the authenticated caller's group key. The relay target is separately guarded
  by `canReadChatSession`. Chat reads/saves and new event-feed admission return404
  when a former non-author member no longer has a grant. An author retains their own
  chat access. Do not turn a synthetic stale project ID into a blanket ask403 gate.
  Executed sharing/consumer scope: `docs/regeneration/records/2026-10-02-project-sharing.md`.
- Users can narrow to a single collection via the settings panel (gear icon).
- The scope indicator in `ChatInput` shows the resolved collection name or "Searching across all collections".
