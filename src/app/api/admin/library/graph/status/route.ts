import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { getGraphStatus } from "@/lib/backend";

export const dynamic = "force-dynamic";

export function parseGraphScope(url: URL): string | undefined {
  return (
    url.searchParams.get("scope")?.trim() ||
    url.searchParams.get("collection_id")?.trim() ||
    undefined
  );
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return adminBackendRoute(() => getGraphStatus(parseGraphScope(url)));
}
