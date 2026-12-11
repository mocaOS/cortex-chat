import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { summarizeCommunities } from "@/lib/backend";

export const dynamic = "force-dynamic";

async function resolveScope(request: Request): Promise<string | undefined> {
  const url = new URL(request.url);
  const fromQuery =
    url.searchParams.get("scope")?.trim() ||
    url.searchParams.get("collection_id")?.trim();
  if (fromQuery) return fromQuery;
  try {
    const text = await request.clone().text();
    if (!text.trim()) return undefined;
    const body = JSON.parse(text) as { scope?: unknown; collection_id?: unknown };
    const value =
      (typeof body.scope === "string" && body.scope.trim()) ||
      (typeof body.collection_id === "string" && body.collection_id.trim()) ||
      undefined;
    return value || undefined;
  } catch {
    return undefined;
  }
}

export async function POST(request: Request) {
  return adminBackendRoute(async () =>
    summarizeCommunities(await resolveScope(request))
  );
}
