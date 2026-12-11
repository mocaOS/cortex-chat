import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuth, getRequestMeta, type AuthContext } from "@/lib/auth/session";
import { isDemoUser } from "@/lib/demo";
import { getGroupChatKey, type ResolvedKey } from "@/lib/auth/backend-key";
import {
  ensureScopePrefix,
  getLlmConfig,
  isVeniceEndpoint,
} from "@/lib/backend";
import { streamCortexV2Ask, type LlmChatMessage } from "@/lib/backend/v2-chat";
import { db } from "@/lib/db/client";
import { usageEvents } from "@/lib/db/schema";
import { newId } from "@/lib/auth/crypto";
import { getAppSettings } from "@/lib/settings";
import { renderCortexAnalytics } from "@/lib/cortex-analytics";
import { getUsableAssistant, parseSoulFile } from "@/lib/souls";
import { canReadChatSession, getAccessibleProject } from "@/lib/projects";
import { chatSessions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  appendLiveTurn,
  endLiveTurn,
  publishChatEvent,
  startLiveTurn,
} from "@/lib/chat-events";

export const dynamic = "force-dynamic";

// Per-visitor throttle for the shared demo account. Demo visitors all ride
// one group key, so the backend's per-key/per-IP limits can't tell them
// apart (it only ever sees this server's address) — this sliding window is
// the visitor-level control; backend RATE_LIMIT_QPM / the monthly quota
// remain the aggregate backstop. In-memory like the register cooldown:
// per-process, resets on deploy, skipped when no client IP is attributable.
const demoAskWindow = new Map<string, number[]>();
const DEMO_ASK_LIMIT = 5; // messages per window per IP
const DEMO_ASK_WINDOW_MS = 60_000;

function demoRateLimitResponse(ip: string): NextResponse | null {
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
    return NextResponse.json(
      { error: "Rate limited" },
      { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
    );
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
  question: z.string().trim().min(1).max(20_000),
  collection_id: z.string().min(1).max(400).nullish(),
  use_agentic: z.boolean().nullish(),
  use_reranking: z.boolean().nullish(),
});

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Trim client history to the two roles the writer consumes. */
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
 * Scope tokens compare in their canonical `scope:` form so a group key that
 * stores bare ids and a client that sends `scope:`-prefixed ids (or the
 * reverse) still line up. `"*"` is the explicit wildcard. Empty list = all.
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
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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
    return NextResponse.json(
      { error: "No chat access. Ask an administrator to assign you to a group." },
      { status: 403 }
    );
  }

  if (isDemoUser(ctx.user)) {
    const { ip } = await getRequestMeta();
    const limited = demoRateLimitResponse(ip);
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
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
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
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  const question = parsed.data.question;
  const collectionId = parsed.data.collection_id ?? null;

  // Collection scope allowlist (defense-in-depth; the group key is scoped
  // upstream as well). Matching both bare and `scope:` forms keeps stored
  // v1 ids and v2 scope ids interoperable.
  if (
    collectionId &&
    !collectionAllowed(collectionId, resolved.collectionIds)
  ) {
    return NextResponse.json(
      { error: "This collection is not in your group's access scope." },
      { status: 403 }
    );
  }

  // v2 writes answers with the app's own model. A keyless Venice config
  // otherwise surfaces as a cryptic late 401 mid-stream — say it up front.
  const llm = getLlmConfig();
  if (isVeniceEndpoint(llm.baseUrl) && !llm.apiKey) {
    return NextResponse.json(
      {
        error: "LLM_API_KEY is not configured",
        detail:
          "Cortex v2 writes answers with an OpenAI-compatible model. Set LLM_API_KEY (Venice) or point LLM_BASE_URL at a local/keyless server.",
      },
      { status: 503, headers: { "X-Request-ID": requestId } }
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

export async function POST(request: Request) {
  const ctx = await getAuth();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // One id per user action: reuse the client's, or mint one. The v2 engine
  // forwards it to /v1/recall and the writer model, and we echo it here.
  const requestId =
    request.headers.get("x-request-id") ?? crypto.randomUUID();
  return handleAskStream({
    ctx,
    bodyText: await request.text(),
    requestId,
    signal: request.signal,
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
