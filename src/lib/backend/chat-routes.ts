import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getRequestMeta, type AuthContext } from "@/lib/auth/session";
import { isDemoUser } from "@/lib/demo";
import { getGroupChatKey, type ResolvedKey } from "@/lib/auth/backend-key";
import {
  BackendError,
  assembleDocumentContent,
  getTask,
  listBackendCollections,
} from "@/lib/backend";
import {
  completeCortexV2Ask,
  streamCortexV2Ask,
  type LlmChatMessage,
} from "@/lib/backend/v2-chat";
import { isCollectionAllowed } from "@/lib/backend/upload-routes";
import { getPersonalityLlmConfig } from "@/lib/personality-llm";
import { db } from "@/lib/db/client";
import { chatSessions, usageEvents } from "@/lib/db/schema";
import { newId } from "@/lib/auth/crypto";
import { getAppSettings } from "@/lib/settings";
import { renderCortexAnalytics } from "@/lib/cortex-analytics";
import { getUsableAssistant, parseSoulFile } from "@/lib/souls";
import { canReadChatSession, getAccessibleProject } from "@/lib/projects";
import { eq } from "drizzle-orm";
import {
  appendLiveTurn,
  endLiveTurn,
  publishChatEvent,
  startLiveTurn,
} from "@/lib/chat-events";

// Server-side bodies for the chat surface routes:
//
//   POST /api/ask/stream          -> the Cortex v2 streaming engine
//   GET  /api/proxy/api/...       -> the allowlisted, group-key-scoped proxy
//
// Kept OUT of the `route.ts` files because Next.js 16 route handlers may only
// export HTTP verbs + route segment config. Every local security invariant
// lives here: auth, group-key lookup, chat-local id stripping, collection
// scope enforcement, usage accounting, the analytics/soul/project blocks and
// the live-turn relay.

// --- Canonical chat helpers ------------------------------------------------

/**
 * The single collection-scope allowlist matcher for the whole app. The
 * content routes own it (`src/lib/backend/upload-routes.ts`); chat re-exports
 * it instead of keeping a second copy, so a rule change can never drift
 * between upload and chat. Bare slugs and `scope:`-prefixed ids match each
 * other, `"*"` is the wildcard, and an empty allowlist means all collections.
 */
export const collectionAllowed = isCollectionAllowed;

/**
 * Canonical writer-model gate. `getPersonalityLlmConfig()` is the single
 * source of truth: Venice needs a key, a local OpenAI-compatible router may be
 * keyless. Chat asks and the soul builder check this up front so a missing
 * writer is an actionable 503 instead of a cryptic late 401 mid-stream.
 */
export function isWriterConfigured(): boolean {
  return getPersonalityLlmConfig() !== null;
}

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Trim client history to the roles the writer consumes. */
function normalizeHistory(raw: unknown): LlmChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: LlmChatMessage[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const { role, content } = entry as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant" && role !== "system") continue;
    if (typeof content !== "string" || !content.trim()) continue;
    out.push({ role, content });
  }
  return out;
}

/**
 * Decode a path/query identifier. `null` means the caller sent malformed
 * percent-encoding — a 400, never a 502.
 */
function decodeIdentifier(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.length > 0 ? decoded : null;
  } catch (err) {
    if (err instanceof URIError) return null;
    throw err;
  }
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

const SCOPE_ERROR = "This collection is not in your group's access scope.";
const BAD_IDENTIFIER = "Invalid document or task identifier";

// --- /api/ask/stream --------------------------------------------------------

export const MAX_QUESTION_CHARS = 20_000;

// Per-visitor throttle for the shared demo account. Demo visitors all ride
// one group key, so the backend's per-key/per-IP limits can't tell them
// apart (it only ever sees this server's address) — this sliding window is
// the visitor-level control; backend RATE_LIMIT_QPM / the monthly quota
// remain the aggregate backstop. In-memory like the register cooldown:
// per-process, resets on deploy, skipped when no client IP is attributable.
const demoAskWindow = new Map<string, number[]>();
const DEMO_ASK_LIMIT = 5; // messages per window per IP
const DEMO_ASK_WINDOW_MS = 60_000;

function demoRateLimitResponse(
  ip: string,
  requestId: string
): NextResponse | null {
  if (!ip) return null;
  if (demoAskWindow.size > 5000) demoAskWindow.clear();
  const now = Date.now();
  const recent = (demoAskWindow.get(ip) ?? []).filter(
    (t) => now - t < DEMO_ASK_WINDOW_MS
  );
  if (recent.length >= DEMO_ASK_LIMIT) {
    demoAskWindow.set(ip, recent);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((recent[0] + DEMO_ASK_WINDOW_MS - now) / 1000)
    );
    return jsonResponse({ error: "Rate limited" }, 429, requestId, {
      "Retry-After": String(retryAfterSec),
    });
  }
  recent.push(now);
  demoAskWindow.set(ip, recent);
  return null;
}

// The v2 chat engine answers locally (recall + writer model), so the request
// body is validated here instead of being forwarded for the daemon's own
// validation. Unknown fields stay tolerated (`looseObject`): older clients
// keep sending v1 knobs (`use_graph`, `conversation_memory`) that v2 ignores.
const AskBody = z.looseObject({
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
  collection_id: z.string().min(1).max(400).nullish(),
  use_agentic: z.boolean().nullish(),
  use_reranking: z.boolean().nullish(),
});

export interface AskStreamInput {
  ctx: AuthContext | null;
  bodyText: string;
  requestId: string;
  signal: AbortSignal;
}

/**
 * SSE ask endpoint. Cortex v2 answers deterministically through
 * `streamCortexV2Ask` (daemon recall + an OpenAI-compatible writer), emitting
 * the same frame vocabulary the chat client already parses. Everything
 * local stays local: auth, group-key lookup, demo throttle, chat-local id
 * stripping, soul/project/analytics injection, usage accounting and the
 * live-turn relay.
 */
export async function handleAskStream(
  input: AskStreamInput
): Promise<Response> {
  const { ctx, bodyText, requestId, signal } = input;
  if (!ctx) {
    return jsonResponse({ error: "Unauthorized" }, 401, requestId);
  }

  let resolved: ResolvedKey | null;
  try {
    resolved = getGroupChatKey(ctx.user);
  } catch (err) {
    // A missing APP_ENCRYPTION_KEY must not masquerade as "no chat access".
    console.error("Group chat key lookup failed:", err);
    resolved = null;
  }
  if (!resolved) {
    return jsonResponse(
      { error: "No chat access. Ask an administrator to assign you to a group." },
      403,
      requestId
    );
  }

  if (isDemoUser(ctx.user)) {
    const { ip } = await getRequestMeta();
    const limited = demoRateLimitResponse(ip, requestId);
    if (limited) return limited;
  }

  let parsedBody: Record<string, unknown> | null = null;
  try {
    const raw = JSON.parse(bodyText);
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      parsedBody = raw as Record<string, unknown>;
    }
  } catch {}
  if (!parsedBody) {
    return jsonResponse({ error: "Invalid payload" }, 400, requestId);
  }

  // Chat-app concepts read BEFORE stripping. Soul selection (`assistant_id`),
  // project context (`project_id`) and the live-turn relay target
  // (`session_id`) are resolved locally and must never leak downstream.
  const assistantId = stringField(parsedBody.assistant_id);
  const projectId = stringField(parsedBody.project_id);
  const sessionId = stringField(parsedBody.session_id);
  delete parsedBody.session_id;
  delete parsedBody.assistant_id;
  delete parsedBody.project_id;

  const parsed = AskBody.safeParse(parsedBody);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid payload" }, 400, requestId);
  }
  const question = parsed.data.question;
  const collectionId = parsed.data.collection_id ?? null;

  // Collection scope allowlist (defense-in-depth; the group key is scoped
  // upstream as well). Matching both bare and `scope:` forms keeps stored v1
  // ids and v2 scope ids interoperable.
  if (
    collectionId &&
    !collectionAllowed(collectionId, resolved.collectionIds)
  ) {
    return jsonResponse({ error: SCOPE_ERROR }, 403, requestId);
  }

  // v2 writes answers with the app's own model. A keyless Venice config
  // otherwise surfaces as a cryptic late 401 mid-stream — say it up front.
  if (!isWriterConfigured()) {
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

  // Relay live turns only for shared project chats — personal chats have no
  // watchers by definition.
  let relaySessionId: string | null = null;
  if (sessionId && projectId) {
    const session = db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, sessionId))
      .get();
    if (session?.projectId && canReadChatSession(ctx.user, session)) {
      relaySessionId = sessionId;
    }
  }
  let soulBody: string | null = null;
  if (assistantId) {
    const assistant = getUsableAssistant(ctx.user, assistantId);
    if (assistant) soulBody = parseSoulFile(assistant.soul).body || null;
  }
  let projectInstructions: string | null = null;
  if (projectId) {
    const project = getAccessibleProject(ctx.user, projectId);
    if (project?.instructions.trim()) {
      projectInstructions = project.instructions.trim();
    }
  }

  db.insert(usageEvents)
    .values({
      id: newId(),
      userId: ctx.user.id,
      kind: "message",
      collectionId,
      metadata: JSON.stringify({
        path: "/api/ask/stream",
        ...(assistantId ? { assistantId } : {}),
      }),
    })
    .run();

  const analyticsBlock = renderCortexAnalytics(
    getAppSettings().cortexAnalyticsTemplate,
    ctx.user
  );

  const stream = streamCortexV2Ask({
    question,
    apiKey: resolved.apiKey,
    collectionId,
    useAgentic: parsed.data.use_agentic === true,
    useReranking: parsed.data.use_reranking ?? undefined,
    history: normalizeHistory(parsedBody.conversation_history),
    analyticsBlock,
    soulBody,
    projectInstructions,
    requestId,
    signal,
  });

  // Phase B live-turn relay: tee the answer stream — one branch to the asker
  // unchanged, the other parsed for content tokens and re-published on the
  // chat's bus channel so project members watch the turn live.
  let responseBody = stream;
  if (relaySessionId) {
    const [toClient, toRelay] = stream.tee();
    responseBody = toClient;
    const byName = ctx.user.username || ctx.user.email;
    relayTurn(relaySessionId, ctx.user.id, byName, question, toRelay);
  }

  return new Response(responseBody, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Request-ID": requestId,
    },
  });
}

// Reads the teed answer stream and republishes it as bus events: turn_start
// (with the question, so watchers render it immediately), token frames, and
// turn_done (watchers then refetch the settled, attributed state). Fire and
// forget — a relay failure must never affect the asker's stream.
async function relayTurn(
  sessionId: string,
  byId: string,
  byName: string,
  question: string,
  stream: ReadableStream<Uint8Array>
): Promise<void> {
  const publish = (event: Parameters<typeof publishChatEvent>[1]) =>
    publishChatEvent(sessionId, event);
  // Registry first, so members opening the chat mid-stream get a replay.
  const turn = startLiveTurn(sessionId, { by: byId, byName, question });
  publish({
    kind: "turn_start",
    updatedAt: Date.now(),
    by: byId,
    byName,
    question,
  });
  try {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data: ")) continue;
        try {
          const data = JSON.parse(trimmed.slice(6));
          if (typeof data.content === "string" && data.content) {
            // Only the selected live stream owns relay/replay state. An older
            // overlapping ask still completes for its caller, without borrowing
            // the newer stream's registry or publishing its completion.
            if (appendLiveTurn(sessionId, data.content, turn)) publish({
              kind: "token",
              updatedAt: Date.now(),
              by: byId,
              token: data.content,
            });
          }
        } catch {
          // malformed frame — skip
        }
      }
    }
  } catch {
    // asker aborted or upstream dropped — fall through to turn_done
  } finally {
    if (endLiveTurn(sessionId, turn)) {
      publish({ kind: "turn_done", updatedAt: Date.now(), by: byId });
    }
  }
}

// --- /api/proxy/[...path] ---------------------------------------------------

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
 * Map a Cortex/LLM failure onto the UI's contract: authoritative 4xx verdicts
 * pass through, rate limits forward the daemon's own `Retry-After` (falling
 * back to the daemon's per-minute burst window when the header was absent),
 * everything else is a 502 the browser's GET retry may handle. The upstream
 * URL never leaks.
 */
function backendErrorResponse(err: unknown, requestId: string): NextResponse {
  if (err instanceof BackendError) {
    const status = err.status >= 400 && err.status < 600 ? err.status : 502;
    return jsonResponse(
      { error: err.message, ...(err.code ? { code: err.code } : {}) },
      status,
      requestId,
      status === 429 ? { "Retry-After": err.retryAfter ?? "60" } : {}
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
    return jsonResponse({ error: "Unauthorized" }, 401, requestId);
  }

  const resolved: ResolvedKey | null = getGroupChatKey(ctx.user);
  if (!resolved) {
    return jsonResponse(
      { error: "No chat access. Ask an administrator to assign you to a group." },
      403,
      requestId
    );
  }

  const parsedUrl = new URL(url);
  const upstreamPath = parsedUrl.pathname.replace(/^\/api\/proxy/, "");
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
        const taskId = decodeIdentifier(route.param);
        if (!taskId) {
          return jsonResponse({ error: BAD_IDENTIFIER }, 400, requestId);
        }
        const task = await getTask(taskId, resolved.apiKey);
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
        const documentId = decodeIdentifier(route.param);
        if (!documentId) {
          return jsonResponse({ error: BAD_IDENTIFIER }, 400, requestId);
        }
        // Unscoped id lookups rely on the group's Cortex v2 read key: the
        // daemon filters `/v1/evidence/:id` and `/v1/evidence/by-source` by
        // the key's scopes, so an id outside them resolves to 404 upstream.
        // A caller-named `?scope=`/`?collection_id=` is additionally checked
        // against the group's local allowlist (defense-in-depth) and passed
        // through so the by-source lookup stays inside that scope.
        const requestedScope =
          parsedUrl.searchParams.get("scope") ??
          parsedUrl.searchParams.get("collection_id");
        if (
          requestedScope &&
          !collectionAllowed(requestedScope, resolved.collectionIds)
        ) {
          return jsonResponse({ error: SCOPE_ERROR }, 403, requestId);
        }
        const content = await assembleDocumentContent(
          documentId,
          resolved.apiKey,
          requestedScope ?? undefined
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

        // `collection_id` is optional, but when present it must be a string —
        // silently coercing a number would either widen or hide the scope.
        const rawCollectionId = parsed.collection_id;
        if (
          rawCollectionId !== undefined &&
          rawCollectionId !== null &&
          typeof rawCollectionId !== "string"
        ) {
          return jsonResponse({ error: "Invalid payload" }, 400, requestId);
        }
        const collectionId = stringField(rawCollectionId);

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
          return jsonResponse({ error: SCOPE_ERROR }, 403, requestId);
        }

        const question =
          typeof parsed.question === "string" ? parsed.question.trim() : "";
        if (!question || question.length > MAX_QUESTION_CHARS) {
          return jsonResponse({ error: "Invalid payload" }, 400, requestId);
        }

        if (!isWriterConfigured()) {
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

      default: {
        // Exhaustive guard: a new allowlist kind must be handled above; never
        // fall through to an untyped passthrough.
        const unreachable: never = route.kind;
        void unreachable;
        return jsonResponse({ error: "Not found" }, 404, requestId);
      }
    }
  } catch (err) {
    return backendErrorResponse(err, requestId);
  }
}
