import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getUserContentKey } from "@/lib/auth/backend-key";
import { listBackendCollections, type BackendCollection } from "@/lib/backend";

export const dynamic = "force-dynamic";

function scopeMatches(collectionId: string, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  const wanted = collectionId.trim().toLowerCase();
  const bare = wanted.replace(/^scope:/i, "");
  return allowed.some((entry) => {
    const value = entry.trim().toLowerCase();
    if (value === "*") return true;
    return value === wanted || value.replace(/^scope:/i, "") === bare;
  });
}

/**
 * Filter collections by a content key's scope. Both bare slugs and
 * `scope:`-prefixed ids match, so keys minted before the v2 upgrade (which
 * stored un-prefixed collection ids) keep working.
 */
export function filterCollectionsByScope(
  collections: BackendCollection[],
  allowed: string[]
): BackendCollection[] {
  return allowed.length === 0
    ? collections
    : collections.filter((collection) => scopeMatches(collection.id, allowed));
}

// Returns the collections the current user is allowed to upload to.
// We use the BACKEND_ADMIN_API_KEY to list all collections, then filter by
// the user's content-key scope — this avoids exposing the admin key to the
// client while still giving users a useful name/description for each id.
export async function GET() {
  const { user } = await requireAuth();
  const resolved = getUserContentKey(user);
  if (!resolved) {
    return NextResponse.json(
      { error: "You do not have upload permission." },
      { status: 403 }
    );
  }

  let all: BackendCollection[];
  try {
    all = await listBackendCollections();
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Backend error" },
      { status: 502 }
    );
  }

  return NextResponse.json({
    collections: filterCollectionsByScope(all, resolved.collectionIds),
  });
}
