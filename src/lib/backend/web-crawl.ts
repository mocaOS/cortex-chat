import "server-only";
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { getTask, ingestFilesBatch, triggerEnrich, type IngestBatchOptions } from "@/lib/backend";

// SSRF-safe web crawl + link discovery for /api/me/web-import.
//
// Modeled on the production moca-website crawler, hardened further:
// - every URL resolves through DNS once and the socket is PINNED to that exact
//   validated address (custom `lookup`), so DNS rebinding cannot swap in a
//   private address between validation and connect;
// - IPv4, IPv4-mapped/-compatible IPv6, NAT64 and 6to4 forms are all checked
//   against an explicit private/reserved BlockList;
// - each redirect hop is re-validated;
// - response bytes are capped WHILE streaming, never buffered unbounded;
// - HTML comments are stripped before links are extracted or converted.

export const MAX_PAGE_BYTES = 500_000;
export const DEFAULT_PAGE_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_URLS = 50;
export const DEFAULT_INGEST_WAIT_MS = 15_000;
export const DEFAULT_MAX_TOTAL_MS = 60_000;
export const MAX_REDIRECTS = 5;

export interface CrawlPage {
  url: string;
  title: string;
  text: string;
  links: string[];
}

export interface DiscoverResult {
  url: string;
  title: string;
  links: string[];
  discovered: number;
}

export interface CrawlResult {
  sourceUri: string;
  jobId?: string;
  acceptedUrls: number;
  discovered: number;
  markdown: string;
  /** Final ingest job status when the caller asked us to wait for it. */
  ingestStatus?: string;
}

/** True for a well-formed http(s) URL. */
export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

// --- Address classification -------------------------------------------------

const PRIVATE_ADDRESSES = new BlockList();
// IPv4: unspecified/this-network, private, CGNAT, loopback, link-local,
// benchmarking, multicast and reserved (includes 255.255.255.255).
PRIVATE_ADDRESSES.addSubnet("0.0.0.0", 8, "ipv4");
PRIVATE_ADDRESSES.addSubnet("10.0.0.0", 8, "ipv4");
PRIVATE_ADDRESSES.addSubnet("100.64.0.0", 10, "ipv4");
PRIVATE_ADDRESSES.addSubnet("127.0.0.0", 8, "ipv4");
PRIVATE_ADDRESSES.addSubnet("169.254.0.0", 16, "ipv4");
PRIVATE_ADDRESSES.addSubnet("172.16.0.0", 12, "ipv4");
PRIVATE_ADDRESSES.addSubnet("192.0.0.0", 24, "ipv4");
PRIVATE_ADDRESSES.addSubnet("192.168.0.0", 16, "ipv4");
PRIVATE_ADDRESSES.addSubnet("198.18.0.0", 15, "ipv4");
PRIVATE_ADDRESSES.addSubnet("224.0.0.0", 4, "ipv4");
PRIVATE_ADDRESSES.addSubnet("240.0.0.0", 4, "ipv4");
PRIVATE_ADDRESSES.addAddress("255.255.255.255", "ipv4");
// IPv6: unspecified, loopback, unique-local, link-local, multicast,
// NAT64 and 6to4.
PRIVATE_ADDRESSES.addAddress("::", "ipv6");
PRIVATE_ADDRESSES.addAddress("::1", "ipv6");
PRIVATE_ADDRESSES.addSubnet("fc00::", 7, "ipv6");
PRIVATE_ADDRESSES.addSubnet("fe80::", 10, "ipv6");
PRIVATE_ADDRESSES.addSubnet("ff00::", 8, "ipv6");
PRIVATE_ADDRESSES.addSubnet("64:ff9b::", 96, "ipv6");
PRIVATE_ADDRESSES.addSubnet("2002::", 16, "ipv6");

function isZero(bytes: number[], count: number): boolean {
  for (let i = 0; i < count; i++) if (bytes[i] !== 0) return false;
  return true;
}

/** Parse an IPv6 literal (including embedded dotted IPv4) into 16 bytes. */
function ipv6ToBytes(input: string): number[] | null {
  let ip = input;
  const lastColon = ip.lastIndexOf(":");
  const tail = lastColon >= 0 ? ip.slice(lastColon + 1) : "";
  if (tail.includes(".")) {
    const v4 = tail.split(".").map(Number);
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    ip =
      ip.slice(0, lastColon + 1) +
      `${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const parseGroups = (value: string): number[] =>
    value ? value.split(":").map((group) => parseInt(group, 16)) : [];
  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if ([...left, ...right].some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) {
    return null;
  }
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const groups = [...left, ...Array<number>(missing).fill(0), ...right];
  const bytes: number[] = [];
  for (const group of groups) bytes.push(group >> 8, group & 0xff);
  return bytes;
}

function packedToIpv4(bytes: number[], offset: number): string {
  return bytes.slice(offset, offset + 4).join(".");
}

/** Canonicalise mapped/compatible IPv6 to the IPv4 address it denotes. */
function normalizeAddress(
  raw: string
): { address: string; family: 4 | 6 } | null {
  const ip = raw
    .trim()
    .replace(/^\[|\]$/g, "")
    .replace(/%.*$/, "")
    .toLowerCase();
  const family = isIP(ip);
  if (family === 4) return { address: ip, family: 4 };
  if (family !== 6) return null;
  const bytes = ipv6ToBytes(ip);
  if (!bytes) return { address: ip, family: 6 };
  // IPv4-mapped `::ffff:0:0/96` and the deprecated IPv4-compatible
  // `::/96` form both denote an IPv4 address, so classify the embedded IPv4.
  if (isZero(bytes, 10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return { address: packedToIpv4(bytes, 12), family: 4 };
  }
  if (isZero(bytes, 12)) {
    return { address: packedToIpv4(bytes, 12), family: 4 };
  }
  return { address: ip, family: 6 };
}

/** Private, loopback, link-local, mapped and reserved addresses. */
export function isPrivateIp(ip: string): boolean {
  const normalized = normalizeAddress(ip);
  if (!normalized) return false;
  return normalized.family === 4
    ? PRIVATE_ADDRESSES.check(normalized.address, "ipv4")
    : PRIVATE_ADDRESSES.check(normalized.address, "ipv6");
}

// --- Validated targets & pinned transport -----------------------------------

export interface SafeTarget {
  url: URL;
  /** The exact public IP the socket must connect to. */
  address: string;
  family: 4 | 6;
}

function hostWithoutBrackets(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, "");
}

/**
 * Resolve a URL EXACTLY ONCE. Hostnames must resolve entirely to public IPs;
 * the first validated address is the one the transport is pinned to.
 */
export async function resolveSafeTarget(rawUrl: string): Promise<SafeTarget> {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http(s) URLs are allowed");
  }
  const host = hostWithoutBrackets(url.hostname);
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Private or loopback hosts are not allowed");
  }
  const literalFamily = isIP(host);
  if (literalFamily) {
    if (isPrivateIp(host)) throw new Error("Private IP addresses are not allowed");
    return { url, address: host, family: literalFamily as 4 | 6 };
  }
  const records = await lookup(host, { all: true });
  if (records.length === 0) {
    throw new Error("URL resolves to a private or unreachable address");
  }
  if (records.some((record) => isPrivateIp(record.address))) {
    throw new Error("URL resolves to a private or unreachable address");
  }
  const preferred = records[0];
  return {
    url,
    address: preferred.address,
    family: preferred.family === 6 ? 6 : 4,
  };
}

/** Public URL assertion used by callers/tests; resolves and validates once. */
export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  return (await resolveSafeTarget(rawUrl)).url;
}

export interface RawHttpResponse {
  status: number;
  headers: Record<string, string | undefined>;
  url: string;
  body: AsyncIterable<Uint8Array>;
}

export type CrawlRequest = (
  target: SafeTarget,
  opts: { timeoutMs: number }
) => Promise<RawHttpResponse>;

/**
 * A `lookup` callback that ignores the requested hostname and returns ONLY the
 * already-validated address, pinning the TCP connection to it.
 */
export function pinnedLookup(
  address: string,
  family: 4 | 6
): (hostname: string, options: unknown, callback: (...args: unknown[]) => void) => void {
  return (_hostname, options, callback) => {
    const wantsAll =
      typeof options === "object" && options !== null && "all" in options
        ? (options as { all?: boolean }).all === true
        : false;
    if (wantsAll) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

function responseHeaders(res: IncomingMessage): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(res.headers)) {
    if (typeof value === "string") headers[key.toLowerCase()] = value;
    else if (Array.isArray(value)) headers[key.toLowerCase()] = value.join(", ");
  }
  return headers;
}

/** Default transport: node:http(s) with the target address pinned. */
async function nodeRequest(
  target: SafeTarget,
  opts: { timeoutMs: number }
): Promise<RawHttpResponse> {
  const isHttps = target.url.protocol === "https:";
  const host = hostWithoutBrackets(target.url.hostname);
  return new Promise<RawHttpResponse>((resolve, reject) => {
    const options: Record<string, unknown> = {
      protocol: target.url.protocol,
      hostname: host,
      port: target.url.port || undefined,
      path: `${target.url.pathname}${target.url.search}`,
      method: "GET",
      headers: {
        Host: target.url.host,
        "User-Agent": "Cortex-Chat-Web-Import/1.0",
        Accept: "text/html, text/plain, text/markdown;q=0.9, */*;q=0.1",
      },
      lookup: pinnedLookup(target.address, target.family),
      signal: AbortSignal.timeout(opts.timeoutMs),
      ...(isHttps && !isIP(host) ? { servername: host } : {}),
    };
    const req = (isHttps ? httpsRequest : httpRequest)(options, (res) => {
      resolve({
        status: res.statusCode ?? 0,
        headers: responseHeaders(res),
        url: target.url.toString(),
        body: res,
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function destroyBody(body: AsyncIterable<Uint8Array> | undefined): void {
  const destroyable = body as { destroy?: () => void } | undefined;
  destroyable?.destroy?.();
}

/**
 * Read a response body chunk-by-chunk and stop at `maxBytes`. Never buffers
 * past the cap; the underlying stream is destroyed when it is exceeded.
 */
export async function readCappedBody(
  body: AsyncIterable<Uint8Array>,
  maxBytes: number = MAX_PAGE_BYTES
): Promise<{ text: string; bytes: number; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  let truncated = false;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const remaining = maxBytes - bytes;
    if (buffer.length > remaining) {
      if (remaining > 0) chunks.push(buffer.subarray(0, remaining));
      bytes = maxBytes;
      truncated = true;
      destroyBody(body);
      break;
    }
    chunks.push(buffer);
    bytes += buffer.length;
  }
  return { text: Buffer.concat(chunks).toString("utf8"), bytes, truncated };
}

// --- HTML → Markdown --------------------------------------------------------

export function extractLinks(html: string): string[] {
  // Commented-out markup must never become a crawl/link-discovery candidate.
  const source = html.replace(/<!--[\s\S]*?-->/g, " ");
  const links: string[] = [];
  const hrefRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(source)) !== null) {
    const href = (match[1] || match[2] || match[3] || "").trim();
    if (href && !href.startsWith("#") && !/^(mailto:|tel:|javascript:)/i.test(href)) {
      links.push(href);
    }
  }
  return links;
}

/** Reduce HTML to clean Markdown text and collect its raw hrefs. */
export function htmlToMarkdown(html: string): {
  title: string;
  text: string;
  links: string[];
} {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, " ");
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(withoutComments);
  const title = (titleMatch?.[1] ?? "").replace(/\s+/g, " ").trim();
  const links = extractLinks(withoutComments);

  const cleaned = withoutComments
    .replace(/<(script|style|noscript|svg|nav|footer|iframe)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, inner) => {
      const level = Number(String(tag).slice(1)) || 2;
      return `\n\n${"#".repeat(Math.min(6, level))} ${String(inner)
        .replace(/<[^>]+>/g, " ")
        .trim()}\n\n`;
    })
    .replace(/<(p|div|section|article|li|br|tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { title, text: cleaned, links };
}

function isTextualContentType(contentType: string): boolean {
  return (
    contentType.includes("text/") ||
    contentType.includes("html") ||
    contentType.includes("xml") ||
    contentType.includes("json")
  );
}

// --- Public crawl surface ---------------------------------------------------

export interface FetchPageOptions {
  timeoutMs?: number;
  maxBytes?: number;
  /** Test/integration seam; defaults to the pinned node:http(s) transport. */
  request?: CrawlRequest;
}

/**
 * Fetch one URL with validated redirect hops, a timeout and a streaming byte
 * cap. Returns `null` for HTTP errors / non-textual bodies (the caller skips).
 */
export async function fetchPageContent(
  rawUrl: string,
  opts: FetchPageOptions = {}
): Promise<CrawlPage | null> {
  const requestFn = opts.request ?? nodeRequest;
  let current = rawUrl;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = await resolveSafeTarget(current);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Web page fetch exceeded its time budget");
    const res = await requestFn(target, { timeoutMs: remaining });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers["location"];
      destroyBody(res.body);
      if (!location) return null;
      current = new URL(location, target.url).toString();
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      destroyBody(res.body);
      return null;
    }

    const contentType = (res.headers["content-type"] ?? "").toLowerCase();
    if (!isTextualContentType(contentType)) {
      destroyBody(res.body);
      return null;
    }

    const { text: raw } = await readCappedBody(res.body, opts.maxBytes ?? MAX_PAGE_BYTES);
    const pageUrl = res.url || target.url.toString();
    if (contentType.includes("html")) {
      const parsed = htmlToMarkdown(raw);
      const resolvedLinks: string[] = [];
      for (const href of parsed.links) {
        try {
          const abs = new URL(href, pageUrl);
          abs.hash = "";
          if (abs.protocol === "http:" || abs.protocol === "https:") {
            resolvedLinks.push(abs.toString());
          }
        } catch {
          // ignore invalid href
        }
      }
      return { url: pageUrl, title: parsed.title, text: parsed.text, links: resolvedLinks };
    }
    return {
      url: pageUrl,
      title: target.url.pathname,
      text: raw.trim(),
      links: [],
    };
  }
  throw new Error(`Too many redirects (max ${MAX_REDIRECTS})`);
}

function sameSiteCandidate(link: string, root: URL): string | null {
  try {
    const u = new URL(link);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.hostname !== root.hostname) return null;
    if (
      /\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|mp4|mp3|woff2?|css|js)$/i.test(u.pathname)
    ) {
      return null;
    }
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Discover same-site links on one page — backs `/api/me/web-import/discover`.
 */
export async function discoverLinks(
  rawUrl: string,
  opts: { limit?: number; timeoutMs?: number; request?: CrawlRequest } = {}
): Promise<DiscoverResult> {
  if (!isHttpUrl(rawUrl)) {
    throw new Error("Submission is not a valid http(s) URL");
  }
  const root = new URL(rawUrl);
  const page = await fetchPageContent(root.toString(), {
    timeoutMs: opts.timeoutMs,
    request: opts.request,
  });
  if (!page) {
    throw new Error("Could not extract readable links from the submitted URL.");
  }
  const limit = Math.max(1, opts.limit ?? DEFAULT_MAX_URLS);
  const seen = new Set<string>([root.toString(), page.url]);
  const links: string[] = [];
  for (const link of page.links) {
    const candidate = sameSiteCandidate(link, root);
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    links.push(candidate);
    if (links.length >= limit) break;
  }
  return { url: page.url, title: page.title, links, discovered: links.length };
}

function sanitizeFilename(raw: string): string {
  return (
    raw
      .replace(/\\/g, "/")
      .split("/")
      .pop()!
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "page"
  );
}

export interface CrawlWebPagesOptions {
  url: string;
  mode?: "page" | "site";
  maxUrls?: number;
  timeoutMs?: number;
  /** Total wall-clock budget for the whole crawl (default 60s). */
  maxTotalMs?: number;
  /** How long to wait for the ingest job before enriching (default 15s; 0 skips). */
  ingestWaitMs?: number;
  /** Ingest under this scope; omitted = the key's default scope. */
  scopeId?: string;
  /** Caller's content key (`ingest` role), never the admin key. */
  apiKey?: string;
  ingestOptions?: IngestBatchOptions;
  /** Test/integration seam; defaults to the pinned node:http(s) transport. */
  request?: CrawlRequest;
}

async function waitForIngest(
  jobId: string,
  waitMs: number,
  deadline: number,
  apiKey?: string
): Promise<string> {
  const stopAt = Math.min(Date.now() + waitMs, deadline);
  while (Date.now() < stopAt) {
    try {
      const task = await getTask(jobId, apiKey);
      if (task.status === "completed") return "completed";
      if (task.status === "failed" || task.status === "cancelled") {
        return task.status;
      }
    } catch {
      // transient status failure — keep polling until the budget runs out
    }
    const remaining = stopAt - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(250, remaining)));
  }
  return "running";
}

/**
 * Crawl one page (or a same-site set) and ingest it as Markdown into Cortex v2.
 * Waits for ingest before triggering targeted Tier D enrichment, bounded by
 * `ingestWaitMs` and the overall `maxTotalMs` crawl budget.
 */
export async function crawlWebPages(
  options: CrawlWebPagesOptions
): Promise<CrawlResult> {
  if (!isHttpUrl(options.url)) {
    throw new Error("Submission is not a valid http(s) URL");
  }
  const startedAt = Date.now();
  const deadline = startedAt + (options.maxTotalMs ?? DEFAULT_MAX_TOTAL_MS);
  const remaining = () => deadline - Date.now();
  const pageTimeout = () => {
    const left = remaining();
    if (left <= 0) throw new Error("Web crawl exceeded its time budget");
    return Math.min(options.timeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS, left);
  };

  const root = new URL(options.url);
  const rootPage = await fetchPageContent(root.toString(), {
    timeoutMs: pageTimeout(),
    request: options.request,
  });
  if (!rootPage || rootPage.text.length < 20) {
    throw new Error("Could not extract readable text from the submitted URL.");
  }

  const maxUrls = Math.max(1, options.maxUrls ?? DEFAULT_MAX_URLS);
  const pages: CrawlPage[] = [rootPage];
  let discovered = 0;

  if ((options.mode ?? "site") === "site") {
    const seen = new Set<string>([root.toString(), rootPage.url]);
    const candidates: string[] = [];
    for (const link of rootPage.links) {
      const candidate = sameSiteCandidate(link, root);
      if (!candidate || seen.has(candidate)) continue;
      seen.add(candidate);
      candidates.push(candidate);
    }
    discovered = candidates.length;
    let totalChars = rootPage.text.length;
    const CONCURRENCY = 4;
    const toFetch = candidates.slice(0, Math.max(0, maxUrls - 1));
    for (let i = 0; i < toFetch.length && remaining() > 0; i += CONCURRENCY) {
      const batch = toFetch.slice(i, i + CONCURRENCY);
      const settled = await Promise.allSettled(
        batch.map((u) =>
          fetchPageContent(u, {
            timeoutMs: Math.max(
              1,
              Math.min(options.timeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS, remaining())
            ),
            request: options.request,
          })
        )
      );
      for (const result of settled) {
        if (
          result.status === "fulfilled" &&
          result.value &&
          result.value.text.length >= 40
        ) {
          pages.push(result.value);
          totalChars += result.value.text.length;
        }
      }
      if (totalChars >= MAX_PAGE_BYTES * 3) break;
    }
  }

  const hostSlug = sanitizeFilename(root.hostname);
  const stamp = Date.now().toString(36);
  const name = `${hostSlug}--${stamp}.md`;
  const markdown = [
    `# ${rootPage.title || root.hostname}`,
    "",
    `> URL: ${root.toString()}`,
    `> Pages: ${pages.length}`,
    `> Extracted: ${new Date().toISOString().slice(0, 10)}`,
    "",
    "---",
    "",
    ...pages.map((p) => `## ${p.title || p.url}\n\n> URL: ${p.url}\n\n${p.text}`),
  ].join("\n\n");

  const batch = await ingestFilesBatch([{ name, text: markdown }], {
    ...options.ingestOptions,
    scopeId: options.scopeId,
    apiKey: options.apiKey,
    chunk: true,
  });
  const sourceUri = `upload://${name}`;
  const jobId = typeof batch.jobId === "string" ? batch.jobId : undefined;

  const ingestWaitMs = options.ingestWaitMs ?? DEFAULT_INGEST_WAIT_MS;
  let ingestStatus: string | undefined;
  if (jobId && ingestWaitMs > 0) {
    ingestStatus = await waitForIngest(jobId, ingestWaitMs, deadline, options.apiKey);
  }

  // Only enrich once the evidence exists (or when the caller skipped waiting).
  // A failed/cancelled ingest has no document to enrich.
  const shouldEnrich =
    !jobId ||
    ingestStatus === "completed" ||
    (ingestWaitMs === 0 && ingestStatus === undefined);
  if (shouldEnrich) {
    // Fire-and-forget: the graph upgrade never blocks the HTTP response.
    void triggerEnrich({
      scopeId: options.scopeId,
      sourceUri,
      apiKey: options.apiKey,
    }).catch((err) => {
      console.warn(
        "[web-crawl] background enrich trigger failed:",
        err instanceof Error ? err.message : err
      );
    });
  }

  return {
    sourceUri,
    jobId,
    acceptedUrls: pages.length,
    discovered,
    markdown,
    ingestStatus,
  };
}
