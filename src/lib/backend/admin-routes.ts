import "server-only";
import { z } from "zod";
import { NextResponse } from "next/server";
import {
  createBackendKey,
  deleteDocument,
  ensureScopePrefix,
  listBackendCollections,
  listDocuments,
  processPendingDocuments,
  reprocessDocument,
  type BackendDocument,
  type BackendDocumentCoverage,
  type ListDocumentsParams,
} from "@/lib/backend";

// Server-side bodies for the admin library/groups/content-roles routes. Kept
// OUT of route.ts files: Next.js 16 route handlers may only export HTTP verbs
// and route segment config (dynamic/runtime/maxDuration).

// --- Documents list ---------------------------------------------------------

const Query = z.object({
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  collection_id: z.string().min(1).optional(),
  scope: z.string().min(1).optional(),
  q: z.string().min(1).optional(),
  query: z.string().min(1).optional(),
  enrichment: z.string().min(1).optional(),
  // v1 lifecycle name; forwarded only when it is a v2 enrichment filter.
  status: z.string().min(1).optional(),
  sourceType: z.string().min(1).optional(),
});

/**
 * Parse+validate the documents list query. Cortex v2 names the filter `scope`
 * while this app's admin UI still sends `collection_id`; both are accepted and
 * mapped onto `ListDocumentsParams`.
 */
export function parseDocumentsQuery(url: URL): ListDocumentsParams {
  const raw: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (value.trim() !== "") raw[key] = value;
  }
  const parsed = Query.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw Object.assign(new Error(first?.message ?? "Invalid query"), {
      status: 400,
    });
  }
  const p = parsed.data;
  return {
    limit: p.limit,
    offset: p.offset,
    collection_id: p.collection_id,
    scope: p.scope,
    q: p.q,
    query: p.query,
    enrichment: p.enrichment,
    status: p.status,
    sourceType: p.sourceType,
  };
}

export interface AdminDocumentsPage {
  documents: BackendDocument[];
  total?: number;
  coverage?: BackendDocumentCoverage;
  /** Scope the daemon was queried with; omitted for the cross-scope view. */
  scope?: string;
}

/**
 * List documents for the admin console.
 *
 * With an explicit `collection_id`/`scope` this is one daemon call. Without a
 * scope filter Cortex v2 otherwise falls back to the daemon's default
 * (`scope:private`), which would hide every team scope from the admin console.
 * So the unscoped view fans out across all scopes and merges by `recordedAt`,
 * applying `offset`/`limit` on the merged page.
 */
export async function listDocumentsForAdmin(
  params: ListDocumentsParams
): Promise<AdminDocumentsPage> {
  const scope = params.scope ?? params.collection_id;
  if (scope) {
    const page = await listDocuments(params);
    return { ...page, scope };
  }

  const scopes = await listBackendCollections();
  if (scopes.length === 0) {
    return listDocuments(params);
  }

  const limit = params.limit ?? 200;
  const offset = params.offset ?? 0;
  const window = Math.min(1000, offset + limit);

  const pages = await Promise.all(
    scopes.map(
      (
        entry
      ): Promise<{
        documents: BackendDocument[];
        total?: number;
        coverage?: BackendDocumentCoverage;
      }> =>
        listDocuments({ ...params, scope: entry.id, limit: window, offset: 0 }).catch(
          () => ({ documents: [] as BackendDocument[], total: 0 })
        )
    )
  );

  const total = pages.reduce(
    (sum, page) => sum + (page.total ?? page.documents.length),
    0
  );
  const merged = pages
    .flatMap((page) => page.documents)
    .sort((a, b) => (b.recordedAt ?? 0) - (a.recordedAt ?? 0));

  return {
    documents: merged.slice(offset, offset + limit),
    total,
    coverage: pages.find((page) => page.coverage)?.coverage,
  };
}

export function invalidQueryResponse(err: unknown): NextResponse {
  return NextResponse.json(
    { error: err instanceof Error ? err.message : "Invalid query" },
    { status: 400 }
  );
}

// --- Document actions -------------------------------------------------------

/**
 * Dynamic route params arrive percent-decoded by Next, but document ids are
 * `upload://…` source URIs. Home-grown clients may still send the
 * `encodeURIComponent` form (`upload%3A%2F%2F…`), so decode ONLY when the
 * value actually contains an encoded colon or slash — never double-decode a
 * filename with a literal `%20` in it.
 */
export function decodeSourceUri(raw: string): string {
  if (!/%3A|%2F/i.test(raw)) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const text = await request.clone().text();
    if (!text.trim()) return {};
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function firstString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export interface DocumentTarget {
  sourceUri: string;
  scopeId?: string;
  reason?: string;
}

/**
 * Resolve the document delete/reprocess target: the decoded `sourceUri` plus
 * the optional `?scope=` / `?collection_id=` query or JSON body
 * `{ scope?, collection_id?, reason? }`. Passing the scope through is what
 * makes a delete retract a document living in a team scope.
 */
export async function documentActionTarget(
  rawId: string,
  request: Request
): Promise<DocumentTarget> {
  const url = new URL(request.url);
  const body = await readJsonBody(request);
  const scopeId =
    firstString(url.searchParams.get("scope")) ??
    firstString(url.searchParams.get("collection_id")) ??
    firstString(body.scope) ??
    firstString(body.collection_id);
  const reason =
    firstString(body.reason) ??
    firstString(url.searchParams.get("reason"));
  return {
    sourceUri: decodeSourceUri(rawId),
    ...(scopeId ? { scopeId } : {}),
    ...(reason ? { reason } : {}),
  };
}

/** Full delete operation (target resolution + daemon call). */
export async function deleteDocumentForTarget(
  rawId: string,
  request: Request
): Promise<unknown> {
  const target = await documentActionTarget(rawId, request);
  return deleteDocument(target.sourceUri, target.scopeId, target.reason);
}

/** Full reprocess operation (target resolution + targeted enrichment). */
export async function reprocessDocumentForTarget(
  rawId: string,
  request: Request
): Promise<unknown> {
  const target = await documentActionTarget(rawId, request);
  return reprocessDocument(target.sourceUri, target.scopeId);
}

/** Optional `{ scope?, collection_id? }` body/query for process-pending. */
export async function resolveProcessPendingScope(
  request: Request
): Promise<string | undefined> {
  const url = new URL(request.url);
  const fromQuery =
    firstString(url.searchParams.get("scope")) ??
    firstString(url.searchParams.get("collection_id"));
  if (fromQuery) return fromQuery;
  const body = await readJsonBody(request);
  return firstString(body.scope) ?? firstString(body.collection_id);
}

/** Full process-pending operation. */
export async function processPendingForRequest(
  request: Request
): Promise<unknown> {
  return processPendingDocuments(await resolveProcessPendingScope(request));
}

// --- Graph --------------------------------------------------------------

export function parseGraphScope(url: URL): string | undefined {
  return (
    url.searchParams.get("scope")?.trim() ||
    url.searchParams.get("collection_id")?.trim() ||
    undefined
  );
}

// --- Groups / content roles ---------------------------------------------

/**
 * Canonicalise collection ids to Cortex v2 `scope:<slug>` form. The admin UI's
 * collection list already returns prefixed ids, but older rows/inputs may hold
 * bare slugs; normalising on write keeps local storage and the minted key
 * scopes identical. The `*` wildcard is preserved verbatim.
 */
export function normalizeCollectionIds(ids: string[]): string[] {
  return ids.map((id) => (id.trim() === "*" ? "*" : ensureScopePrefix(id)));
}

/** Mint the group's read key. */
export function mintGroupKey(name: string, collectionIds: string[]) {
  return createBackendKey({
    permission: "read",
    collection_ids: normalizeCollectionIds(collectionIds),
    label: `group:${name}`,
    name: `cortex-chat group:${name}`,
  });
}

export const normalizeContentScopes = normalizeCollectionIds;

/** Mint a user's manage-tier content key. */
export function mintContentKey(email: string, collectionIds: string[]) {
  return createBackendKey({
    permission: "manage",
    collection_ids: normalizeContentScopes(collectionIds),
    label: `content-role:${email}`,
    name: `cortex-chat content:${email}`,
  });
}
