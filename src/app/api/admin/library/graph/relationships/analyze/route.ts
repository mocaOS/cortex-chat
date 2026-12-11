import { z } from "zod";
import { NextResponse } from "next/server";
import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { analyzeRelationships } from "@/lib/backend";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    collection_id: z.string().min(1).optional(),
    scope: z.string().min(1).optional(),
    rebuild: z.boolean().optional(),
  })
  .default({});

export async function POST(request: Request) {
  const url = new URL(request.url);
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  const collectionId =
    parsed.data.collection_id ??
    parsed.data.scope ??
    url.searchParams.get("collection_id")?.trim() ??
    url.searchParams.get("scope")?.trim() ??
    undefined;
  return adminBackendRoute(() =>
    analyzeRelationships({ collection_id: collectionId, rebuild: parsed.data.rebuild })
  );
}
