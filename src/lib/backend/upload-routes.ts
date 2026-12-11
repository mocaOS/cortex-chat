import "server-only";
import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { usageEvents, type User } from "@/lib/db/schema";
import { getUserContentKey } from "@/lib/auth/backend-key";
import { BackendError, ingestFilesBatch } from "@/lib/backend";
import { newId } from "@/lib/auth/crypto";
import {
  CORTEX_V2_MAX_FILE_BYTES,
  CORTEX_V2_MAX_FILE_LABEL,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_LABEL,
} from "@/lib/upload-limits";
import type { BackendCollection } from "@/lib/backend";

// Server-side bodies for the content-add routes (/api/me/upload,
// /api/me/upload-scope). Kept OUT of the route.ts files because Next.js 16
// route handlers may only export HTTP verbs + route segment config.

/**
 * Content-key scope allowlist. A key's stored scopes may be bare slugs
 * (`team`) or prefixed ids (`scope:team`); both must match the collection id
 * the client submits, in either form. An empty allowlist means "all scopes".
 */
export function isCollectionAllowed(
  collectionId: string | null | undefined,
  allowed: string[]
): boolean {
  if (!collectionId) return true;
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
    : collections.filter((collection) =>
        isCollectionAllowed(collection.id, allowed)
      );
}

function recordUploadUsage(
  userId: string,
  collectionId: string | null,
  metadata: Record<string, unknown>
): void {
  try {
    db.insert(usageEvents)
      .values({
        id: newId(),
        userId,
        kind: "upload",
        collectionId,
        metadata: JSON.stringify(metadata),
      })
      .run();
  } catch (err) {
    // Usage logging is telemetry; a locked DB must never fail an upload that
    // Cortex already accepted.
    console.warn(
      "[upload] usage_events write failed:",
      err instanceof Error ? err.message : err
    );
  }
}

function errorResponse(err: unknown, requestId: string): NextResponse {
  if (err instanceof BackendError) {
    const status = err.status >= 400 && err.status < 600 ? err.status : 502;
    let message: string;
    switch (status) {
      case 413:
        message =
          `Cortex v2 rejected the upload as too large (413). ` +
          `Cortex accepts at most ${CORTEX_V2_MAX_FILE_LABEL} per file. ${err.message}`;
        break;
      case 429:
        message = `Cortex is rate-limiting uploads (429). ${err.message}`;
        break;
      case 507:
        message = `Cortex refused the upload: its disk-free guardrail tripped (507). ${err.message}`;
        break;
      default:
        message = err.message;
    }
    return NextResponse.json(
      { error: message.slice(0, 600) },
      {
        status,
        headers: {
          "X-Request-ID": requestId,
          // Preserve burst/quota hints so the client can wait correctly.
          ...(err.retryAfter ? { "Retry-After": err.retryAfter } : {}),
        },
      }
    );
  }
  return NextResponse.json(
    {
      error:
        err instanceof Error ? err.message : "Cortex upload failed unexpectedly.",
    },
    { status: 502, headers: { "X-Request-ID": requestId } }
  );
}

/**
 * Body of POST /api/me/upload. The auth boundary stays in the route; this
 * function owns validation, the v2 ingest batch and usage logging.
 */
export async function handleUpload({
  user,
  request,
}: {
  user: User;
  request: Request;
}): Promise<NextResponse> {
  const resolved = getUserContentKey(user);
  if (!resolved) {
    return NextResponse.json(
      { error: "You do not have upload permission." },
      { status: 403 }
    );
  }

  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();

  let inForm: FormData;
  try {
    inForm = await request.formData();
  } catch (err) {
    console.error("[upload] formData parse failed:", err);
    return NextResponse.json(
      {
        error:
          "Could not read upload. The file may be too large or the request was truncated.",
      },
      { status: 400, headers: { "X-Request-ID": requestId } }
    );
  }

  const file = inForm.get("file");
  const rawCollectionId = inForm.get("collection_id");
  const collectionId =
    typeof rawCollectionId === "string" && rawCollectionId.trim()
      ? rawCollectionId.trim()
      : null;

  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Missing file." },
      { status: 400, headers: { "X-Request-ID": requestId } }
    );
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: `File is too large. Maximum size is ${MAX_UPLOAD_LABEL}.` },
      { status: 413, headers: { "X-Request-ID": requestId } }
    );
  }

  if (file.size > CORTEX_V2_MAX_FILE_BYTES) {
    return NextResponse.json(
      {
        error:
          `File is too large for Cortex v2. Maximum size is ` +
          `${CORTEX_V2_MAX_FILE_LABEL} per file.`,
      },
      { status: 413, headers: { "X-Request-ID": requestId } }
    );
  }

  // If the user's key is scoped, enforce the scope (bare and `scope:` forms).
  if (!isCollectionAllowed(collectionId, resolved.collectionIds)) {
    return NextResponse.json(
      { error: "This collection is outside your upload scope." },
      { status: 403, headers: { "X-Request-ID": requestId } }
    );
  }

  // Cortex v2 ingests JSON batches, so the bytes travel base64-encoded rather
  // than as multipart. `ingestFilesBatch` maps `scopeId` to `scope:<slug>`.
  let contentBase64: string;
  try {
    contentBase64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  } catch (err) {
    recordUploadUsage(user.id, collectionId, {
      filename: file.name,
      size: file.size,
      status: 400,
    });
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Could not read the uploaded file: ${err.message}`
            : "Could not read the uploaded file.",
      },
      { status: 400, headers: { "X-Request-ID": requestId } }
    );
  }

  try {
    const batch = await ingestFilesBatch(
      [{ name: file.name, contentBase64 }],
      {
        scopeId: collectionId ?? undefined,
        chunk: true,
        apiKey: resolved.apiKey,
      }
    );
    const jobId =
      typeof batch.jobId === "string" && batch.jobId ? batch.jobId : undefined;

    recordUploadUsage(user.id, collectionId, {
      filename: file.name,
      size: file.size,
      status: 200,
      ...(jobId ? { jobId } : {}),
    });

    // No eager POST /v1/enrich here: Cortex v2 runs `maybeAutoEnrich` itself
    // when ingest completes. Firing before the chunks are persisted would race
    // that pass (and could 404 on an unknown sourceUri). Gap-closing for
    // documents auto-enrich skipped stays with Process Pending / the
    // daemon's CORTEX_AUTO_ENRICH window — see the backend-integration guide.
    return NextResponse.json(
      {
        ok: true,
        filename: file.name,
        collectionId,
        jobId: jobId ?? null,
      },
      { headers: { "X-Request-ID": requestId } }
    );
  } catch (err) {
    const status = err instanceof BackendError ? err.status : 502;
    recordUploadUsage(user.id, collectionId, {
      filename: file.name,
      size: file.size,
      status,
    });
    return errorResponse(err, requestId);
  }
}
