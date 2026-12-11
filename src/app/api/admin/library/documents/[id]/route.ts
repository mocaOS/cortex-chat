import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { deleteDocument } from "@/lib/backend";

export const dynamic = "force-dynamic";

/**
 * Dynamic route params arrive percent-decoded by Next, but document ids are
 * `upload://…` source URIs — encodeURIComponent on the client means the param
 * can still contain a second encoded layer (or a literal `%` in a filename).
 * Decode defensively and keep the raw value if it is not valid encoding.
 */
export function decodeSourceUri(raw: string): string {
  if (!raw.includes("%")) return raw;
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

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return adminBackendRoute(() => deleteDocumentForTarget(id, request));
}

/** Full delete operation (target resolution + daemon call); exported for tests. */
export async function deleteDocumentForTarget(
  rawId: string,
  request: Request
): Promise<unknown> {
  const target = await documentActionTarget(rawId, request);
  return deleteDocument(target.sourceUri, target.scopeId, target.reason);
}
