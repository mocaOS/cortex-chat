import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { reprocessDocument } from "@/lib/backend";
import { documentActionTarget } from "../route";

export const dynamic = "force-dynamic";

/**
 * Full reprocess operation: resolves the decoded `sourceUri` and its scope from
 * `?scope=` / `?collection_id=` (or a JSON body), then starts a targeted Tier D
 * enrichment in that scope. Exported so the scope contract is testable.
 */
export async function reprocessDocumentForTarget(
  rawId: string,
  request: Request
): Promise<unknown> {
  const target = await documentActionTarget(rawId, request);
  return reprocessDocument(target.sourceUri, target.scopeId);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return adminBackendRoute(() => reprocessDocumentForTarget(id, request));
}
