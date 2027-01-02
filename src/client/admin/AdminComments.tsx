import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminCommentItem, AdminReportItem } from "@shared/types";
import { apiGet, apiPatch, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { useToast } from "../lib/toast";
import { EmptyState, ErrorBox, Loading, SectionCard, StatusBadge } from "../components/ui";

export function AdminComments() {
  const [tab, setTab] = useState<"comments" | "reports">("comments");
  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Commentaires &amp; signalements</h1>
      </header>
      <div className="tabs" role="tablist" aria-label="Section de modération">
        <button type="button" role="tab" aria-selected={tab === "comments"} className={`tab${tab === "comments" ? " active" : ""}`} onClick={() => setTab("comments")}>
          Commentaires
        </button>
        <button type="button" role="tab" aria-selected={tab === "reports"} className={`tab${tab === "reports" ? " active" : ""}`} onClick={() => setTab("reports")}>
          Signalements
        </button>
      </div>
      {tab === "comments" ? <CommentsPanel /> : <ReportsPanel />}
    </>
  );
}

const COMMENT_STATUSES = ["", "visible", "hidden", "deleted"] as const;
const REPORT_STATUSES = ["", "open", "resolved", "dismissed"] as const;

function CommentsPanel() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [pending, setPending] = useState<{ id: string; next: "visible" | "hidden" | "deleted" } | null>(null);

  const query = useQuery({
    queryKey: ["admin-comments", status, q],
    queryFn: () => apiGet<{ comments: AdminCommentItem[] }>("/admin/comments", { status, q }),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin-comments"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-stats"] }),
    ]);
  };

  const changeStatus = async (id: string, next: "visible" | "hidden" | "deleted") => {
    setPending({ id, next });
    try {
      await apiPatch(`/admin/comments/${id}`, { status: next });
      await refresh();
      notify("Statut du commentaire mis à jour.", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setPending(null);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setQ(search.trim());
  };

  return (
    <SectionCard title="Commentaires" id="comments-mod-title">
      <div className="toolbar">
        <form className="toolbar-search" role="search" onSubmit={submit}>
          <label htmlFor="admin-comment-search" className="sr-only">Rechercher</label>
          <input id="admin-comment-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Texte, pseudonyme, nom…" />
          <button type="submit" className="button">Rechercher</button>
        </form>
        <label className="inline-field">
          <span>Statut</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {COMMENT_STATUSES.map((value) => (
              <option key={value} value={value}>{value === "" ? "Tous" : value}</option>
            ))}
          </select>
        </label>
      </div>
      {query.isLoading && <Loading />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && query.data.comments.length === 0 && <EmptyState title="Aucun commentaire." />}
      {query.data && query.data.comments.length > 0 && (
        <ul className="moderation-list">
          {query.data.comments.map((comment) => (
            <li key={comment.id} className="card moderation-item">
              <div className="moderation-meta">
                <strong>{comment.displayName ?? "Compte supprimé"}</strong>{" "}
                <span className="muted">{comment.username ? `@${comment.username}` : "—"}</span>
                {comment.isAnonymous && <span className="badge badge-muted">Anonyme</span>}
                <StatusBadge status={comment.status} />
                <span className="muted small">
                  {comment.targetType === "page" ? "Page" : "Article"} : {comment.targetTitle ?? "—"} · {formatDateTime(comment.createdAt)}
                </span>
                {comment.reportsCount > 0 && <span className="badge badge-warning">{comment.reportsCount} signalement(s)</span>}
              </div>
              <p className="moderation-body">{comment.body}</p>
              <div className="button-row">
                {comment.status !== "visible" && (
                  <button type="button" className="button button-sm" disabled={pending !== null} onClick={() => void changeStatus(comment.id, "visible")}>
                    {pending?.id === comment.id && pending.next === "visible" ? "Mise à jour…" : "Rendre visible"}
                  </button>
                )}
                {comment.status !== "hidden" && (
                  <button type="button" className="button button-sm" disabled={pending !== null} onClick={() => void changeStatus(comment.id, "hidden")}>
                    {pending?.id === comment.id && pending.next === "hidden" ? "Mise à jour…" : "Masquer"}
                  </button>
                )}
                {comment.status !== "deleted" && (
                  <button type="button" className="button button-danger button-sm" disabled={pending !== null} onClick={() => { if (window.confirm("Supprimer ce commentaire ?")) void changeStatus(comment.id, "deleted"); }}>
                    {pending?.id === comment.id && pending.next === "deleted" ? "Suppression…" : "Supprimer"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function ReportsPanel() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [status, setStatus] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<{ id: string; next: "resolved" | "dismissed" } | null>(null);

  const query = useQuery({
    queryKey: ["admin-reports", status],
    queryFn: () => apiGet<{ reports: AdminReportItem[] }>("/admin/reports", { status }),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin-reports"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-comments"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-stats"] }),
    ]);
  };

  const resolve = async (id: string, next: "resolved" | "dismissed") => {
    setPending({ id, next });
    try {
      await apiPatch(`/admin/reports/${id}`, { status: next, note: notes[id]?.trim() || null });
      await refresh();
      notify("Signalement traité.", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setPending(null);
    }
  };

  return (
    <SectionCard title="Signalements" id="reports-mod-title">
      <div className="toolbar">
        <label className="inline-field">
          <span>Statut</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {REPORT_STATUSES.map((value) => (
              <option key={value} value={value}>{value === "" ? "Tous" : value}</option>
            ))}
          </select>
        </label>
      </div>
      {query.isLoading && <Loading />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && query.data.reports.length === 0 && <EmptyState title="Aucun signalement." />}
      {query.data && query.data.reports.length > 0 && (
        <ul className="moderation-list">
          {query.data.reports.map((report) => (
            <li key={report.id} className="card moderation-item">
              <div className="moderation-meta">
                <StatusBadge status={report.status} />
                <span className="badge badge-warning">{report.reason}</span>
                <span className="muted small">Signalé par @{report.reporterUsername} · {formatDateTime(report.createdAt)}</span>
              </div>
              <blockquote className="moderation-quote">{report.commentBody}</blockquote>
              {report.details && <p className="small">Détails : {report.details}</p>}
              {report.status === "open" ? (
                <div className="report-resolution">
                  <label className="field">
                    <span>Note de résolution (facultatif)</span>
                    <input
                      type="text"
                      value={notes[report.id] ?? ""}
                      onChange={(event) => setNotes((prev) => ({ ...prev, [report.id]: event.target.value }))}
                      maxLength={1000}
                    />
                  </label>
                  <div className="button-row">
                    <button type="button" className="button button-primary button-sm" disabled={pending !== null} onClick={() => void resolve(report.id, "resolved")}>
                      {pending?.id === report.id && pending.next === "resolved" ? "Traitement…" : "Marquer résolu"}
                    </button>
                    <button type="button" className="button button-ghost button-sm" disabled={pending !== null} onClick={() => void resolve(report.id, "dismissed")}>
                      {pending?.id === report.id && pending.next === "dismissed" ? "Traitement…" : "Rejeter"}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="small muted">Traité le {formatDateTime(report.resolvedAt)}{report.resolutionNote ? ` · ${report.resolutionNote}` : ""}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
