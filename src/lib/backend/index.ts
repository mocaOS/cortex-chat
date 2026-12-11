import "server-only";

// Typed client for the Cortex v2 HTTP daemon (`mocaOS/cortex-app`).
//
// Every admin/orchestration call rides the admin-tier key from env
// (BACKEND_ADMIN_API_KEY) unless the caller supplies a narrower key — e.g. a
// group's read key for recall, or a user's content key for ingest. The v2
// surface lives under /v1/* plus the unauthenticated-for-loopback /health; the
// exported function names and return shapes stay the ones this app's routes and
// admin UI already consume so downstream code upgrades without a rewrite.

// Single source of truth for the Cortex backend URL. CORTEX_API_URL is the
// canonical name; deprecated aliases (NEXT_PUBLIC_API_URL, LIBRARY_API_URL)
// are mirrored onto it at boot in src/instrumentation.ts. Cortex v2's default
// daemon port is 8787.
export function getBackendUrl(): string {
  return (process.env.CORTEX_API_URL || "http://localhost:8787").replace(/\/+$/, "");
}

// --- LLM (OpenAI-compatible; Venice in production) -------------------------

export interface LlmConfig {
  /** Base URL including the version segment, e.g. https://api.venice.ai/api/v1 */
  baseUrl: string;
  /** Bearer key. Optional: a LAN router can be keyless. */
  apiKey: string | null;
  model: string;
}

const DEFAULT_LLM_BASE_URL = "https://api.venice.ai/api/v1";
const DEFAULT_LLM_MODEL = "deepseek-v4-1-flash-1017-uncensored";

/** True when the endpoint is Venice's hosted API. */
export function isVeniceEndpoint(baseUrl: string): boolean {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    return hostname === "venice.ai" || hostname.endsWith(".venice.ai");
  } catch {
    return false;
  }
}

/** Writer/synthesis model configuration. All fields are env-driven. */
export function getLlmConfig(): LlmConfig {
  const baseUrl = (process.env.LLM_BASE_URL?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/+$/, "");
  const apiKey = process.env.LLM_API_KEY?.trim() || null;
  const model = process.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  return { baseUrl, apiKey, model };
}

// --- Errors -----------------------------------------------------------------

export class BackendError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    /** `Retry-After` from the upstream response, preserved for the client. */
    public retryAfter?: string
  ) {
    super(message);
    this.name = "BackendError";
  }
}

function adminKey(): string {
  const k = process.env.BACKEND_ADMIN_API_KEY;
  if (!k) {
    throw new Error(
      "BACKEND_ADMIN_API_KEY is required to perform admin operations against Cortex."
    );
  }
  return k;
}

// Admin metadata calls must never freeze a Next worker when the daemon hangs.
const DEFAULT_TIMEOUT_MS = 15_000;
const INGEST_TIMEOUT_MS = 120_000;
const RECALL_TIMEOUT_MS = 60_000;

interface CallOptions {
  apiKey?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function requestSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function call<T>(path: string, init?: RequestInit, options?: CallOptions): Promise<T> {
  const url = /^https?:\/\//i.test(path) ? path : `${getBackendUrl()}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      // Correlation id — the daemon echoes it and logs it with the request.
      "X-Request-ID": crypto.randomUUID(),
      "X-API-Key": options?.apiKey ?? adminKey(),
      ...init?.headers,
    },
    signal: requestSignal(options?.timeoutMs ?? DEFAULT_TIMEOUT_MS, options?.signal),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let code: string | undefined;
    try {
      const parsed = JSON.parse(body) as { code?: unknown };
      if (typeof parsed.code === "string") code = parsed.code;
    } catch {
      // non-JSON error body (e.g. a proxy HTML page)
    }
    throw new BackendError(
      `Cortex backend ${init?.method ?? "GET"} ${path} -> ${res.status}: ${body.slice(0, 400)}`,
      res.status,
      code,
      res.headers.get("Retry-After") ?? undefined
    );
  }
  if (res.status === 204) return undefined as T;
  const contentType = res.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

// --- Health -----------------------------------------------------------------

export interface BackendHealth {
  status?: string;
  version?: string;
  engine?: string;
  scopes?: number;
  evidenceCount?: number;
  beliefCount?: number;
  models?: Record<string, unknown>;
  capabilities?: BackendCapabilities;
  [k: string]: unknown;
}

export async function getBackendHealth(): Promise<BackendHealth> {
  return call<BackendHealth>("/health");
}

// --- Scopes (mapped as collections) -----------------------------------------

export type BackendScopeKind = "private" | "team" | "org";

export interface BackendCollection {
  id: string;
  name: string;
  description?: string;
  document_count?: number;
  entity_count?: number;
  belief_count?: number;
  relationship_count?: number;
  contested_count?: number;
  kind?: BackendScopeKind;
}

interface V2ScopeStats {
  id: string;
  name: string;
  kind?: BackendScopeKind;
  counts?: {
    evidence?: number;
    beliefs?: number;
    contested?: number;
    retractedEvidence?: number;
    entities?: number;
    relations?: number;
  };
}

function mapScope(scope: V2ScopeStats): BackendCollection {
  const counts = scope.counts ?? {};
  return {
    id: scope.id,
    name: scope.name,
    document_count: counts.evidence ?? 0,
    entity_count: counts.entities ?? 0,
    belief_count: counts.beliefs ?? 0,
    relationship_count: counts.relations ?? 0,
    contested_count: counts.contested ?? 0,
    kind: scope.kind,
  };
}

/** Cortex v2 scope ids are prefixed `scope:`. Ensure exactly one prefix. */
export function ensureScopePrefix(id: string): string {
  const bare = id.trim().replace(/^scope:/i, "");
  return `scope:${bare}`;
}

/** Deterministic scope id from a human name: "Team Docs" -> "scope:team-docs". */
export function slugifiedScopeId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/^scope:/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
  return ensureScopePrefix(slug || "scope");
}

export async function listBackendCollections(apiKey?: string): Promise<BackendCollection[]> {
  const data = await call<{ scopes?: V2ScopeStats[] }>("/v1/scopes/stats", undefined, {
    apiKey,
  });
  return (Array.isArray(data.scopes) ? data.scopes : []).map(mapScope);
}

export function createCollection(input: {
  name: string;
  description?: string;
}): Promise<BackendCollection>;
export function createCollection(
  name: string,
  description?: string
): Promise<BackendCollection>;
export async function createCollection(
  nameOrInput: string | { name: string; description?: string },
  description?: string
): Promise<BackendCollection> {
  const name = typeof nameOrInput === "string" ? nameOrInput : nameOrInput.name;
  const desc = typeof nameOrInput === "string" ? description : nameOrInput.description;
  const scope = await call<{ scope?: V2ScopeStats }>("/v1/scopes", {
    method: "POST",
    body: JSON.stringify({
      id: slugifiedScopeId(name),
      name,
      ...(desc ? { description: desc } : {}),
    }),
  });
  return mapScope(scope.scope ?? { id: slugifiedScopeId(name), name });
}

export function renameCollection(
  id: string,
  patch: { name: string; description?: string }
): Promise<BackendCollection>;
export function renameCollection(
  id: string,
  name: string,
  description?: string
): Promise<BackendCollection>;
export async function renameCollection(
  id: string,
  patchOrName: string | { name: string; description?: string },
  description?: string
): Promise<BackendCollection> {
  const name = typeof patchOrName === "string" ? patchOrName : patchOrName.name;
  const desc = typeof patchOrName === "string" ? description : patchOrName.description;
  const scope = await call<{ scope?: V2ScopeStats }>(
    `/v1/scopes/${encodeURIComponent(ensureScopePrefix(id))}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name, ...(desc ? { description: desc } : {}) }),
    }
  );
  return mapScope(scope.scope ?? { id: ensureScopePrefix(id), name });
}

/**
 * Cortex v2 has no hard scope delete: scopes are the policy container that
 * signs evidence, so dropping the row would orphan provenance. Deleting a
 * collection here retracts every active chunk of every document in the scope
 * through the audited `DELETE /v1/documents` path (tombstones, derivation
 * repair and the audit chain all apply). The now-empty scope remains visible;
 * that is honest — the alternative would silently pretend a signed container
 * never existed.
 */
export async function deleteCollection(id: string): Promise<void> {
  const scopeId = ensureScopePrefix(id);
  if (scopeId === "scope:private") {
    throw new BackendError(
      "The default private scope cannot be deleted; it is the daemon's fallback scope.",
      400,
      "scope.system"
    );
  }
  // Idempotent: a scope that is already gone is a successful delete.
  try {
    await call(`/v1/scopes/${encodeURIComponent(scopeId)}`);
  } catch (err) {
    if (err instanceof BackendError && err.status === 404) return;
    throw err;
  }
  for (let page = 0; page < 100; page++) {
    const { documents } = await listDocuments({ scope: scopeId, limit: 200 });
    if (documents.length === 0) return;
    for (const doc of documents) {
      const sourceUri = doc.sourceUri ?? doc.id;
      if (!sourceUri) continue;
      await deleteDocument(sourceUri, scopeId, "collection deleted");
    }
    if (documents.length < 200) return;
  }
}

// --- Documents --------------------------------------------------------------

export interface BackendDocument {
  /** v1-compatible alias of sourceUri (the stable document identity). */
  id: string;
  sourceUri?: string;
  filename?: string;
  title?: string;
  source?: string;
  sourceType?: string;
  format?: string;
  collection_id?: string | null;
  chunkCount?: number;
  totalBytes?: number;
  recordedAt?: number;
  enrichmentStatus?: string;
  enrichedChunks?: number;
  embeddedChunks?: number;
  skippedLowSignalChunks?: number;
  lastEnrichedAt?: number;
  enrichmentModel?: string;
  /** v1 lifecycle state derived from the v2 Tier A–D classification. */
  status?: string;
  /** Exact v2 Tier A–D enrichment state (tier_d | partial | embedded | basic | …). */
  enrichment_status?: string;
  chunk_count?: number;
  processing_progress?: number;
  created_at?: string;
  updated_at?: string;
  // Degraded-document signals (v1 contract, kept for DocumentsTab).
  entity_count?: number;
  unembedded_chunk_count?: number;
  injection_flagged?: boolean;
  injection_reason?: string;
  [k: string]: unknown;
}

export interface BackendDocumentCoverage {
  totalDocuments?: number;
  tierDDocuments?: number;
  partialDocuments?: number;
  embeddedDocuments?: number;
  basicDocuments?: number;
  skippedLowSignalDocuments?: number;
  unenrichedDocuments?: number;
  totalChunks?: number;
  embeddedChunks?: number;
  enrichedChunks?: number;
  skippedLowSignalChunks?: number;
  unenrichedChunks?: number;
  graphComplete?: boolean;
  [k: string]: unknown;
}

interface V2Document {
  sourceUri: string;
  filename?: string;
  title?: string;
  sourceType?: string;
  format?: string;
  chunkCount?: number;
  totalBytes?: number;
  recordedAt?: number;
  enrichmentStatus?: string;
  enrichedChunks?: number;
  embeddedChunks?: number;
  skippedLowSignalChunks?: number;
  lastEnrichedAt?: number;
  enrichmentModel?: string;
  [k: string]: unknown;
}

function isoOrUndefined(ms: number | undefined): string | undefined {
  return typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

function mapDocument(doc: V2Document, scopeId?: string): BackendDocument {
  const identifier = doc.sourceUri;
  const enrichmentStatus = doc.enrichmentStatus;
  // v1 chips consume a lifecycle state, v2 badges consume the Tier A–D state.
  // Keep both: `status` says whether the document is settled, and
  // `enrichment_status` carries the exact Tier-D classification.
  const completed =
    enrichmentStatus === "tier_d" ||
    enrichmentStatus === "embedded" ||
    enrichmentStatus === "basic" ||
    enrichmentStatus === "skipped_low_signal";
  const status = enrichmentStatus ? (completed ? "completed" : "processing") : "completed";
  const chunkCount = doc.chunkCount ?? 0;
  const embeddedChunks = doc.embeddedChunks ?? 0;
  return {
    ...doc,
    id: identifier,
    sourceUri: identifier,
    source: identifier,
    filename: doc.filename,
    title: doc.title,
    sourceType: doc.sourceType,
    collection_id: scopeId ?? null,
    chunkCount,
    chunk_count: chunkCount,
    status,
    enrichmentStatus,
    enrichment_status: enrichmentStatus,
    unembedded_chunk_count: Math.max(0, chunkCount - embeddedChunks),
    recordedAt: doc.recordedAt,
    created_at: isoOrUndefined(doc.recordedAt),
    updated_at: isoOrUndefined(doc.lastEnrichedAt),
  };
}

const ENRICHMENT_FILTERS = new Set([
  "all",
  "tier_d",
  "enriched",
  "unenriched",
  "gaps",
  "partial",
  "embedded",
  "basic",
  "skipped_low_signal",
]);

export interface ListDocumentsParams {
  limit?: number;
  offset?: number;
  /** v1 name for the scope filter. */
  collection_id?: string;
  scope?: string;
  /** v1 lifecycle status; passed through only when it is a v2 enrichment filter. */
  status?: string;
  q?: string;
  query?: string;
  sourceType?: string;
  enrichment?: string;
}

export async function listDocuments(
  params: ListDocumentsParams = {},
  apiKey?: string
): Promise<{ documents: BackendDocument[]; total?: number; coverage?: BackendDocumentCoverage }> {
  const qs = new URLSearchParams();
  const scope = params.scope ?? params.collection_id;
  if (scope) qs.set("scope", ensureScopePrefix(scope));
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const q = params.q ?? params.query;
  if (q) qs.set("q", q);
  if (params.sourceType) qs.set("sourceType", params.sourceType);
  const enrichment =
    params.enrichment ?? (params.status && ENRICHMENT_FILTERS.has(params.status) ? params.status : undefined);
  if (enrichment) qs.set("enrichment", enrichment);
  const suffix = qs.toString() ? `?${qs}` : "";
  const data = await call<{
    documents?: V2Document[];
    total?: number;
    coverage?: BackendDocumentCoverage;
  }>(`/v1/documents${suffix}`, undefined, { apiKey });
  return {
    documents: (Array.isArray(data.documents) ? data.documents : []).map((doc) =>
      mapDocument(doc, scope ? ensureScopePrefix(scope) : undefined)
    ),
    total: data.total,
    coverage: data.coverage,
  };
}

export async function deleteDocument(
  sourceUri: string,
  scopeId?: string,
  reason?: string
): Promise<unknown> {
  if (!sourceUri) throw new BackendError("sourceUri is required", 400, "invalid_request");
  return call(
    `/v1/documents`,
    {
      method: "DELETE",
      body: JSON.stringify({
        sourceUri,
        ...(scopeId ? { scope: ensureScopePrefix(scopeId) } : {}),
        ...(reason ? { reason } : {}),
      }),
    },
    { timeoutMs: INGEST_TIMEOUT_MS }
  );
}

export async function reprocessDocument(
  sourceUri: string,
  scopeId?: string
): Promise<unknown> {
  return triggerEnrich({ scopeId, sourceUri });
}

/** Scope-wide incremental Tier D pass (what v1's process-pending became). */
export async function processPendingDocuments(scopeId?: string): Promise<unknown> {
  return triggerEnrich({ scopeId });
}

export async function reembedScope(scopeId?: string): Promise<unknown> {
  return triggerReembed(scopeId);
}

// --- Evidence ---------------------------------------------------------------

export interface BackendEvidenceRecord {
  id: string;
  content?: string | null;
  status?: string;
  seq?: number;
  recordedAt?: number;
  sourceUri?: string;
  source_uri?: string;
  integrity?: string;
  standing?: string;
  metadata?: Record<string, unknown> | null;
  [k: string]: unknown;
}

interface EvidenceEnvelope {
  evidence?: BackendEvidenceRecord;
  items?: BackendEvidenceRecord[];
  sourceUri?: string;
  [k: string]: unknown;
}

export async function getEvidenceById(
  id: string,
  apiKey?: string
): Promise<BackendEvidenceRecord> {
  const data = await call<EvidenceEnvelope>(
    `/v1/evidence/${encodeURIComponent(id)}`,
    undefined,
    { apiKey }
  );
  if (!data.evidence) {
    throw new BackendError(`Evidence ${id} not found`, 404, "evidence.not_found");
  }
  return data.evidence;
}

export async function getEvidenceBySource(
  sourceUri: string,
  scopeId?: string,
  apiKey?: string,
  limit = 200
): Promise<BackendEvidenceRecord[]> {
  const qs = new URLSearchParams({ sourceUri, limit: String(limit) });
  if (scopeId) qs.set("scope", ensureScopePrefix(scopeId));
  const data = await call<EvidenceEnvelope>(`/v1/evidence/by-source?${qs}`, undefined, {
    apiKey,
  });
  return Array.isArray(data.items) ? data.items : [];
}

function chunkOrdinal(record: BackendEvidenceRecord): number | undefined {
  const meta = record.metadata ?? {};
  const raw = meta.chunkIndex ?? meta.chunk_index;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  return undefined;
}

/**
 * Structural chunks carry a heading breadcrumb (`Guide > Install`) ahead of the
 * body — navigation, not source text. Mirrors the daemon's own snippet cleaner.
 */
export function stripBreadcrumb(content: string): string {
  const text = content.replace(/\r\n?/g, "\n").trim();
  const split = text.indexOf("\n\n");
  if (split > 0 && split <= 200) {
    const head = text.slice(0, split);
    if (head.includes(" > ") || /^#{1,6}\s/.test(head)) {
      return text.slice(split + 2).trim();
    }
  }
  return text;
}

function filenameFromSourceUri(sourceUri: string): string {
  const stripped = sourceUri.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const segments = stripped.split(/[\\/]+/).filter((segment) => segment.length > 0);
  return segments[segments.length - 1] || sourceUri || "untitled";
}

/**
 * Reassemble a whole source document from its evidence chunks — either from a
 * cited evidence id (`ev_*`) or directly from a `sourceUri`.
 *
 * Returns the exact `DocumentContent` shape `SourceModal.tsx` consumes
 * (`{ id, filename, chunks: [{ id, content, chunk_index }] }`), plus the
 * resolved sourceUri. Reading order is chunkIndex -> seq -> recordedAt, never
 * recall order.
 */
export async function assembleDocumentContent(
  idOrSourceUri: string,
  apiKey?: string,
  scopeId?: string
): Promise<{
  id: string;
  filename: string;
  sourceUri: string;
  chunks: { id: string; content: string; chunk_index: number }[];
}> {
  const looksLikeEvidenceId = /^ev[_-]/i.test(idOrSourceUri);
  let anchor: BackendEvidenceRecord | undefined;
  if (looksLikeEvidenceId) {
    anchor = await getEvidenceById(idOrSourceUri, apiKey);
  }
  const sourceUri =
    anchor?.sourceUri ??
    anchor?.source_uri ??
    (!looksLikeEvidenceId ? idOrSourceUri : undefined);

  let records: BackendEvidenceRecord[] = [];
  if (sourceUri) {
    records = await getEvidenceBySource(sourceUri, scopeId, apiKey, 500);
  }
  if (records.length === 0 && anchor) records = [anchor];
  if (!anchor) anchor = records[0];

  const seen = new Set<string>();
  const ordered = [...records]
    .sort((a, b) => {
      const ai = chunkOrdinal(a);
      const bi = chunkOrdinal(b);
      if (ai !== undefined && bi !== undefined && ai !== bi) return ai - bi;
      if (ai !== undefined && bi === undefined) return -1;
      if (ai === undefined && bi !== undefined) return 1;
      const as = typeof a.seq === "number" ? a.seq : Number.NaN;
      const bs = typeof b.seq === "number" ? b.seq : Number.NaN;
      if (Number.isFinite(as) && Number.isFinite(bs) && as !== bs) return as - bs;
      const ar = typeof a.recordedAt === "number" ? a.recordedAt : Number.NaN;
      const br = typeof b.recordedAt === "number" ? b.recordedAt : Number.NaN;
      if (Number.isFinite(ar) && Number.isFinite(br)) return ar - br;
      return 0;
    })
    .filter((record) => {
      if (seen.has(record.id)) return false;
      seen.add(record.id);
      return true;
    });

  const chunks = ordered.map((record, position) => ({
    id: record.id,
    content: stripBreadcrumb(record.content ?? ""),
    chunk_index: chunkOrdinal(record) ?? position,
  }));

  const metaFilename =
    typeof anchor?.metadata?.filename === "string" ? anchor.metadata.filename : undefined;
  const filename =
    metaFilename ||
    (sourceUri ? filenameFromSourceUri(sourceUri) : idOrSourceUri) ||
    idOrSourceUri;

  return {
    id: anchor?.id ?? idOrSourceUri,
    filename,
    sourceUri: sourceUri ?? idOrSourceUri,
    chunks,
  };
}

// --- Ingest & tasks ---------------------------------------------------------

export interface IngestFileInput {
  name: string;
  text?: string;
  contentBase64?: string;
}

export interface IngestBatchOptions {
  scopeId?: string;
  chunk?: boolean;
  apiKey?: string;
  timeoutMs?: number;
}

export async function ingestFilesBatch(
  files: IngestFileInput[],
  opts: IngestBatchOptions = {}
): Promise<{ jobId?: string; [k: string]: unknown }> {
  return call(
    "/v1/ingest/batch",
    {
      method: "POST",
      body: JSON.stringify({
        ...(opts.scopeId ? { scopeId: ensureScopePrefix(opts.scopeId) } : {}),
        chunk: opts.chunk ?? true,
        files,
      }),
    },
    { apiKey: opts.apiKey, timeoutMs: opts.timeoutMs ?? INGEST_TIMEOUT_MS }
  );
}

export interface EnrichOptions {
  scopeId?: string;
  /** One document only (per-document "Enrich" / post-upload targeted pass). */
  sourceUri?: string;
  mode?: "full" | "communities";
  concurrency?: number;
  apiKey?: string;
}

/** Start background LLM graph enrichment (`POST /v1/enrich`). */
export async function triggerEnrich(
  optsOrScope: EnrichOptions | string = {}
): Promise<unknown> {
  const opts: EnrichOptions =
    typeof optsOrScope === "string" ? { scopeId: optsOrScope } : optsOrScope;
  return call(
    "/v1/enrich",
    {
      method: "POST",
      body: JSON.stringify({
        ...(opts.scopeId ? { scope: ensureScopePrefix(opts.scopeId) } : {}),
        ...(opts.sourceUri ? { sourceUri: opts.sourceUri } : {}),
        ...(opts.mode ? { mode: opts.mode } : {}),
        ...(opts.concurrency ? { concurrency: opts.concurrency } : {}),
      }),
    },
    { apiKey: opts.apiKey, timeoutMs: INGEST_TIMEOUT_MS }
  );
}

/** Start an asynchronous vector backfill (`POST /v1/reembed`). */
export async function triggerReembed(scopeId?: string): Promise<unknown> {
  return call(
    "/v1/reembed",
    {
      method: "POST",
      body: JSON.stringify({ ...(scopeId ? { scope: ensureScopePrefix(scopeId) } : {}) }),
    },
    { timeoutMs: INGEST_TIMEOUT_MS }
  );
}

export async function abortEnrich(scopeId?: string): Promise<unknown> {
  return call("/v1/enrich/abort", {
    method: "POST",
    body: JSON.stringify({ ...(scopeId ? { scope: ensureScopePrefix(scopeId) } : {}) }),
  });
}

export async function abortReembed(scopeId?: string): Promise<unknown> {
  return call("/v1/reembed/abort", {
    method: "POST",
    body: JSON.stringify({ ...(scopeId ? { scope: ensureScopePrefix(scopeId) } : {}) }),
  });
}

export interface BackendTask {
  id: string;
  status?: string;
  kind?: string;
  type?: string;
  progress?: number;
  progress_percent?: number;
  message?: string;
  error?: string;
  result?: { imported: number; failed: number; total: number };
  total?: number;
  processed?: number;
  failed?: number;
  created_at?: string;
  updated_at?: string;
  [k: string]: unknown;
}

interface IngestJob {
  id?: string;
  jobId?: string;
  kind?: string;
  status?: string;
  totalFiles?: number;
  accepted?: number;
  processedFiles?: number;
  evidenceCount?: number;
  failedFiles?: number;
  duplicateFiles?: number;
  blockedFiles?: number;
  errors?: unknown[];
  createdAt?: number;
  startedAt?: number;
  finishedAt?: number;
  [k: string]: unknown;
}

interface EnrichProgress {
  phase?: string;
  // Enrichment reports chunk counters; re-embedding reports generic ones.
  totalChunks?: number;
  processedChunks?: number;
  skippedChunks?: number;
  failedChunks?: number;
  total?: number;
  processed?: number;
  failed?: number;
  [k: string]: unknown;
}

function normalizeJobStatus(status: string | undefined): string | undefined {
  if (!status) return status;
  if (status === "running" || status === "queued" || status === "pending") return "running";
  if (status === "completed" || status === "complete") return "completed";
  if (status === "cancelled" || status === "canceled") return "cancelled";
  if (status === "failed" || status === "error") return "failed";
  return status;
}

function normalizeIngestTask(job: IngestJob, fallbackId: string): BackendTask {
  const total = job.totalFiles ?? job.accepted ?? 0;
  const processed = job.processedFiles ?? 0;
  const failed = job.failedFiles ?? 0;
  const progress = total > 0 ? Math.round((processed / total) * 100) : job.status === "completed" ? 100 : 0;
  return {
    ...job,
    id: job.id ?? job.jobId ?? fallbackId,
    status: normalizeJobStatus(job.status),
    kind: job.kind ?? "ingest",
    progress,
    progress_percent: progress,
    total,
    processed,
    failed,
    result: {
      imported: Math.max(0, processed - failed),
      failed,
      total,
    },
    ...(job.errors && job.errors.length > 0 && !job.status?.match(/completed/i)
      ? { error: JSON.stringify(job.errors).slice(0, 400) }
      : {}),
    created_at: isoOrUndefined(job.createdAt),
    updated_at: isoOrUndefined(job.finishedAt ?? job.startedAt),
  };
}

function finiteNumber(...values: unknown[]): number {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return 0;
}

function normalizeEnrichTask(
  body: Record<string, unknown>,
  fallbackId: string,
  kind: "enrich" | "reembed" = "enrich"
): BackendTask {
  const job = (body.job as Record<string, unknown> | undefined) ?? body;
  const progress = (job.progress as EnrichProgress | undefined) ?? (body.progress as EnrichProgress | undefined);
  const rawStatus = typeof job.status === "string" ? job.status : (body.status as string | undefined);
  const status = normalizeJobStatus(rawStatus);
  // Enrichment uses totalChunks/processedChunks/failedChunks; re-embedding
  // reports the shorter total/processed/failed names.
  const total = finiteNumber(progress?.total, progress?.totalChunks);
  const processed = finiteNumber(progress?.processed, progress?.processedChunks);
  const failed = finiteNumber(progress?.failed, progress?.failedChunks);
  const percent =
    total > 0 ? Math.round((processed / total) * 100) : status === "completed" ? 100 : 0;
  const counts = (body.counts as Record<string, unknown> | undefined) ?? {};
  return {
    ...job,
    id: (job.jobId as string | undefined) ?? (body.jobId as string | undefined) ?? fallbackId,
    status,
    kind,
    progress: percent,
    progress_percent: percent,
    message: typeof progress?.phase === "string" ? progress.phase : undefined,
    total,
    processed,
    failed,
    result: {
      imported: typeof counts.entities === "number" ? counts.entities : processed,
      failed,
      total,
    },
    error: typeof job.error === "string" ? job.error : (body.error as string | undefined),
  };
}

export async function getTask(jobId: string, apiKey?: string): Promise<BackendTask> {
  if (/^reembed[_-]/i.test(jobId)) {
    const data = await call<Record<string, unknown>>(
      `/v1/reembed/status?jobId=${encodeURIComponent(jobId)}`,
      undefined,
      { apiKey }
    );
    return normalizeEnrichTask(data, jobId, "reembed");
  }
  const preferEnrich = /^enrich[_-]/i.test(jobId);
  if (!preferEnrich) {
    try {
      const data = await call<{ job?: IngestJob } & IngestJob>(
        `/v1/ingest/status?jobId=${encodeURIComponent(jobId)}`,
        undefined,
        { apiKey }
      );
      return normalizeIngestTask(data.job ?? data, jobId);
    } catch (err) {
      // An id from another job family (enrich_*) is not an ingest job.
      if (!(err instanceof BackendError) || err.status !== 404) throw err;
    }
  }
  const data = await call<Record<string, unknown>>(
    `/v1/enrich/status?jobId=${encodeURIComponent(jobId)}`,
    undefined,
    { apiKey }
  );
  return normalizeEnrichTask(data, jobId);
}

async function activeBackgroundTasks(
  filterStatus: string | undefined,
  apiKey?: string
): Promise<BackendTask[]> {
  const wanted = normalizeJobStatus(filterStatus);
  if (wanted && wanted !== "running") return [];
  const tasks: BackendTask[] = [];
  for (const kind of ["enrich", "reembed"] as const) {
    try {
      const data = await call<Record<string, unknown>>(`/v1/${kind}/status`, undefined, {
        apiKey,
      });
      const task = normalizeEnrichTask(
        data,
        (data.jobId as string | undefined) ?? `${kind}_active`,
        kind
      );
      if (task.status === "running") tasks.push(task);
    } catch (err) {
      // No job for the default scope is a normal status answer.
      if (!(err instanceof BackendError && err.status === 404)) throw err;
    }
  }
  return tasks;
}

export async function listTasks(
  params: { status?: string; limit?: number; offset?: number } = {},
  apiKey?: string
): Promise<BackendTask[]> {
  const requestedLimit = params.limit ?? 20;
  // Filtering happens after the daemon's page, so fetch enough rows that a
  // status filter cannot miss older matches on a busy instance.
  const fetchLimit = params.status
    ? Math.min(200, Math.max(requestedLimit * 4, 100))
    : requestedLimit;
  const qs = new URLSearchParams({ limit: String(fetchLimit) });
  const data = await call<{ jobs?: IngestJob[] }>(
    `/v1/ingest/jobs?${qs}`,
    undefined,
    { apiKey }
  );
  const ingestTasks = (Array.isArray(data.jobs) ? data.jobs : []).map((job) =>
    normalizeIngestTask(job, job.id ?? "job")
  );
  const active = await activeBackgroundTasks(params.status, apiKey);
  const combined = [...active, ...ingestTasks];
  const wanted = normalizeJobStatus(params.status);
  const filtered = wanted
    ? combined.filter((task) => task.status === wanted)
    : combined;
  const offset = params.offset ?? 0;
  return filtered.slice(
    offset,
    params.limit != null ? offset + params.limit : undefined
  );
}

// --- Graph & stats ----------------------------------------------------------

export interface BackendCapabilities {
  tier?: string;
  tierLabel?: string;
  reranker?: { active?: boolean; mode?: string; model?: string | null };
  embeddings?: { active?: boolean; mode?: string; model?: string | null; concurrency?: number };
  llmIngestion?: {
    active?: boolean;
    model?: string | null;
    concurrency?: number;
    autoEnrich?: boolean;
  };
  lazyEnrich?: { enabled?: boolean; queued?: number };
  [k: string]: unknown;
}

export interface BackendGraphStatus {
  entity_count?: number;
  within_document_relationship_count?: number;
  cross_document_relationship_count?: number;
  relationship_count?: number;
  community_count?: number;
  belief_count?: number;
  document_count?: number;
  chunk_count?: number;
  err?: number;
  steps?: {
    entity_extraction?: { status?: string; progress?: number; [k: string]: unknown };
    relationship_analysis?: { status?: string; progress?: number; [k: string]: unknown };
    community_detection?: { status?: string; progress?: number; [k: string]: unknown };
    [k: string]: unknown;
  };
  stats?: unknown;
  enrichment?: unknown;
  [k: string]: unknown;
}

interface V2GraphStats {
  documents?: number;
  evidence?: number;
  beliefs?: number;
  entities?: number;
  relations?: number;
  communities?: number;
  communityCount?: number;
  connectedEntities?: number;
  embeddedEvidence?: number;
  enrichedEvidence?: number;
  skippedLowSignalEvidence?: number;
  unenrichedEvidence?: number;
  enrichedDocuments?: number;
  unenrichedDocuments?: number;
  graphComplete?: boolean;
  [k: string]: unknown;
}

async function fetchGraphStats(scopeId?: string): Promise<V2GraphStats> {
  const qs = new URLSearchParams({ mode: "stats" });
  if (scopeId) qs.set("scope", ensureScopePrefix(scopeId));
  const graph = await call<{ stats?: V2GraphStats }>(`/v1/graph?${qs}`);
  return graph.stats ?? {};
}

export async function getGraphStatus(scopeId?: string): Promise<BackendGraphStatus> {
  const stats = await fetchGraphStats(scopeId);
  const enrichQs = new URLSearchParams();
  if (scopeId) enrichQs.set("scope", ensureScopePrefix(scopeId));
  const enrich = await call<Record<string, unknown>>(
    `/v1/enrich/status${enrichQs.toString() ? `?${enrichQs}` : ""}`
  ).catch((err) => {
    // No enrichment job for the scope yet is a normal status answer.
    if (err instanceof BackendError && err.status === 404) return null;
    throw err;
  });
  const enrichJobStatus =
    stillRunning(enrich?.status) ? "running" : enrich?.status === "completed" ? "completed" : "idle";
  const progress =
    typeof enrich?.progress === "object" && enrich.progress
      ? percentOf(enrich.progress as EnrichProgress)
      : 0;
  return {
    entity_count: stats.entities ?? 0,
    relationship_count: stats.relations ?? 0,
    community_count: stats.communities ?? stats.communityCount ?? 0,
    belief_count: stats.beliefs ?? 0,
    document_count: stats.documents ?? 0,
    chunk_count: stats.evidence ?? 0,
    stats,
    enrichment: enrich ?? undefined,
    steps: {
      entity_extraction: { status: enrichJobStatus, progress },
      relationship_analysis: { status: enrichJobStatus, progress },
      community_detection: { status: enrichJobStatus, progress },
    },
  };
}

function stillRunning(status: unknown): boolean {
  return status === "running" || status === "queued" || status === "pending";
}

function percentOf(progress: EnrichProgress): number {
  const total = finiteNumber(progress.total, progress.totalChunks);
  const processed = finiteNumber(progress.processed, progress.processedChunks);
  return total > 0 ? Math.round((processed / total) * 100) : 0;
}

/**
 * Graph-maintenance wrappers retained under their v1 names. Cortex v2 folds
 * relationship analysis / community detection / summarization into the one
 * Tier D enrichment pass, so each maps onto the `/v1/enrich` mode that matches
 * its intent instead of a separate v1 endpoint.
 */
export async function analyzeRelationships(
  input: { collection_id?: string; rebuild?: boolean } = {}
): Promise<unknown> {
  return triggerEnrich({ scopeId: input.collection_id, mode: "full" });
}

export async function detectCommunities(
  input: { collection_id?: string } = {}
): Promise<unknown> {
  return triggerEnrich({ scopeId: input.collection_id, mode: "communities" });
}

export async function summarizeCommunities(scopeId?: string): Promise<unknown> {
  return triggerEnrich({ scopeId, mode: "communities" });
}

/** Accountable prune sweep; the v2 equivalent of the orphan-cleanup action. */
export async function cleanupOrphanedEntities(
  input: { collection_id?: string; dryRun?: boolean } = {}
): Promise<unknown> {
  return call(
    "/v1/prune",
    {
      method: "POST",
      body: JSON.stringify({
        ...(input.collection_id ? { scope: ensureScopePrefix(input.collection_id) } : {}),
        dryRun: input.dryRun ?? false,
      }),
    },
    { timeoutMs: INGEST_TIMEOUT_MS }
  );
}

export interface BackendStats {
  document_count?: number;
  chunk_count?: number;
  entity_count?: number;
  relationship_count?: number;
  community_count?: number;
  belief_count?: number;
  contested_count?: number;
  pending_task_count?: number;
  tier?: string;
  models?: Record<string, unknown>;
  capabilities?: BackendCapabilities;
  // Monthly unit quota (v1 contract; absent on v2 daemons).
  monthly_usage_used?: number;
  monthly_usage_limit?: number;
  monthly_usage_query?: number;
  monthly_usage_processing?: number;
  // Free-disk guardrail telemetry (v1 contract).
  disk_free_mb?: number;
  disk_total_mb?: number;
  [k: string]: unknown;
}

export async function getBackendStats(): Promise<BackendStats> {
  const [health, scopeList] = await Promise.all([
    getBackendHealth(),
    listBackendCollections().catch(() => [] as BackendCollection[]),
  ]);

  let documentCount = 0;
  let chunkCount = 0;
  let communityCount = 0;
  const perScope = await Promise.all(
    scopeList.map(async (scope) => {
      const [page, graph] = await Promise.all([
        listDocuments({ scope: scope.id, limit: 1 }).catch(() => null),
        fetchGraphStats(scope.id).catch(() => null),
      ]);
      return { page, graph };
    })
  );
  for (const { page, graph } of perScope) {
    if (page) {
      documentCount += page.total ?? page.coverage?.totalDocuments ?? 0;
      chunkCount += page.coverage?.totalChunks ?? 0;
    }
    communityCount += graph?.communities ?? graph?.communityCount ?? 0;
  }

  const sum = (key: "entity_count" | "belief_count" | "relationship_count" | "contested_count") =>
    scopeList.reduce((total, scope) => total + (scope[key] ?? 0), 0);

  return {
    document_count: documentCount,
    chunk_count: chunkCount || (typeof health.evidenceCount === "number" ? health.evidenceCount : 0),
    entity_count: sum("entity_count"),
    relationship_count: sum("relationship_count"),
    community_count: communityCount,
    belief_count: sum("belief_count") || (typeof health.beliefCount === "number" ? health.beliefCount : 0),
    contested_count: sum("contested_count"),
    tier: health.capabilities?.tier,
    models: health.models,
    capabilities: health.capabilities,
    version: health.version,
    scopes: health.scopes,
  };
}

// --- API keys ---------------------------------------------------------------

export type BackendPermission = "read" | "manage" | "admin";

export interface BackendKeyCreateInput {
  permission: BackendPermission;
  collection_ids?: string[]; // omitted / empty = all scopes
  label?: string;
  name?: string;
}

export interface BackendKeyCreateResult {
  id: string;
  key: string; // the plaintext secret — only returned once at creation
  permission: BackendPermission;
  collection_ids?: string[];
  name?: string;
}

export interface BackendKeyRecord {
  id: string;
  name: string;
  keyPrefix?: string;
  role: string;
  scopes: string[];
  permission?: BackendPermission;
  isActive?: boolean;
  requestCount?: number;
  lastUsedAt?: number;
  createdAt?: number;
  [k: string]: unknown;
}

function roleForPermission(permission: BackendPermission): string {
  if (permission === "manage") return "ingest";
  return permission;
}

function permissionForRole(role: string | undefined): BackendPermission {
  if (role === "ingest" || role === "write") return "manage";
  if (role === "admin") return "admin";
  return "read";
}

function mapKeyRecord(record: Record<string, unknown>): BackendKeyRecord {
  const scopes = Array.isArray(record.scopes)
    ? (record.scopes as unknown[]).filter((s): s is string => typeof s === "string")
    : [];
  return {
    ...record,
    id: String(record.id ?? ""),
    name: String(record.name ?? ""),
    keyPrefix: typeof record.keyPrefix === "string" ? record.keyPrefix : undefined,
    role: typeof record.role === "string" ? record.role : "read",
    scopes,
    permission: permissionForRole(typeof record.role === "string" ? record.role : undefined),
    isActive: typeof record.isActive === "boolean" ? record.isActive : undefined,
    requestCount: typeof record.requestCount === "number" ? record.requestCount : undefined,
    lastUsedAt: typeof record.lastUsedAt === "number" ? record.lastUsedAt : undefined,
    createdAt: typeof record.createdAt === "number" ? record.createdAt : undefined,
  };
}

export function createBackendKey(
  name: string,
  permission: "read" | "manage",
  collectionIds?: string[]
): Promise<BackendKeyCreateResult>;
export function createBackendKey(input: BackendKeyCreateInput): Promise<BackendKeyCreateResult>;
export async function createBackendKey(
  nameOrInput: string | BackendKeyCreateInput,
  permission?: "read" | "manage",
  collectionIds?: string[]
): Promise<BackendKeyCreateResult> {
  const input: BackendKeyCreateInput =
    typeof nameOrInput === "string"
      ? {
          permission: permission ?? "read",
          collection_ids: collectionIds,
          name: nameOrInput,
        }
      : nameOrInput;
  const scopes = normalizeScopeTokens(input.collection_ids ?? []);
  const name = input.name ?? input.label ?? `cortex-chat-${input.permission}`;
  const data = await call<{ key?: string; record?: Record<string, unknown> }>("/v1/keys", {
    method: "POST",
    body: JSON.stringify({
      name,
      role: roleForPermission(input.permission),
      ...(scopes.length > 0 ? { scopes } : {}),
    }),
  });
  if (!data.key || !data.record) {
    throw new BackendError("Cortex key creation returned no secret", 502, "key.create_failed");
  }
  const record = mapKeyRecord(data.record);
  return {
    id: record.id,
    key: data.key,
    permission: input.permission,
    collection_ids: record.scopes,
    name: record.name,
  };
}

/** Scope tokens are `scope:`-prefixed, except the explicit wildcard `"*"`. */
function normalizeScopeTokens(scopes: string[]): string[] {
  return scopes.map((scope) => (scope === "*" ? "*" : ensureScopePrefix(scope)));
}

export async function updateBackendKey(
  id: string,
  patch: {
    collection_ids?: string[];
    scopes?: string[];
    label?: string;
    name?: string;
    role?: string;
  }
): Promise<void> {
  const scopes = patch.scopes ?? patch.collection_ids;
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.label !== undefined && patch.name === undefined) body.name = patch.label;
  if (scopes !== undefined) body.scopes = normalizeScopeTokens(scopes);
  if (patch.role !== undefined) body.role = patch.role;
  await call(`/v1/keys/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteBackendKey(id: string): Promise<void> {
  await call(`/v1/keys/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function listBackendKeys(includeRevoked = false): Promise<BackendKeyRecord[]> {
  const qs = includeRevoked ? "?includeRevoked=true" : "";
  const data = await call<{ keys?: Record<string, unknown>[] }>(`/v1/keys${qs}`);
  return (Array.isArray(data.keys) ? data.keys : []).map(mapKeyRecord);
}

// --- Recall -----------------------------------------------------------------

export interface CortexRecallItem {
  id: string;
  type?: string;
  kind?: string;
  content?: string;
  statement?: string;
  score?: number;
  sourceUri?: string;
  source_uri?: string;
  integrity?: string;
  standing?: string;
  metadata?: Record<string, unknown> | null;
  [k: string]: unknown;
}

export interface CortexRecallStats {
  returned?: number;
  fusedCandidates?: number;
  elapsedMs?: number;
  [k: string]: unknown;
}

export interface CortexRecallResponse {
  status?: string;
  items?: CortexRecallItem[];
  fencedContext?: string;
  stats?: CortexRecallStats;
  abstentionReason?: string;
  [k: string]: unknown;
}

export interface CortexRecallRequest {
  query: string;
  scopeId?: string;
  /** v1 name for scopeId. */
  collectionId?: string;
  k?: number;
  maxTokens?: number;
  rerank?: boolean;
  useDecomposer?: boolean;
  asOfValid?: number;
  minStanding?: string;
  minRelevance?: number;
  recordTrace?: boolean;
  /** Correlation id forwarded as X-Request-ID (one per user action). */
  requestId?: string;
}

export async function recallCortex(
  req: CortexRecallRequest,
  apiKey?: string
): Promise<CortexRecallResponse> {
  const scope = req.scopeId ?? req.collectionId;
  return call<CortexRecallResponse>(
    "/v1/recall",
    {
      method: "POST",
      ...(req.requestId ? { headers: { "X-Request-ID": req.requestId } } : {}),
      body: JSON.stringify({
        query: req.query,
        ...(scope ? { scopeId: ensureScopePrefix(scope) } : {}),
        ...(req.k != null ? { k: req.k } : {}),
        ...(req.maxTokens != null ? { maxTokens: req.maxTokens } : {}),
        ...(req.rerank != null ? { rerank: req.rerank } : {}),
        ...(req.useDecomposer != null ? { useDecomposer: req.useDecomposer } : {}),
        ...(req.asOfValid != null ? { asOfValid: req.asOfValid } : {}),
        ...(req.minStanding ? { minStanding: req.minStanding } : {}),
        ...(req.minRelevance != null ? { minRelevance: req.minRelevance } : {}),
        ...(req.recordTrace != null ? { recordTrace: req.recordTrace } : {}),
      }),
    },
    { apiKey, timeoutMs: RECALL_TIMEOUT_MS }
  );
}
