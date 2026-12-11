"use client";

import { useState, useEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Source } from "@/types";
import { t } from "@/lib/i18n";
import { useLocale } from "@/lib/i18n-client";

interface Props {
  source: Source;
  onClose: () => void;
}

interface ContentChunk {
  id: string;
  content: string;
  chunk_index: number;
}

interface DocumentContent {
  id: string;
  filename: string;
  sourceUri?: string;
  chunks: ContentChunk[];
}

function newRequestId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Fetch the whole source document. The id can be a Cortex v2 evidence id
 * (`ev_*`), an `upload://…` / `git://…` source URI, or a bare filename — all
 * of which may contain routing characters, so the path segment is always
 * percent-encoded. The proxy decodes it before resolving the anchor.
 */
async function fetchDocumentContent(documentId: string): Promise<DocumentContent> {
  const res = await fetch(
    `/api/proxy/api/documents/${encodeURIComponent(documentId)}/content`,
    {
      headers: { "X-Request-ID": newRequestId() },
    }
  );
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return (await res.json()) as DocumentContent;
}

interface ChunkLocation {
  before: string;
  chunk: string;
  after: string;
}

/**
 * Mirrors the daemon's snippet cleaner (`stripBreadcrumb` in
 * `src/lib/backend/index.ts`): structural chunks carry a heading breadcrumb
 * (`Guide > Install`) ahead of the body. Server-only module, so the rule is
 * repeated here for the highlight matcher.
 */
function stripBreadcrumb(content: string): string {
  const text = content.replace(/\r\n?/g, "\n").trim();
  const split = text.indexOf("\n\n");
  if (split > 0 && split <= 200) {
    const head = text.slice(0, split);
    if (head.includes(" > ") || /^#{1,6}\s/.test(head)) {
      return text.slice(split + 2).trim();
    }
  }
  return text;
}

/**
 * Locate the cited passage inside the reassembled document.
 *
 * Cortex v2 strips heading breadcrumbs from chunk bodies and re-chunks on
 * ingest, so the recalled `source.content` is not guaranteed to appear
 * verbatim in the assembled text. Order of evidence:
 *   1. the cited chunk id (`chunk.id === source.chunk_id`),
 *   2. a chunk whose breadcrumb-stripped body equals the passage's,
 *   3. the passage (or its stripped body) as a substring of the assembled
 *      text — legacy rows,
 *   4. no anchor — render the document unhighlighted.
 */
function locateSourceChunk(
  chunks: ContentChunk[],
  source: Source
): ChunkLocation | null {
  const wanted = source.content.trim();
  if (!wanted) return null;
  const wantedBody = stripBreadcrumb(wanted);
  const ordered = [...chunks].sort((a, b) => a.chunk_index - b.chunk_index);
  const join = (list: ContentChunk[]) =>
    list
      .map((c) => c.content)
      .filter((text) => text.trim().length > 0)
      .join("\n\n");

  let index = ordered.findIndex((c) => c.id === source.chunk_id);
  if (index === -1) {
    index = ordered.findIndex(
      (c) =>
        stripBreadcrumb(c.content) === wantedBody ||
        c.content.trim() === wanted
    );
  }
  if (index !== -1) {
    return {
      before: join(ordered.slice(0, index)),
      // Highlight what the answer actually quoted.
      chunk: wanted,
      after: join(ordered.slice(index + 1)),
    };
  }

  const full = join(ordered);
  const atWanted = full.indexOf(wanted);
  const atBody = atWanted === -1 ? full.indexOf(wantedBody) : -1;
  const at = atWanted !== -1 ? atWanted : atBody;
  if (at === -1) return null;
  const matched = at === atWanted ? wanted : wantedBody;
  return {
    before: full.slice(0, at),
    chunk: matched,
    after: full.slice(at + matched.length),
  };
}

export default function SourceModal({ source, onClose }: Props) {
  useLocale();
  const [doc, setDoc] = useState<DocumentContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const highlightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const content = await fetchDocumentContent(source.document_id);
        if (cancelled) return;
        setDoc(content);
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [source.document_id]);

  // Scroll to highlighted chunk once content loads
  useEffect(() => {
    if (doc && highlightRef.current) {
      setTimeout(() => {
        highlightRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 100);
    }
  }, [doc]);

  function renderContent() {
    if (loading) {
      return (
        <div
          className="flex items-center justify-center py-12 text-[13px]"
          style={{ color: "var(--fg2)" }}
        >
          <svg className="w-4 h-4 animate-spin mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" d="M12 2a10 10 0 0 1 10 10" />
          </svg>
          {t("loadingDocument")}
        </div>
      );
    }

    if (error || !doc || doc.chunks.length === 0) {
      return (
        <div className="markdown-content text-sm">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {source.content}
          </ReactMarkdown>
        </div>
      );
    }

    const located = locateSourceChunk(doc.chunks, source);

    if (!located) {
      const fullContent = [...doc.chunks]
        .sort((a, b) => a.chunk_index - b.chunk_index)
        .map((c) => c.content)
        .join("\n\n");
      return (
        <div className="markdown-content text-sm">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {fullContent}
          </ReactMarkdown>
        </div>
      );
    }

    return (
      <>
        {located.before && (
          <div className="markdown-content text-sm opacity-55">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {located.before}
            </ReactMarkdown>
          </div>
        )}
        <div
          ref={highlightRef}
          className="markdown-content text-sm border-l-2 pl-4 py-2 my-2"
          style={{ borderColor: "var(--accent)" }}
        >
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {located.chunk}
          </ReactMarkdown>
        </div>
        {located.after && (
          <div className="markdown-content text-sm opacity-55">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {located.after}
            </ReactMarkdown>
          </div>
        )}
      </>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "oklch(0 0 0 / 0.60)", backdropFilter: "blur(4px)" }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl flex flex-col rounded-[var(--radius-xl)] border"
        style={{
          // 80vh compensated for --ui-scale (see globals.css zoom note);
          // --pwa-vh corrects iOS standalone's dvh mismeasure (layout.tsx).
          maxHeight: "calc(0.8 * var(--pwa-vh, 100dvh) / var(--ui-scale))",
          background: "var(--popover)",
          borderColor: "var(--border)",
          boxShadow: "var(--shadow-xl)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-4 border-b"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-[var(--radius)] flex items-center justify-center flex-shrink-0"
              style={{
                background:
                  "color-mix(in oklch, var(--accent) 15%, transparent)",
                color: "var(--accent)",
              }}
            >
              <svg
                className="w-4 h-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M14 2H6a2 2 0 0 0 -2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2V8z" />
                <path d="M14 2v6h6" />
                <path d="M16 13H8" />
                <path d="M16 17H8" />
                <path d="M10 9H8" />
              </svg>
            </div>
            <div className="min-w-0">
              <h3
                className="text-[14px] font-semibold truncate"
                style={{ color: "var(--fg1)" }}
              >
                {doc?.filename || source.metadata.filename}
              </h3>
              <p
                className="text-[11px]"
                style={{
                  color: "var(--fg2)",
                  fontFamily: "var(--font-mono)",
                }}
              >
                {t("relevance")}: {(source.score * 100).toFixed(0)}%
                {source.metadata.rerank_score !== undefined &&
                  ` · ${t("rerank")}: ${(source.metadata.rerank_score * 100).toFixed(0)}%`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 cursor-pointer transition-colors"
            style={{ color: "var(--fg2)" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--fg1)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--fg2)";
            }}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {renderContent()}
        </div>
      </div>
    </div>
  );
}
