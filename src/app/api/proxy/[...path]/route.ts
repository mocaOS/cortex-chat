import { NextResponse } from "next/server";
import { getAuth, type AuthContext } from "@/lib/auth/session";
import { getGroupChatKey, type ResolvedKey } from "@/lib/auth/backend-key";
import {
  BackendError,
  assembleDocumentContent,
  ensureScopePrefix,
  getLlmConfig,
  getTask,
  isVeniceEndpoint,
  listBackendCollections,
} from "@/lib/backend";
import {
  completeCortexV2Ask,
  type LlmChatMessage,
} from "@/lib/backend/v2-chat";
import { db } from "@/lib/db/client";
import { usageEvents } from "@/lib/db/schema";
import { newId } from "@/lib/auth/crypto";

export const dynamic = "force-dynamic";

// Only the specific backend capabilities the chat UI needs may be proxied
// under the group read-key. Everything else (admin, delete, bulk, config, …)
// is rejected here, so a chat user cannot reach beyond chat's scope even if
// the key under-scopes one. Add a rule when the UI needs a new endpoint — do
// not widen to a catch-all. In Cortex v2 each rule is served natively by the
// typed client (`/v1/*`); the paths below stay the UI's stable contract.
type ProxyKind =
  | "collections"
  | "features"
  | "task"
  | "document"
  | "evidence"
  | "ask";

const PROXY_ALLOWLIST: { method: string; pattern: RegExp; kind: ProxyKind }[] = [
  { method: "GET", pattern: /^\/api\/collections\/?$/, kind: "collections" },
  { method: "GET", pattern: /^\/api\/features\/?$/, kind: "features" },
  { method: "GET", pattern: /^\/api\/tasks\/([^/]+)\/?$/, kind: "task" },
  {
    method: "GET",
    pattern: /^\/api\/documents\/([^/]+)\/content\/?$/,
    kind: "document",
  },
  // Alias for the same assembly, addressed by evidence id.
  { method: "GET", pattern: /^\/api\/evidence\/([^/]+)\/?$/, kind: "evidence" },
  { method: "POST", pattern: /^\/api\/ask\/?$/, kind: "ask" },
];

function matchProxyRoute(
  method: string,
  path: string
): { kind: ProxyKind; param?: string } | null {
  for (const rule of PROXY_ALLOWLIST) {
    if (rule.method !== method) continue;
    const match = rule.pattern.exec(path);
    if (match) return { kind: rule.kind, param: match[1] };
  }
  return null;
}

export function isProxyAllowed(method: string, path: string): boolean {
  return matchProxyRoute(method, path) !== null;
}

/**
 * Scope tokens compare in their canonical `scope:` form so a group key that
 * stores bare ids and a UI that sends `scope:`-prefixed ids (or the reverse)
 * still line up. `"*"` is the explicit wildcard; an empty list means all.
 */
export function collectionAllowed(
  collectionId: string,
  collectionIds: string[]
): boolean {
  if (collectionIds.length === 0) return true;
  const wanted = ensureScopePrefix(collectionId).toLowerCase();
  return collectionIds.some(
    (id) => id === "*" || ensureScopePrefix(id).toLowerCase() === wanted
  );
}

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function normalizeHistory(raw: unknown): LlmChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const history: LlmChatMessage[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const { role, content } = entry as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant" && role !== "system") continue;
    if (typeof content !== "string" || !content.trim()) continue;
    history.push({ role, content });
  }
  return history;
}

function jsonResponse(
  body: unknown,
  status: number,
  requestId: string,
  extraHeaders: Record<string, string> = {}
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "X-Request-ID": requestId, ...extraHeaders },
  });
}

/**
 * Map a Cortex/LLM failure onto the UI's contract: authoritative 4xx verdicts
 * pass through, rate limits carry a Retry-After (the daemon's burst window is
 * per-minute and BackendError carries no response headers), everything else
 * is a 502 the browser's GET retry may handle. The upstream URL never leaks.
 */
function backendErrorResponse(err: unknown, requestId: string): NextResponse {
  if (err instanceof BackendError) {
    const status =
      err.status >= 400 && err.status < 600 ? err.status : 502;
    return jsonResponse(
      { error: err.message, ...(err.code ? { code: err.code } : {}) },
      status,
      requestId,
      status === 429 ? { "Retry-After": "60" } : {}
    );
  }
  console.error("Proxy -> Cortex v2 error:", err);
  return jsonResponse(
    { error: err instanceof Error ? err.message : "Backend error" },
    502,
    requestId
  );
}

export interface ProxyRouteInput {
  ctx: AuthContext | null;
  method: string;
  /** Full request URL (the `/api/proxy` prefix is stripped here). */
  url: string;
  requestId: string;
  bodyText?: string | null;
  signal?: AbortSignal;
}

/**
 * The allowlisted proxy, served by Cortex v2's typed client. The group read
 * key is injected server-side, the group's collection allowlist is enforced
 * locally, and `/ask` keeps the non-streaming answer shape the chat UI's
 * non-streaming callers expect.
 */
export async function proxyRoute(input: ProxyRouteInput): Promise<Response> {
  const { ctx, method, url, requestId } = input;
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const resolved: ResolvedKey | null = getGroupChatKey(ctx.user);
  if (!resolved) {
    return NextResponse.json(
      { error: "No chat access. Ask an administrator to assign you to a group." },
      { status: 403 }
    );
  }

  const upstreamPath = new URL(url).pathname.replace(/^\/api\/proxy/, "");
  const route = matchProxyRoute(method, upstreamPath);
  if (!route) {
    return jsonResponse({ error: "Not found" }, 404, requestId);
  }

  try {
    switch (route.kind) {
      case "collections": {
        const collections = await listBackendCollections(resolved.apiKey);
        // The key is scoped upstream; filtering here is defense-in-depth so
        // the dropdown can never offer a collection outside the allowlist.
        const visible =
          resolved.collectionIds.length === 0
            ? collections
            : collections.filter((collection) =>
                collectionAllowed(collection.id, resolved.collectionIds)
              );
        return jsonResponse({ collections: visible }, 200, requestId);
      }

      case "features": {
        // v2 owns crawl/ingest in-process; the flag is always on for this UI.
        return jsonResponse(
          {
            enable_web_crawl: true,
            cortex_version: 2,
            features: { web_crawl: true },
          },
          200,
          requestId
        );
      }

      case "task": {
        const task = await getTask(
          decodeURIComponent(route.param ?? ""),
          resolved.apiKey
        );
        // Exactly the fields WebImportForm polls — no daemon internals leak.
        return jsonResponse(
          {
            id: task.id,
            status: task.status ?? null,
            progress_percent: task.progress_percent ?? 0,
            message: task.message ?? null,
            result: task.result ?? null,
            error: task.error ?? null,
          },
          200,
          requestId
        );
      }

      case "document":
      case "evidence": {
        // Works for cited evidence ids (`ev_*`), `upload://…`/`git://…`
        // source URIs, and plain filenames — assembleDocumentContent resolves
        // the anchor and reassembles the whole source in reading order.
        const content = await assembleDocumentContent(
          decodeURIComponent(route.param ?? ""),
          resolved.apiKey
        );
        return jsonResponse(
          {
            id: content.id,
            filename: content.filename,
            sourceUri: content.sourceUri,
            chunks: content.chunks,
          },
          200,
          requestId
        );
      }

      case "ask": {
        let parsed: Record<string, unknown> | null = null;
        try {
          const raw = JSON.parse(input.bodyText ?? "");
          if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            parsed = raw as Record<string, unknown>;
          }
        } catch {}
        if (!parsed) {
          return jsonResponse({ error: "Invalid payload" }, 400, requestId);
        }

        const collectionId = stringField(parsed.collection_id);
        // Chat-app fields must never reach Cortex. `session_id` is a real
        // ask-request field since Cortex 1.2.0 (server-side sessions) — the
        // chat's own session id there yields 403 (ENABLE_SESSIONS off) or 400
        // session_conflict (with client-carried history/memory). `assistant_id`
        // and `project_id` are resolved only by /api/ask/stream. That route
        // strips the same three — keep both lists in sync.
        delete parsed.session_id;
        delete parsed.assistant_id;
        delete parsed.project_id;

        if (
          collectionId &&
          !collectionAllowed(collectionId, resolved.collectionIds)
        ) {
          return jsonResponse(
            {
              error: "This collection is not in your group's access scope.",
            },
            403,
            requestId
          );
        }

        const question =
          typeof parsed.question === "string" ? parsed.question.trim() : "";
        if (!question) {
          return jsonResponse({ error: "Invalid payload" }, 400, requestId);
        }

        const llm = getLlmConfig();
        if (isVeniceEndpoint(llm.baseUrl) && !llm.apiKey) {
          return jsonResponse(
            {
              error: "LLM_API_KEY is not configured",
              detail:
                "Cortex v2 writes answers with an OpenAI-compatible model. Set LLM_API_KEY (Venice) or point LLM_BASE_URL at a local/keyless server.",
            },
            503,
            requestId
          );
        }

        db.insert(usageEvents)
          .values({
            id: newId(),
            userId: ctx.user.id,
            kind: "message",
            collectionId,
            metadata: JSON.stringify({ path: upstreamPath, method }),
          })
          .run();

        const answer = await completeCortexV2Ask({
          question,
          apiKey: resolved.apiKey,
          collectionId,
          useAgentic: parsed.use_agentic === true,
          useReranking:
            typeof parsed.use_reranking === "boolean"
              ? parsed.use_reranking
              : undefined,
          history: normalizeHistory(parsed.conversation_history),
          requestId,
          signal: input.signal,
        });
        return jsonResponse(answer, 200, requestId);
      }
    }
  } catch (err) {
    return backendErrorResponse(err, requestId);
  }
}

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
