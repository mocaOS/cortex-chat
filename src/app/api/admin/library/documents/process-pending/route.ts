import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { processPendingForRequest } from "@/lib/backend/admin-routes";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return adminBackendRoute(() => processPendingForRequest(request));
}
