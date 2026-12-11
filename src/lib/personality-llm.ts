import "server-only";
import { getLlmConfig, isVeniceEndpoint, type LlmConfig } from "@/lib/backend";
import {
  streamLlmCompletion,
  type LlmChatMessage,
  type LlmCompletionStats,
} from "@/lib/backend/v2-chat";

// Writer model for the personality Generate flow — soulweaver's architecture:
// Cortex is used for RESEARCH ONLY (benign questions), and the SOUL.md is
// written by a plain OpenAI-compatible chat-completions call with the findings
// inlined.
//
// In Cortex v2 the daemon no longer proxies completions, so the writer reads
// LLM_BASE_URL / LLM_API_KEY / LLM_MODEL directly (Venice by default, any
// OpenAI-compatible router otherwise). One model configuration for the whole
// product — no per-feature model stack.

export interface PersonalityLlmConfig extends LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function getPersonalityLlmConfig(): PersonalityLlmConfig | null {
  const config = getLlmConfig();
  // Venice is keyed; a LAN router may be keyless. A keyless Venice endpoint
  // surfaces as "not configured" instead of a late 401 mid-generation.
  if (!config.apiKey && isVeniceEndpoint(config.baseUrl)) return null;
  return {
    baseUrl: config.baseUrl,
    apiKey: config.apiKey ?? "",
    model: config.model,
  };
}

export type ChatMessage = LlmChatMessage;
export type ChatCompletionStats = LlmCompletionStats;

/**
 * Stream a chat completion, invoking onToken per content delta.
 *
 * Delegates to the shared `streamLlmCompletion` helper so the chat engine and
 * the writer parse the same OpenAI/Venice SSE contract (partial-line buffering,
 * `[DONE]`, non-SSE JSON fallback, `data: {"error": …}` frames). Thinking-
 * capable models may stream hidden reasoning in `reasoning_content` /
 * `reasoning`; when it arrives it is reported via `onReasoning` so callers can
 * show progress instead of silence.
 */
export async function streamChatCompletion(
  cfg: PersonalityLlmConfig,
  messages: ChatMessage[],
  onToken: (token: string) => void,
  signal: AbortSignal,
  options?: {
    temperature?: number;
    maxTokens?: number;
    onReasoning?: (delta: string) => void;
  }
): Promise<ChatCompletionStats> {
  return streamLlmCompletion(messages, {
    config: cfg,
    temperature: options?.temperature ?? 0.85,
    maxTokens: options?.maxTokens ?? 4000,
    signal,
    onToken,
    onReasoning: options?.onReasoning,
  });
}
