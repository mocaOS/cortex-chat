import { adminBackendRoute } from "@/lib/backend/route-helpers";
import {
  invalidQueryResponse,
  listDocumentsForAdmin,
  parseDocumentsQuery,
} from "@/lib/backend/admin-routes";
import type { ListDocumentsParams } from "@/lib/backend";

export const dynamic = "force-dynamic";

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
