import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuth } from "@/lib/auth/session";
import { forbidDemo } from "@/lib/auth/demo-guard";
import { getGroupChatKey } from "@/lib/auth/backend-key";
import { recallCortex, type CortexRecallItem } from "@/lib/backend";
import { db } from "@/lib/db/client";
import { usageEvents } from "@/lib/db/schema";
import { newId } from "@/lib/auth/crypto";
import {
  buildResearchQuestions,
  buildResearchSearchQueries,
  buildRevisionMessages,
  buildWriterMessages,
  isUsableAnswer,
  type ResearchFindings,
} from "@/lib/soul-author-prompt";
import {
  getPersonalityLlmConfig,
  streamChatCompletion,
} from "@/lib/personality-llm";

export const dynamic = "force-dynamic";

// Soul Builder, soulweaver architecture: Cortex v2 is RESEARCH ONLY (grounded
// evidence + beliefs from /v1/recall, each visible as a step in the client's
// log), then the SOUL.md is written with the excerpts inlined by the app's
// OpenAI-compatible writer. Sending the author meta-prompt as a Cortex ask
// query would trip the daemon's prompt-injection defense — never do that.
const Body = z.object({
  prompt: z.string().min(1).max(4000),
  collectionId: z.string().min(1).nullable().optional(),
  // Refine loop: both present = revise the draft instead of starting fresh.
  previousDraft: z.string().max(64_000).optional(),
  refinement: z.string().max(2000).optional(),
});

// One recall reaches the daemon (scope filtering + reranking happen there);
// its own transport timeout is 60s, matching the previous ask budget.
const WRITER_TIMEOUT_MS = 5 * 60_000;
const KEEPALIVE_MS = 10_000;
const RECALL_K = 12;
const MAX_SNIPPETS = 24;

/** Flat, single-line excerpt suitable for the writer's findings block. */
function excerpt(item: CortexRecallItem): string {
  const text = (item.content ?? item.statement ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length < 24) return "";
  return text.slice(0, 600);
}

/**
 * A research question is answered by the evidence itself: the top distinct
 * passages, quoted with their source, in recall order. No second LLM call, so
 * the writer stays the only model call in the run.
 */
function digestAnswer(
  items: CortexRecallItem[],
  snippets: string[]
): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const item of items) {
    if (lines.length >= 4) break;
    const text = excerpt(item);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const source =
      item.sourceUri ?? item.source_uri ?? item.metadata?.filename ?? item.id;
    lines.push(`- [${String(source)}] ${text}`);
  }
  if (lines.length === 0) return snippets.slice(0, 3).map((s) => `- ${s}`).join("\n");
  return lines.join("\n");
}

export async function POST(request: Request) {
  // One id per user action: forwarded to /v1/recall and the writer model and
  // echoed to the client (including early exits), so every leg correlates.
  const requestId =
    request.headers.get("x-request-id") ?? crypto.randomUUID();
  const reqHeaders = { "X-Request-ID": requestId };

  const ctx = await getAuth();
  if (!ctx) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: reqHeaders }
    );
  }
  // Shared demo account: each run fires a batch of recalls plus a writer
  // completion — an unmetered cost sink on a public instance.
  const blocked = forbidDemo(ctx.user);
  if (blocked) {
    blocked.headers.set("X-Request-ID", requestId);
    return blocked;
  }
  const resolved = getGroupChatKey(ctx.user);
  if (!resolved) {
    return NextResponse.json(
      { error: "No chat access. Ask an administrator to assign you to a group." },
      { status: 403, headers: reqHeaders }
    );
  }

  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payload" },
      { status: 400, headers: reqHeaders }
    );
  }
  const { prompt, collectionId, previousDraft, refinement } = parsed.data;

  // v2 writes with the app's own model — say so up front instead of a stale
  // "not configured" 500 after the research phase burned recall calls. This is
  // the same canonical gate as `isWriterConfigured()` in chat-routes.
  const llm = getPersonalityLlmConfig();
  if (!llm) {
    return NextResponse.json(
      {
        error:
          "Soul generation requires LLM_API_KEY (or a local LLM_BASE_URL)",
        detail:
          "Set LLM_API_KEY for Venice, or point LLM_BASE_URL at a keyless OpenAI-compatible server.",
      },
      { status: 503, headers: { "X-Request-ID": requestId } }
    );
  }

  db.insert(usageEvents)
    .values({
      id: newId(),
      userId: ctx.user.id,
      kind: "message",
      collectionId: collectionId ?? null,
      metadata: JSON.stringify({ path: "/api/me/souls/generate" }),
    })
    .run();

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (obj: Record<string, unknown>) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      const think = (step: string) => emit({ thinking: step });
      const status = (message: string) =>
        emit({ status: { stage: "researching", message } });
      // SSE comment lines during silent windows (the client parser only acts
      // on `data:` lines) so reverse proxies don't idle-timeout the browser
      // leg while a recall or the writer completion is in flight.
      let closed = false;
      const keepalive = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          closed = true;
        }
      }, KEEPALIVE_MS);

      const findings: ResearchFindings = { answers: [], snippets: [] };
      const seenSnippets = new Set<string>();
      const addSnippet = (text: string) => {
        if (!text || seenSnippets.has(text) || findings.snippets.length >= MAX_SNIPPETS) {
          return;
        }
        seenSnippets.add(text);
        findings.snippets.push(text);
      };

      // Grounded recall against the caller's group read key — scoped to the
      // chosen collection when the builder is narrowed to one.
      const recall = (query: string) =>
        recallCortex(
          {
            query,
            scopeId: collectionId ?? undefined,
            k: RECALL_K,
            rerank: true,
            requestId,
          },
          resolved.apiKey
        );

      try {
        const isRevision = !!(previousDraft && refinement);

        // ---- Phase 1: research (skipped on revisions — the draft already
        // carries the grounded specifics).
        if (!isRevision) {
          status("Researching the knowledge base…");

          const searched = new Set<string>();
          for (const query of buildResearchSearchQueries(prompt)) {
            if (request.signal.aborted) return;
            if (searched.has(query)) continue;
            searched.add(query);
            think(`Searching: "${query}"`);
            try {
              const res = await recall(query);
              const items = Array.isArray(res.items) ? res.items : [];
              for (const item of items) addSnippet(excerpt(item));
              think(`Found ${items.length} matching passages`);
            } catch (err) {
              think(
                `Search failed (${err instanceof Error ? err.message : "failed"}) — continuing`
              );
            }
          }

          for (const question of buildResearchQuestions(prompt)) {
            if (request.signal.aborted) return;
            if (searched.has(question)) continue;
            searched.add(question);
            think(`Recalling evidence for: ${question}`);
            try {
              const res = await recall(question);
              const items = Array.isArray(res.items) ? res.items : [];
              for (const item of items) addSnippet(excerpt(item));
              const answer = digestAnswer(items, findings.snippets);
              if (isUsableAnswer(answer)) {
                findings.answers.push({ question, answer });
                think(
                  `Grounded ${items.length} passages for this question`
                );
              } else {
                think(
                  items.length > 0
                    ? "Passages were too thin to ground this question — skipping"
                    : "No grounded passages for this question — skipping"
                );
              }
            } catch (err) {
              think(
                `Cortex error on this question (${err instanceof Error ? err.message : "failed"}) — continuing`
              );
            }
          }

          think(
            `Research complete: ${findings.answers.length} questions grounded, ${findings.snippets.length} excerpts`
          );
        }

        // ---- Phase 2: write with the app's OpenAI-compatible model.
        if (request.signal.aborted) return;
        think(
          isRevision
            ? "Revising the SOUL.md…"
            : `Writing the SOUL.md from ${findings.answers.length} grounded questions and ${findings.snippets.length} excerpts…`
        );
        emit({ status: { stage: "generating", message: "Writing the SOUL.md…" } });
        const messages = isRevision
          ? buildRevisionMessages(prompt, previousDraft!, refinement!)
          : buildWriterMessages(prompt, findings);

        // Hidden reasoning (when the model streams it) is surfaced as a
        // throttled status line — the user sees the model working instead of
        // a frozen "Writing…".
        let reasoningChars = 0;
        let lastReasoningStatus = 0;
        const stats = await streamChatCompletion(
          llm,
          messages,
          (token) => emit({ content: token }),
          AbortSignal.any([
            request.signal,
            AbortSignal.timeout(WRITER_TIMEOUT_MS),
          ]),
          {
            onReasoning: (delta) => {
              reasoningChars += delta.length;
              const now = Date.now();
              if (now - lastReasoningStatus > 2_000) {
                lastReasoningStatus = now;
                emit({
                  status: {
                    stage: "generating",
                    message: `Model is reasoning before writing… (${Math.round(reasoningChars / 4)} tokens so far)`,
                  },
                });
              }
            },
          }
        );

        if (stats.contentChars === 0) {
          // Never end a run silently: a thinking-by-default model that spent
          // the whole max_tokens budget on hidden reasoning, or a provider
          // that returned an empty choice, would otherwise look "stuck".
          const why =
            stats.reasoningChars > 0
              ? `the model spent its whole token budget on hidden reasoning (~${Math.round(stats.reasoningChars / 4)} tokens${stats.finishReason ? `, finish_reason=${stats.finishReason}` : ""}). Use a non-thinking model or raise its token budget.`
              : `the model returned no text${stats.finishReason ? ` (finish_reason=${stats.finishReason})` : ""}. Check the LLM configuration and try again.`;
          throw new Error(`empty answer — ${why}`);
        }

        emit({ done: true });
      } catch (err) {
        if (!request.signal.aborted) {
          const timedOut =
            err instanceof Error &&
            (err.name === "TimeoutError" || err.name === "AbortError");
          emit({
            error: timedOut
              ? `Generation failed: the model did not finish writing within ${WRITER_TIMEOUT_MS / 60_000} minutes. Try again, or check the LLM configuration.`
              : err instanceof Error
                ? `Generation failed: ${err.message}`
                : "Generation failed",
          });
        }
      } finally {
        closed = true;
        clearInterval(keepalive);
        try {
          controller.close();
        } catch {}
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Request-ID": requestId,
    },
  });
}
