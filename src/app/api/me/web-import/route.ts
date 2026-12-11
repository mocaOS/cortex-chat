import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth/session";
import {
  WEB_IMPORT_MAX_URLS,
  handleWebImport,
  type WebImportBody,
} from "@/lib/backend/web-import-routes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({
  urls: z.array(z.string().min(1)).min(1).max(WEB_IMPORT_MAX_URLS),
  collection_id: z.string().nullish(),
});

export async function POST(request: Request) {
  const { user } = await requireAuth();

  let body: WebImportBody;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  return handleWebImport({ user, body, request });
}
