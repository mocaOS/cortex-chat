import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { reprocessDocumentForTarget } from "@/lib/backend/admin-routes";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return adminBackendRoute(() => reprocessDocumentForTarget(id, request));
}
