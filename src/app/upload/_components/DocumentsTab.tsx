"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, ErrorBanner, Select, Table, Td, Th } from "@/components/admin/ui";
import { t } from "@/lib/i18n";
import ConfirmModal from "./ConfirmModal";

interface BackendDocument {
  id: string;
  filename?: string;
  source?: string;
  collection_id?: string | null;
  status?: string;
  // Cortex v2 Tier A–D enrichment state (tier_d | partial | embedded | basic | …).
  enrichment_status?: string;
  chunk_count?: number;
  processing_progress?: number;
  image_progress_current?: number;
  image_progress_total?: number;
  entity_count?: number;
  unembedded_chunk_count?: number;
  injection_flagged?: boolean;
  injection_reason?: string;
  // Terminal "nothing to ingest" state (backend 2026-08-15+): the document is
  // completed, not failed — no retry can change the outcome. `content_note`
  // is the backend's operator-facing explanation.
  content_status?: "empty" | "encrypted" | null;
  content_note?: string;
  created_at?: string;
  [k: string]: unknown;
}

interface Collection {
  id: string;
  name: string;
}

function isDocProcessing(status?: string): boolean {
  const s = (status || "").toLowerCase();
  return (
    s === "processing" ||
    s === "running" ||
    s === "pending" ||
    s === "queued" ||
    s === "in_progress"
  );
}

function isDocCompleted(status?: string): boolean {
  const s = (status || "").toLowerCase();
  return s === "completed" || s === "complete" || s === "done" || s === "ready";
}

// Cortex v2 Tier states that need no further automatic enrichment. `partial`
// is deliberately NOT here: it means "some chunks enriched, at least one still
// pending" — the daemon decides whether a job is still running.
const TERMINAL_ENRICHMENT = new Set([
  "tier_d",
  "embedded",
  "basic",
  "skipped_low_signal",
]);

const ACTIVE_ENRICHMENT = new Set([
  "pending",
  "processing",
  "queued",
  "running",
  "in_progress",
  "enriching",
]);

/**
 * True while this document is genuinely mid-pipeline. `partial` alone is not
 * enough (it can be an abandoned gap, and polling on it spun forever before),
 * but an in-flight job reported by /tasks?status=running still refreshes the
 * whole list. Explicitly-active Tier states and Tier-less v1 documents count.
 */
function isDocBusy(doc: BackendDocument): boolean {
  const enrichment = (doc.enrichment_status || "").toLowerCase();
  if (TERMINAL_ENRICHMENT.has(enrichment)) return false;
  if (ACTIVE_ENRICHMENT.has(enrichment)) return true;
  // No Tier state yet (legacy/v1 document): fall back to the lifecycle field.
  return !doc.enrichment_status && isDocProcessing(doc.status);
}

const ENRICHMENT_I18N: Record<
  string,
  | "enrichmentTierD"
  | "enrichmentEmbedded"
  | "enrichmentBasic"
  | "enrichmentPartial"
  | "enrichmentLowSignal"
  | "enrichmentEnriching"
> = {
  tier_d: "enrichmentTierD",
  embedded: "enrichmentEmbedded",
  basic: "enrichmentBasic",
  partial: "enrichmentPartial",
  skipped_low_signal: "enrichmentLowSignal",
  pending: "enrichmentEnriching",
  processing: "enrichmentEnriching",
  queued: "enrichmentEnriching",
  running: "enrichmentEnriching",
};

function enrichmentLabel(status: string): string {
  const key = ENRICHMENT_I18N[status.toLowerCase()];
  return key ? t(key) : status;
}

function enrichmentTone(state: string): string {
  switch (state) {
    case "tier_d":
    case "embedded":
      return "var(--success)";
    case "partial":
      return "var(--warning)";
    default:
      return "var(--fg2)";
  }
}

function EnrichmentChip({ status }: { status?: string }) {
  if (!status) return null;
  const key = status.toLowerCase();
  return (
    <span
      className="text-[10.5px] uppercase tracking-[0.08em] px-2 py-0.5 rounded-[var(--radius-sm)] inline-block"
      title={t("enrichmentTooltip", { status })}
      style={{
        background: "var(--muted)",
        color: enrichmentTone(key),
        fontFamily: "var(--font-mono)",
      }}
    >
      {enrichmentLabel(status)}
    </span>
  );
}

// A document can complete processing yet be silently broken — the backend
// persists the signals (entity_count -1 = unknown) and the "degraded" state
// is derived client-side, mirroring the Cortex admin UI.
function degradedReason(doc: BackendDocument): string | null {
  if (!isDocCompleted(doc.status)) return null;
  // Empty / password-protected sources have nothing to extract or embed —
  // complete, not degraded (same precedence as the Cortex admin UI).
  if (doc.content_status) return null;
  if (doc.entity_count === 0) return t("degradedNoEntities");
  if ((doc.unembedded_chunk_count ?? 0) > 0)
    return t("degradedUnembedded", { count: doc.unembedded_chunk_count! });
  return null;
}

function WarnChip({ label, title }: { label: string; title?: string }) {
  return (
    <span
      className="text-[10.5px] uppercase tracking-[0.08em] px-2 py-0.5 rounded-[var(--radius-sm)] inline-block"
      title={title}
      style={{
        background: "color-mix(in oklch, var(--warning) 16%, transparent)",
        color: "var(--warning)",
        fontFamily: "var(--font-mono)",
      }}
    >
      {label}
    </span>
  );
}

// Grey, non-alarming chip for states that are a property of the source file
// rather than a pipeline problem (no-content / password-protected documents).
function NeutralChip({ label, title }: { label: string; title?: string }) {
  return (
    <span
      className="text-[10.5px] uppercase tracking-[0.08em] px-2 py-0.5 rounded-[var(--radius-sm)] inline-block"
      title={title}
      style={{
        background: "var(--muted)",
        color: "var(--fg2)",
        fontFamily: "var(--font-mono)",
      }}
    >
      {label}
    </span>
  );
}

function StatusChip({ status }: { status?: string }) {
  const s = (status || "").toLowerCase();
  const color = (() => {
    if (s === "completed" || s === "complete" || s === "done" || s === "ready")
      return "var(--success)";
    if (s === "failed" || s === "error") return "var(--destructive)";
    if (isDocProcessing(s)) return "var(--accent)";
    return "var(--fg2)";
  })();
  return (
    <span
      className="text-[10.5px] uppercase tracking-[0.08em] px-2 py-0.5 rounded-[var(--radius-sm)] inline-block"
      style={{
        background: "var(--muted)",
        color,
        fontFamily: "var(--font-mono)",
      }}
    >
      {status || "—"}
    </span>
  );
}

function DocStatusCell({ doc }: { doc: BackendDocument }) {
  const processing = isDocBusy(doc);
  const progress =
    typeof doc.processing_progress === "number"
      ? doc.processing_progress
      : undefined;
  const degraded = degradedReason(doc);
  return (
    <div className="space-y-1.5 min-w-[140px]">
      <div className="flex flex-wrap gap-1">
        <StatusChip status={doc.status} />
        <EnrichmentChip status={doc.enrichment_status} />
        {doc.content_status && (
          <NeutralChip
            label={
              doc.content_status === "encrypted"
                ? t("protectedBadge")
                : t("noContentBadge")
            }
            title={
              doc.content_note ||
              (doc.content_status === "encrypted"
                ? t("protectedNote")
                : t("noContentNote"))
            }
          />
        )}
        {degraded && <WarnChip label={t("degradedBadge")} title={degraded} />}
        {doc.injection_flagged && (
          <WarnChip
            label={t("injectionFlaggedBadge")}
            title={doc.injection_reason || undefined}
          />
        )}
      </div>
      {processing && typeof progress === "number" && (
        <div>
          <div
            className="h-1 w-full rounded-full overflow-hidden"
            style={{ background: "var(--muted)" }}
          >
            <div
              style={{
                width: `${Math.min(100, Math.max(0, progress))}%`,
                background: "var(--accent)",
                height: "100%",
                transition: "width 300ms ease-out",
              }}
            />
          </div>
          <div
            className="text-[10.5px] mt-0.5"
            style={{ color: "var(--fg2)", fontFamily: "var(--font-mono)" }}
          >
            {Math.round(progress)}%
          </div>
        </div>
      )}
    </div>
  );
}

// Page size for the documents list. The backend enforces `limit` server-side
// (it used to ignore it and return everything), so the tab pages explicitly:
// "load more" grows the window and polling refetches the whole grown window.
const DOCS_PAGE_SIZE = 200;

export default function DocumentsTab() {
  const [docs, setDocs] = useState<BackendDocument[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(DOCS_PAGE_SIZE);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [selectedCollection, setSelectedCollection] = useState<string>("");
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [activeJobs, setActiveJobs] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingBusy, setPendingBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BackendDocument | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const scopeQuery = selectedCollection
        ? `&collection_id=${encodeURIComponent(selectedCollection)}`
        : "";
      const [d, c, s, r] = await Promise.all([
        fetch(`/api/admin/library/documents?limit=${visibleLimit}${scopeQuery}`).then(
          (x) => x.json()
        ),
        fetch("/api/admin/library/collections").then((x) => x.json()),
        fetch("/api/admin/library/stats")
          .then((x) => x.json())
          .catch(() => ({})),
        // Active ingest/enrich/reembed jobs — the authoritative "keep
        // refreshing" signal, independent of per-document Tier state.
        fetch("/api/admin/library/tasks?status=running&limit=20")
          .then((x) => x.json())
          .catch(() => ({})),
      ]);
      if (d.error) throw new Error(d.error);
      setDocs(d.documents ?? []);
      setTotal(typeof d.total === "number" ? d.total : null);
      setCollections(c.collections ?? []);
      setPendingCount(
        typeof s?.pending_task_count === "number" ? s.pending_task_count : 0
      );
      setActiveJobs(Array.isArray(r?.tasks) ? r.tasks.length : 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failedToLoad"));
    } finally {
      setLoading(false);
    }
  }, [visibleLimit, selectedCollection]);

  useEffect(() => {
    load();
  }, [load]);

  // Refresh while a job is actually running (from tasks/stats) or a document is
  // explicitly mid-enrichment. An abandoned `partial` document no longer spins
  // the loop; a genuinely running enrichment never freezes the table.
  const pollingRef = useRef<number | null>(null);
  const anyProcessing =
    activeJobs > 0 || pendingCount > 0 || docs.some((d) => isDocBusy(d));

  useEffect(() => {
    if (!anyProcessing) {
      if (pollingRef.current) {
        window.clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
      return;
    }
    if (pollingRef.current) return;
    pollingRef.current = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 3000);
    return () => {
      if (pollingRef.current) {
        window.clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [anyProcessing, load]);

  const collectionName = (id?: string | null) =>
    id ? collections.find((c) => c.id === id)?.name ?? id : "—";

  // `upload://…` document ids must be encoded as a single path segment for the
  // dynamic [id] route. The scope rides as a query param so delete/reprocess
  // hit the document's real scope instead of the daemon default.
  const docScopeParam = (doc: BackendDocument): string => {
    const scope = doc.collection_id ?? (selectedCollection || undefined);
    return scope ? `?collection_id=${encodeURIComponent(scope)}` : "";
  };

  const documentPath = (doc: BackendDocument): string =>
    `/api/admin/library/documents/${encodeURIComponent(doc.id)}`;

  async function reprocess(doc: BackendDocument) {
    setBusyId(doc.id);
    setError(null);
    try {
      const res = await fetch(`${documentPath(doc)}/reprocess${docScopeParam(doc)}`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      // 507 = backend disk-free guardrail (MIN_FREE_DISK_MB) refused the job.
      if (res.status === 507) throw new Error(t("serverStorageFull"));
      if (!res.ok) throw new Error(data.error || t("failedToLoad"));
      setToast(t("reprocessQueued"));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failedToLoad"));
    } finally {
      setBusyId(null);
    }
  }

  async function processPending() {
    setPendingBusy(true);
    setError(null);
    try {
      const res = await fetch(
        "/api/admin/library/documents/process-pending",
        {
          method: "POST",
          ...(selectedCollection
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ collection_id: selectedCollection }),
              }
            : {}),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("failedToLoad"));
      setToast(t("pendingQueued"));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failedToLoad"));
    } finally {
      setPendingBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`${documentPath(deleteTarget)}${docScopeParam(deleteTarget)}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t("failedToDelete"));
    setDeleteTarget(null);
    await load();
  }

  // A manual admin action: never block on v2's absent pending_task_count.
  const processPendingBlock = pendingBusy ? "" : "";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p
          className="text-[13px] max-w-3xl min-w-[12rem] flex-1"
          style={{ color: "var(--fg2)" }}
        >
          {t("documentsDescription")}
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[12rem]">
            <Select
              label={t("collection")}
              value={selectedCollection}
              onChange={(e) => {
                setSelectedCollection(e.target.value);
                setVisibleLimit(DOCS_PAGE_SIZE);
              }}
            >
              <option value="">{t("allCollections")}</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <Button
            onClick={processPending}
            disabled={pendingBusy || !!processPendingBlock}
            title={processPendingBlock || undefined}
          >
            {pendingBusy ? t("processingPending") : t("processPending")}
          </Button>
        </div>
      </div>

      <ErrorBanner message={error} />
      {toast && (
        <div
          className="text-[12px] rounded-[var(--radius)] px-3 py-2 border"
          style={{
            background: "color-mix(in oklch, var(--success) 14%, transparent)",
            borderColor:
              "color-mix(in oklch, var(--success) 32%, transparent)",
            color: "var(--success)",
          }}
        >
          {toast}
        </div>
      )}

      {anyProcessing && (
        <div
          className="text-[12.5px] rounded-[var(--radius)] px-3 py-2 border flex items-center gap-2"
          style={{
            background: "color-mix(in oklch, var(--accent) 12%, transparent)",
            borderColor: "color-mix(in oklch, var(--accent) 30%, transparent)",
            color: "var(--accent)",
          }}
        >
          <span
            className="inline-block rounded-full"
            style={{
              width: 7,
              height: 7,
              background: "currentColor",
              animation: "pulse-dot 1.2s ease-in-out infinite",
            }}
          />
          {t("pipelineBusy")}
        </div>
      )}

      {loading ? (
        <div className="text-[13px]" style={{ color: "var(--fg2)" }}>
          {t("loading")}
        </div>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>{t("tableFilename")}</Th>
              <Th>{t("tableCollections")}</Th>
              <Th>{t("tableStatus")}</Th>
              <Th>{t("tableCreated")}</Th>
              <Th>{t("actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {docs.length === 0 && (
              <tr>
                <Td className="text-[var(--fg2)]">{t("noDocuments")}</Td>
                <Td>{""}</Td>
                <Td>{""}</Td>
                <Td>{""}</Td>
                <Td>{""}</Td>
              </tr>
            )}
            {docs.map((d) => {
              const processing = isDocBusy(d);
              const blockMsg = processing ? t("blockedDocProcessing") : "";
              return (
                <tr key={d.id}>
                  <Td>
                    <div
                      className="truncate max-w-[220px] sm:max-w-[320px]"
                      style={{ color: "var(--fg1)" }}
                      title={d.filename || d.source || d.id}
                    >
                      {d.filename || d.source || d.id}
                    </div>
                    <div
                      className="text-[11px] truncate max-w-[220px] sm:max-w-[320px]"
                      style={{
                        color: "var(--fg2)",
                        fontFamily: "var(--font-mono)",
                      }}
                    >
                      {d.id}
                    </div>
                  </Td>
                  <Td>
                    <span
                      className="text-[11px] px-2 py-0.5 rounded-[var(--radius-sm)]"
                      style={{
                        background: "var(--muted)",
                        color: "var(--fg1)",
                      }}
                    >
                      {collectionName(d.collection_id)}
                    </span>
                  </Td>
                  <Td>
                    <DocStatusCell doc={d} />
                  </Td>
                  <Td
                    style={{
                      color: "var(--fg2)",
                      fontFamily: "var(--font-mono)",
                    }}
                    className="text-[12px]"
                  >
                    {d.created_at
                      ? new Date(d.created_at).toLocaleDateString()
                      : "—"}
                  </Td>
                  <Td>
                    <div className="flex gap-2 whitespace-nowrap">
                      <Button
                        variant="outline"
                        onClick={() => reprocess(d)}
                        disabled={busyId === d.id || processing}
                        title={blockMsg || undefined}
                      >
                        {busyId === d.id ? t("reprocessing") : t("reprocess")}
                      </Button>
                      <Button
                        variant="danger"
                        onClick={() => setDeleteTarget(d)}
                        disabled={processing}
                        title={blockMsg || undefined}
                      >
                        {t("delete")}
                      </Button>
                    </div>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}

      {!loading && total !== null && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-[12px]" style={{ color: "var(--fg2)" }}>
            {t("documentsShowing", { shown: docs.length, total })}
          </span>
          {total > docs.length && (
            <Button
              onClick={() => setVisibleLimit((v) => v + DOCS_PAGE_SIZE)}
            >
              {t("loadMoreDocuments", { remaining: total - docs.length })}
            </Button>
          )}
        </div>
      )}

      <ConfirmModal
        open={!!deleteTarget}
        title={t("deleteDocument")}
        body={t("deleteDocumentWarning")}
        confirmLabel={t("delete")}
        confirmPhrase={deleteTarget?.filename || deleteTarget?.id || ""}
        confirmPhraseLabel={t("deleteDocumentConfirmLabel")}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
