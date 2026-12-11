import { adminBackendRoute } from "@/lib/backend/route-helpers";
import { processPendingDocuments } from "@/lib/backend";

export const dynamic = "force-dynamic";

function firstString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Optional `{ scope?, collection_id? }` JSON body or query string. Without a
 * scope Cortex v2 processes the daemon's default scope; team scopes need the
 * explicit id.
 */
export async function resolveProcessPendingScope(
  request: Request
): Promise<string | undefined> {
  const url = new URL(request.url);
  const fromQuery =
    firstString(url.searchParams.get("scope")) ??
    firstString(url.searchParams.get("collection_id"));
  if (fromQuery) return fromQuery;
  let body: Record<string, unknown> = {};
  try {
    const text = await request.clone().text();
    if (text.trim()) {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    }
  } catch {
    // An absent/invalid body simply means "no scope filter".
  }
  return firstString(body.scope) ?? firstString(body.collection_id);
}

export async function POST(request: Request) {
  return adminBackendRoute(async () =>
    processPendingDocuments(await resolveProcessPendingScope(request))
  );
}

/** Full process-pending operation; exported so the scope contract is testable. */
export async function processPendingForRequest(request: Request): Promise<unknown> {
  return processPendingDocuments(await resolveProcessPendingScope(request));
}
