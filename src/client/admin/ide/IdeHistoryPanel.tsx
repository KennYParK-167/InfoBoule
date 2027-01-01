import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminArticleDetail, AdminPageDetail, ContentRevision } from "@shared/types";
import { apiGet, apiPost, errorMessage } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { useToast } from "../../lib/toast";
import { Modal } from "../../components/ui";
import { HistoryIcon, RefreshIcon } from "../../components/icons";

export function IdeHistoryPanel({
  resourceType,
  resourceId,
  onRestored,
}: {
  resourceType: "page" | "article" | null;
  resourceId: string | null;
  onRestored: (type: "page" | "article", detail: AdminPageDetail | AdminArticleDetail) => void;
}) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [previewRevision, setPreviewRevision] = useState<ContentRevision | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const basePath = resourceType === "page" ? "pages" : "articles";
  const query = useQuery({
    queryKey: ["ide-revisions", resourceType, resourceId],
    queryFn: () =>
      apiGet<{ revisions: ContentRevision[] }>(`/admin/${basePath}/${resourceId}/revisions`),
    enabled: Boolean(resourceType && resourceId),
  });

  if (!resourceType || !resourceId) {
    return (
      <div className="ide-panel-empty">
        <HistoryIcon width={22} height={22} />
        <p>Ouvrez une page ou un article pour consulter son historique de versions.</p>
      </div>
    );
  }

  const restore = async (revision: ContentRevision) => {
    if (
      !window.confirm(
        `Restaurer la version du ${formatDateTime(revision.createdAt)} (${revision.status === "published" ? "publiée" : "brouillon"}) ? Le contenu actuel sera remplacé et une nouvelle version sera créée dans l'historique.`,
      )
    ) {
      return;
    }
    setRestoring(revision.id);
    setError(null);
    try {
      const response = await apiPost<{ page?: AdminPageDetail; article?: AdminArticleDetail }>(
        `/admin/${basePath}/${resourceId}/revisions/${revision.id}/restore`,
      );
      const detail = resourceType === "page" ? response.page : response.article;
      if (detail) onRestored(resourceType, detail);
      notify("Version restaurée.", "success");
      setPreviewRevision(null);
      void queryClient.invalidateQueries({ queryKey: ["ide-revisions", resourceType, resourceId] });
      void queryClient.invalidateQueries({ queryKey: ["ide-tree"] });
    } catch (err) {
      setError(errorMessage(err));
      notify(errorMessage(err), "error");
    } finally {
      setRestoring(null);
    }
  };

  return (
    <div className="ide-history-panel">
      <div className="ide-history-header">
        <span className="small muted">Historique des versions (50 dernières)</span>
        <button
          type="button"
          className="ide-icon-button"
          title="Rafraîchir l'historique"
          aria-label="Rafraîchir l'historique"
          onClick={() => void query.refetch()}
        >
          <RefreshIcon width={13} height={13} />
        </button>
      </div>
      {query.isLoading && <p className="ide-explorer-message">Chargement de l'historique…</p>}
      {query.isError && (
        <div className="ide-explorer-message">
          <p className="form-error">{errorMessage(query.error)}</p>
          <button type="button" className="button button-sm" onClick={() => void query.refetch()}>
            Réessayer
          </button>
        </div>
      )}
      {error && <p className="form-error">{error}</p>}
      {query.data && query.data.revisions.length === 0 && (
        <p className="ide-explorer-message muted">Aucune version enregistrée pour le moment.</p>
      )}
      {query.data && query.data.revisions.length > 0 && (
        <ul className="ide-history-list">
          {query.data.revisions.map((revision, index) => (
            <li key={revision.id} className="ide-history-item">
              <div className="ide-history-item-main">
                <p className="ide-history-item-title">
                  <strong>{revision.title}</strong>
                  {index === 0 && <span className="badge badge-success">Dernière</span>}
                  <span className="badge badge-muted">
                    {revision.status === "published" ? "Publié" : "Brouillon"}
                  </span>
                </p>
                <p className="small muted">
                  {formatDateTime(revision.createdAt)}
                  {revision.authorName ? ` · @${revision.authorName}` : ""} ·{" "}
                  {revision.contentMd.length} caractères
                </p>
              </div>
              <div className="ide-history-item-actions">
                <button
                  type="button"
                  className="button button-ghost button-sm"
                  onClick={() => setPreviewRevision(revision)}
                >
                  Aperçu
                </button>
                <button
                  type="button"
                  className="button button-sm"
                  disabled={restoring !== null}
                  onClick={() => void restore(revision)}
                >
                  {restoring === revision.id ? "Restauration…" : "Restaurer"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {previewRevision && (
        <IdeRevisionPreview
          revision={previewRevision}
          onClose={() => setPreviewRevision(null)}
          onRestore={() => void restore(previewRevision)}
          restoring={restoring === previewRevision.id}
        />
      )}
    </div>
  );
}

function IdeRevisionPreview({
  revision,
  onClose,
  onRestore,
  restoring,
}: {
  revision: ContentRevision;
  onClose: () => void;
  onRestore: () => void;
  restoring: boolean;
}) {
  const preview = useQuery({
    queryKey: ["ide-revision-preview", revision.id],
    queryFn: () =>
      apiPost<{ html: string; toc: Array<{ id: string; text: string; level: number }> }>(
        "/admin/markdown/preview",
        { markdown: revision.contentMd },
      ),
  });
  return (
    <Modal
      open
      title={`Version du ${formatDateTime(revision.createdAt)}`}
      onClose={onClose}
      wide
    >
      <div className="ide-revision-preview">
        <p className="small muted">
          Titre : <strong>{revision.title}</strong> · slug : <code>{revision.slug}</code> ·{" "}
          {revision.status === "published" ? "publié" : "brouillon"}
          {revision.authorName ? ` · @${revision.authorName}` : ""}
        </p>
        <div className="ide-revision-source">
          <p className="eyebrow">Source Markdown</p>
          <pre>{revision.contentMd}</pre>
        </div>
        <div className="ide-revision-rendered">
          <p className="eyebrow">Rendu</p>
          {preview.isLoading && <p>Rendu…</p>}
          {preview.isError && <p className="form-error">{errorMessage(preview.error)}</p>}
          {preview.data && (
            <div className="markdown" dangerouslySetInnerHTML={{ __html: preview.data.html }} />
          )}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>
            Fermer
          </button>
          <button type="button" className="button button-primary" disabled={restoring} onClick={onRestore}>
            {restoring ? "Restauration…" : "Restaurer cette version"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
