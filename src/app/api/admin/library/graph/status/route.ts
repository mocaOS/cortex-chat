import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { getGraphStatus } from "@/lib/backend";
import { parseGraphScope } from "@/lib/backend/admin-routes";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  return adminBackendRoute(() => getGraphStatus(parseGraphScope(url)));
}
