import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { cleanupOrphanedEntities } from "@/lib/backend";

export const dynamic = "force-dynamic";

async function resolveInput(
  request: Request
): Promise<{ collection_id?: string; dryRun?: boolean }> {
  const url = new URL(request.url);
  let body: Record<string, unknown> = {};
  try {
    const text = await request.clone().text();
    if (text.trim()) {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    }
  } catch {
    // No body means "prune the default scope destructively".
  }
  const scope =
    url.searchParams.get("scope")?.trim() ||
    url.searchParams.get("collection_id")?.trim() ||
    (typeof body.scope === "string" && body.scope.trim()) ||
    (typeof body.collection_id === "string" && body.collection_id.trim()) ||
    undefined;
  const dryRun =
    url.searchParams.get("dryRun") === "true" || body.dryRun === true
      ? true
      : url.searchParams.get("dryRun") === "false" || body.dryRun === false
        ? false
        : undefined;
  return {
    ...(scope ? { collection_id: scope } : {}),
    ...(dryRun !== undefined ? { dryRun } : {}),
  };
}

export async function POST(request: Request) {
  return adminBackendRoute(async () =>
    cleanupOrphanedEntities(await resolveInput(request))
  );
}
