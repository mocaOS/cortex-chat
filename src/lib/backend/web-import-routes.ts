import "server-only";
import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { usageEvents, type User } from "@/lib/db/schema";
import { getUserContentKey } from "@/lib/auth/backend-key";
import { BackendError } from "@/lib/backend";
import { newId } from "@/lib/auth/crypto";
import {
  crawlWebPages,
  discoverLinks,
  isHttpUrl,
  type CrawlRequest,
  type DiscoverResult,
} from "@/lib/backend/web-crawl";
import { isCollectionAllowed } from "@/lib/backend/upload-routes";

// Server-side bodies for /api/me/web-import and its discover route. Kept OUT of
// the route.ts files: Next.js 16 route handlers may only export HTTP verbs and
// route segment config.

/** URLs per request (the UI pastes natural batches; more is a mistake). */
export const WEB_IMPORT_MAX_URLS = 20;
export const WEB_IMPORT_CONCURRENCY = 4;
/** Per-page wall-clock budget for one crawl+ingest attempt. */
export const WEB_IMPORT_MAX_TOTAL_MS = 55_000;
/** Best-effort ingest wait before enrichment; never 0 (avoids the race). */
export const WEB_IMPORT_INGEST_WAIT_MS = 5_000;

export interface WebImportBody {
  urls: string[];
  collection_id?: string | null;
}

export interface WebImportResult {
  task_id: string;
  accepted_urls: number;
  failed_urls: number;
  job_ids: string[];
  message: string;
}

export interface RunWebImportOptions {
  urls: string[];
  collectionId?: string | null;
  apiKey: string;
  /** Transport seam for tests; defaults to the pinned node:http(s) transport. */
  request?: CrawlRequest;
  /** Defaults to 5 s; 0 is only for tests that skip enrichment. */
  ingestWaitMs?: number;
}

/** Error carrying the HTTP status the route should surface. */
export class WebImportError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
    this.name = "WebImportError";
  }
}

function isBlockedUrlError(message: string): boolean {
  return /not a valid|private|loopback|resolves to/i.test(message);
}

/**
 * Crawl + ingest every submitted URL with bounded concurrency (4) and a
 * per-page budget. Each page becomes one Markdown document in the requested
 * scope, ingested through the caller's content key. Returns the first ingest
 * job id for the poller plus accurate accepted/failed counts.
 */
export async function runWebImport(
  opts: RunWebImportOptions
): Promise<WebImportResult> {
  if (opts.urls.length > WEB_IMPORT_MAX_URLS) {
    throw new WebImportError(
      `At most ${WEB_IMPORT_MAX_URLS} URLs can be imported per request.`,
      400
    );
  }
  const jobIds: string[] = [];
  const failures: string[] = [];
  let blocked = 0;
  let accepted = 0;
  let index = 0;
  const ingestWaitMs = opts.ingestWaitMs ?? WEB_IMPORT_INGEST_WAIT_MS;

  async function worker(): Promise<void> {
    while (index < opts.urls.length) {
      const url = opts.urls[index++];
      if (!isHttpUrl(url)) {
        failures.push(`${url}: not a valid http(s) URL`);
        blocked += 1;
        continue;
      }
      try {
        const result = await crawlWebPages({
          url,
          mode: "page",
          scopeId: opts.collectionId ?? undefined,
          apiKey: opts.apiKey,
          ingestWaitMs,
          maxTotalMs: WEB_IMPORT_MAX_TOTAL_MS,
          request: opts.request,
        });
        accepted += result.acceptedUrls;
        if (result.jobId) jobIds.push(result.jobId);
      } catch (err) {
        // Rate limits, quota and the disk guardrail are batch-wide — stop and
        // let the route surface the upstream status.
        if (
          err instanceof BackendError &&
          (err.status === 413 || err.status === 429 || err.status === 507)
        ) {
          throw err;
        }
        const message = err instanceof Error ? err.message : "crawl failed";
        if (isBlockedUrlError(message)) blocked += 1;
        failures.push(`${url}: ${message}`);
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(WEB_IMPORT_CONCURRENCY, opts.urls.length) },
      () => worker()
    )
  );

  if (jobIds.length === 0) {
    const detail = failures[0] ?? "No page could be harvested.";
    // Every URL being invalid or SSRF-blocked is a client error, not a 502.
    const status = blocked === opts.urls.length ? 400 : 502;
    throw new WebImportError(detail.slice(0, 400), status);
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

/** Body of POST /api/me/web-import (auth boundary stays in the route). */
export async function handleWebImport({
  user,
  body,
  request,
  transport,
}: {
  user: User;
  body: WebImportBody;
  request: Request;
  /** Transport seam for tests; defaults to the pinned node:http(s) transport. */
  transport?: CrawlRequest;
}): Promise<NextResponse> {
  const resolved = getUserContentKey(user);
  if (!resolved) {
    return NextResponse.json(
      { error: "You do not have upload permission." },
      { status: 403 }
    );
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
      request: transport,
    });

    recordWebImportUsage(user.id, collectionId, {
      urls: body.urls.length,
      accepted: result.accepted_urls,
      failed: result.failed_urls,
      status: 200,
      jobIds: result.job_ids,
    });

    // { task_id, accepted_urls, failed_urls, job_ids, message } — the client
    // polls job progress via GET /api/proxy/api/tasks/{task_id}.
    return NextResponse.json(result, { headers: { "X-Request-ID": requestId } });
  } catch (err) {
    const isBackend = err instanceof BackendError;
    const status = isBackend
      ? err.status
      : err instanceof WebImportError
        ? err.status
        : 502;
    recordWebImportUsage(user.id, collectionId, {
      urls: body.urls.length,
      status,
    });

    const suffix =
      status === 429
        ? "Cortex is rate-limiting web imports (429)."
        : status === 507
          ? "Cortex refused the import: its disk-free guardrail tripped (507)."
          : status === 413
            ? "Cortex rejected the harvested page as too large (413)."
            : null;
    const detail = err instanceof Error ? err.message : "Web import failed.";
    return NextResponse.json(
      { error: (suffix ? `${suffix} ${detail}` : detail).slice(0, 600) },
      {
        status: status >= 400 && status < 600 ? status : 502,
        headers: {
          "X-Request-ID": requestId,
          ...(isBackend && err.retryAfter
            ? { "Retry-After": err.retryAfter }
            : {}),
        },
      }
    );
  }
}

/**
 * Map the crawler's DiscoverResult onto the payload WebImportForm expects:
 * `{ source_url, domain, links: [{ url, title }] }`. The link titles are the
 * URL pathname — the crawler only fetches the root page, so per-link titles are
 * not known until each page is crawled.
 */
export function toDiscoverPayload(result: DiscoverResult): {
  source_url: string;
  domain: string;
  links: { url: string; title: string }[];
} {
  let domain = "";
  try {
    domain = new URL(result.url).hostname;
  } catch {
    domain = result.url;
  }
  return {
    source_url: result.url,
    domain,
    links: result.links.map((link) => {
      let title = link;
      try {
        const parsed = new URL(link);
        title = decodeURIComponent(parsed.pathname) || parsed.hostname;
      } catch {
        // keep the raw link as its own title
      }
      return { url: link, title };
    }),
  };
}

/** Discovery core, injectable transport for tests. */
export async function discoverForUrl(
  url: string,
  opts: { limit?: number; request?: CrawlRequest } = {}
): Promise<ReturnType<typeof toDiscoverPayload>> {
  const result = await discoverLinks(url, {
    limit: opts.limit,
    request: opts.request,
  });
  return toDiscoverPayload(result);
}
