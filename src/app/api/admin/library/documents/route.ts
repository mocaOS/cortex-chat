import { z } from "zod";
import { NextResponse } from "next/server";
import { adminBackendRoute } from "@/lib/backend/route-helpers";
import {
  listBackendCollections,
  listDocuments,
  type BackendDocument,
  type BackendDocumentCoverage,
  type ListDocumentsParams,
} from "@/lib/backend";

export const dynamic = "force-dynamic";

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

export async function GET(request: Request) {
  const url = new URL(request.url);
  let params: ListDocumentsParams;
  try {
    params = parseDocumentsQuery(url);
  } catch (err) {
    return invalidQueryResponse(err);
  }
  return adminBackendRoute(() => listDocumentsForAdmin(params));
}

export function invalidQueryResponse(err: unknown): NextResponse {
  return NextResponse.json(
    { error: err instanceof Error ? err.message : "Invalid query" },
    { status: 400 }
  );
}
