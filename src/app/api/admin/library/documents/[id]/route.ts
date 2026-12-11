import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { deleteDocumentForTarget } from "@/lib/backend/admin-routes";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return adminBackendRoute(() => deleteDocumentForTarget(id, request));
}
