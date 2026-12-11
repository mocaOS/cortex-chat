import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth/session";
import { getUserContentKey } from "@/lib/auth/backend-key";
import {
  discoverLinks,
  isHttpUrl,
  type CrawlRequest,
  type DiscoverResult,
} from "@/lib/backend/web-crawl";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Discover same-site candidate links on a page, so the user can pick which ones
// to import. MANAGE-permission (content key), same gating as the import route.
// Crawling is SSRF-safe in-process (src/lib/backend/web-crawl.ts) — the daemon
// no longer exposes a discover endpoint on Cortex v2.

const bodySchema = z.object({ url: z.string().min(1), limit: z.number().int().min(1).max(100).optional() });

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

  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();

  if (!isHttpUrl(body.url)) {
    return NextResponse.json(
      { error: "Submission is not a valid http(s) URL." },
      { status: 400, headers: { "X-Request-ID": requestId } }
    );
  }

  try {
    const payload = await discoverForUrl(body.url, { limit: body.limit });
    return NextResponse.json(payload, { headers: { "X-Request-ID": requestId } });
  } catch (err) {
    const status = err instanceof Error && /Private|loopback|resolves/.test(err.message)
      ? 400
      : 502;
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message.slice(0, 400)
            : "Link discovery failed.",
      },
      { status, headers: { "X-Request-ID": requestId } }
    );
  }
}
