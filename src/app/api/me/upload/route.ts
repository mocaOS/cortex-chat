import { requireAuth } from "@/lib/auth/session";
import { handleUpload } from "@/lib/backend/upload-routes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Allow larger request bodies for uploads.
export const maxDuration = 120;

export async function POST(request: Request) {
  const { user } = await requireAuth();
  return handleUpload({ user, request });
}
