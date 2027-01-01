import { useState } from "react";
import { Link, Navigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCESS_LABELS, FAVORITE_TYPES, type FavoriteType } from "@shared/constants";
import type { HistoryPayload } from "@shared/types";
import { useAuth } from "../auth";
import { apiDelete, apiGet, errorMessage } from "../lib/api";
import { formatDateTime, formatRelative } from "../lib/format";
import { useToast } from "../lib/toast";
import { AccessBadge, EmptyState, ErrorBox, Loading } from "../components/ui";

const TYPE_LABELS: Record<FavoriteType, string> = {
  documentation: "Documentation",
  page: "Page",
  article: "Article",
};

export function HistoryPage() {
  const { user, loading } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [type, setType] = useState<FavoriteType | "">("");

  const query = useQuery({
    queryKey: ["history", "list", page, type],
    queryFn: () => apiGet<HistoryPayload>("/me/history", { page, pageSize: 30, type }),
    enabled: Boolean(user),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["history"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const removeEntry = useMutation({
    mutationFn: (id: string) => apiDelete(`/me/history/${id}`),
    onSuccess: () => {
      notify("Entrée retirée de l'historique.", "success");
      invalidate();
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  const clearAll = useMutation({
    mutationFn: () => apiDelete("/me/history"),
    onSuccess: () => {
      notify("Historique effacé.", "success");
      setPage(1);
      invalidate();
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  if (loading) return <Loading />;
  if (!user) return <Navigate to="/connexion" state={{ from: "/historique" }} replace />;

  const data = query.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="page personal-page">
      <header className="page-header">
        <p className="eyebrow">Mon espace</p>
        <h1>Historique de lecture</h1>
        <p className="lead">
          Les documentations, pages et articles que vous avez consultés, du plus récent au plus ancien.
        </p>
      </header>

      <div className="toolbar">
        <label className="inline-field">
          <span>Type</span>
          <select
            value={type}
            onChange={(event) => {
              setType(event.target.value as FavoriteType | "");
              setPage(1);
            }}
          >
            <option value="">Tous</option>
            {FAVORITE_TYPES.map((value) => (
              <option key={value} value={value}>
                {TYPE_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button button-danger button-sm"
          disabled={clearAll.isPending || !data || data.total === 0}
          onClick={() => {
            if (window.confirm("Effacer tout votre historique de lecture ? Cette action est irréversible.")) {
              clearAll.mutate();
            }
          }}
        >
          Effacer tout l'historique
        </button>
      </div>

      {query.isLoading && <Loading label="Chargement de l'historique…" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {data && data.items.length === 0 && (
        <EmptyState title="Aucune consultation enregistrée">
          Les contenus que vous ouvrez apparaissent automatiquement ici.
        </EmptyState>
      )}
      {data && data.items.length > 0 && (
        <>
          <ul className="history-list">
            {data.items.map((item) => (
              <li key={item.id} className="card history-card">
                <div className="history-card-main">
                  <div>
                    {item.accessible ? (
                      <Link to={item.url} className="history-title">
                        {item.title}
                      </Link>
                    ) : (
                      <span className="history-title">{item.title}</span>
                    )}
                    <p className="small muted">
                      {TYPE_LABELS[item.resourceType]} · {item.context} · consulté{" "}
                      <time dateTime={item.lastViewedAt} title={formatDateTime(item.lastViewedAt)}>
                        {formatRelative(item.lastViewedAt)}
                      </time>
                    </p>
                    <p className="small muted">
                      {item.accessible
                        ? "Accessible avec votre compte actuel"
                        : `Accès restreint (${ACCESS_LABELS[item.accessLevel]})`}
                      {item.completed ? " · Terminé" : ""}
                    </p>
                  </div>
                  <AccessBadge level={item.accessLevel} />
                </div>
                <div className="history-card-actions">
                  {item.accessible && (
                    <Link to={item.url} className="button button-sm">
                      Ouvrir
                    </Link>
                  )}
                  <button
                    type="button"
                    className="button button-ghost button-sm"
                    onClick={() => removeEntry.mutate(item.id)}
                    disabled={removeEntry.isPending}
                  >
                    Retirer
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {totalPages > 1 && (
            <nav className="pagination" aria-label="Pagination de l'historique">
              <button
                type="button"
                className="button button-sm"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                ← Précédent
              </button>
              <span className="small muted">
                Page {data.page} / {totalPages} · {data.total} entrée(s)
              </span>
              <button
                type="button"
                className="button button-sm"
                disabled={page >= totalPages}
                onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
              >
                Suivant →
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
