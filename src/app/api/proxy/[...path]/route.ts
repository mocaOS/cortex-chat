import { getAuth } from "@/lib/auth/session";
import { proxyRoute } from "@/lib/backend/chat-routes";

export const dynamic = "force-dynamic";

// Thin Next.js 16 handler: route files export only HTTP verbs + segment
// config. The allowlisted Cortex v2 proxy lives in `chat-routes.ts`.
export async function GET(request: Request) {
  return proxyRoute({
    ctx: await getAuth(),
    method: "GET",
    url: request.url,
    requestId: request.headers.get("x-request-id") ?? crypto.randomUUID(),
    signal: request.signal,
  });
}

export async function POST(request: Request) {
  return proxyRoute({
    ctx: await getAuth(),
    method: "POST",
    url: request.url,
    requestId: request.headers.get("x-request-id") ?? crypto.randomUUID(),
    bodyText: await request.text(),
    signal: request.signal,
  });
}
