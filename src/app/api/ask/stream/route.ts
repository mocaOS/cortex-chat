import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { handleAskStream } from "@/lib/backend/chat-routes";

export const dynamic = "force-dynamic";

// Thin Next.js 16 handler: route files export only HTTP verbs + segment
// config. The Cortex v2 streaming engine lives in `chat-routes.ts`.
export async function POST(request: Request) {
  // One id per user action: reuse the client's, or mint one. The v2 engine
  // forwards it to /v1/recall and the writer model, and we echo it here.
  const requestId =
    request.headers.get("x-request-id") ?? crypto.randomUUID();
  const ctx = await getAuth();
  if (!ctx) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "X-Request-ID": requestId } }
    );
  }
  return handleAskStream({
    ctx,
    bodyText: await request.text(),
    requestId,
    signal: request.signal,
  });
}
