import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { usageEvents } from "@/lib/db/schema";
import { requireAuth } from "@/lib/auth/session";
import { getUserContentKey } from "@/lib/auth/backend-key";
import { BackendError } from "@/lib/backend";
import {
  crawlWebPages,
  isHttpUrl,
  type CrawlRequest,
} from "@/lib/backend/web-crawl";
import { newId } from "@/lib/auth/crypto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Web Import — crawl pages into the knowledge base as Markdown and ingest them
// through Cortex v2's `/v1/ingest/batch`. This is a MANAGE-permission action, so
// it rides the user's content key (same key as /api/me/upload), never the group
// chat read key. The crawler is SSRF-safe and runs in-process; Cortex v2 has no
// crawl service of its own.

const bodySchema = z.object({
  urls: z.array(z.string().min(1)).min(1).max(100),
  collection_id: z.string().nullish(),
  // Accepted for backwards compatibility with the v1 crawl4ai options.
  content_filter: z.enum(["fit", "raw", "bm25"]).nullish(),
  query: z.string().nullish(),
});

export interface WebImportResult {
  task_id: string;
  accepted_urls: number;
  failed_urls: number;
  job_ids: string[];
  message: string;
}

function isCollectionAllowed(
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

function recordWebImportUsage(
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
        metadata: JSON.stringify({ source: "web-import", ...metadata }),
      })
      .run();
  } catch (err) {
    console.warn(
      "[web-import] usage_events write failed:",
      err instanceof Error ? err.message : err
    );
  }
}

export interface RunWebImportOptions {
  urls: string[];
  collectionId?: string | null;
  apiKey: string;
  /** Transport seam for tests; defaults to the pinned node:http(s) transport. */
  request?: CrawlRequest;
  /** 0 (default) skips waiting; enrichment is triggered fire-and-forget. */
  ingestWaitMs?: number;
}

/**
 * Crawl + ingest every submitted URL. Each page becomes one Markdown document
 * in the requested scope, ingested through the caller's content key. Ingest
 * jobs are asynchronous, so we return the first job id for the UI poller while
 * `accepted_urls` reports how many pages were handed to Cortex.
 */
export async function runWebImport(
  opts: RunWebImportOptions
): Promise<WebImportResult> {
  const jobIds: string[] = [];
  let accepted = 0;
  const failures: string[] = [];
  const ingestWaitMs = opts.ingestWaitMs ?? 0;

  for (const url of opts.urls) {
    if (!isHttpUrl(url)) {
      failures.push(`${url}: not a valid http(s) URL`);
      continue;
    }
    try {
      const result = await crawlWebPages({
        url,
        mode: "page",
        scopeId: opts.collectionId ?? undefined,
        apiKey: opts.apiKey,
        ingestWaitMs,
        request: opts.request,
      });
      accepted += result.acceptedUrls;
      if (result.jobId) jobIds.push(result.jobId);
    } catch (err) {
      // Rate limits, quota and the disk guardrail are batch-wide — stop and let
      // the route surface the upstream status with Retry-After semantics.
      if (
        err instanceof BackendError &&
        (err.status === 413 || err.status === 429 || err.status === 507)
      ) {
        throw err;
      }
      failures.push(
        `${url}: ${err instanceof Error ? err.message : "crawl failed"}`
      );
    }
  }

  if (jobIds.length === 0) {
    const detail = failures[0] ?? "No page could be harvested.";
    throw new Error(detail.slice(0, 400));
  }

  return {
    task_id: jobIds[0],
    accepted_urls: accepted,
    failed_urls: failures.length,
    job_ids: jobIds,
    message:
      `Harvested ${accepted} page${accepted === 1 ? "" : "s"} into Cortex` +
      (failures.length > 0 ? `; ${failures.length} failed.` : "."),
  };
}

export async function POST(request: Request) {
  const { user } = await requireAuth();

  const resolved = getUserContentKey(user);
  if (!resolved) {
    return NextResponse.json(
      { error: "You do not have upload permission." },
      { status: 403 }
    );
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const collectionId = body.collection_id?.trim() || null;

  // If the user's key is scoped, enforce the scope (mirror of the upload route).
  if (!isCollectionAllowed(collectionId, resolved.collectionIds)) {
    return NextResponse.json(
      { error: "This collection is outside your upload scope." },
      { status: 403 }
    );
  }

  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();

  try {
    const result = await runWebImport({
      urls: body.urls,
      collectionId,
      apiKey: resolved.apiKey,
    });

    recordWebImportUsage(user.id, collectionId, {
      urls: body.urls.length,
      accepted: result.accepted_urls,
      status: 200,
      jobIds: result.job_ids,
    });

    // { task_id, accepted_urls, message } — the client polls task progress via
    // the generic proxy (GET /api/proxy/api/tasks/{task_id}).
    return NextResponse.json(result, { headers: { "X-Request-ID": requestId } });
  } catch (err) {
    const status = err instanceof BackendError ? err.status : 502;
    recordWebImportUsage(user.id, collectionId, {
      urls: body.urls.length,
      status,
    });

    if (err instanceof BackendError) {
      const suffix =
        status === 429
          ? "Cortex is rate-limiting web imports (429)."
          : status === 507
            ? "Cortex refused the import: its disk-free guardrail tripped (507)."
            : status === 413
              ? "Cortex rejected the harvested page as too large (413)."
              : null;
      return NextResponse.json(
        {
          error: (suffix ? `${suffix} ${err.message}` : err.message).slice(0, 600),
        },
        { status, headers: { "X-Request-ID": requestId } }
      );
    }

    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message.slice(0, 400) : "Web import failed.",
      },
      { status: 502, headers: { "X-Request-ID": requestId } }
    );
  }
}
