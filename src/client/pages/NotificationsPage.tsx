import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationItem, NotificationsPayload } from "@shared/types";
import { useAuth } from "../auth";
import { apiDelete, apiGet, apiPost, errorMessage } from "../lib/api";
import { formatDateTime, formatRelative } from "../lib/format";
import { useToast } from "../lib/toast";
import { EmptyState, ErrorBox, Loading } from "../components/ui";

const NOTIFICATION_ICONS: Record<NotificationItem["type"], string> = {
  comment_reply: "💬",
  comment_reaction: "♥",
  admin_reply: "🛡",
  content_published: "✦",
  content_updated: "↻",
};

function invalidateNotifications(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ["me", "notifications"] });
  void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
}

export function NotificationsPage() {
  const { user, loading } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ["me", "notifications", "list", page, unreadOnly],
    queryFn: () =>
      apiGet<NotificationsPayload>("/me/notifications", {
        page,
        pageSize: 20,
        unread: unreadOnly ? "1" : undefined,
      }),
    enabled: Boolean(user),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => apiPost(`/me/notifications/${id}/read`),
    onSuccess: () => invalidateNotifications(queryClient),
    onError: (error) => notify(errorMessage(error), "error"),
  });

  const markAllRead = useMutation({
    mutationFn: () => apiPost("/me/notifications/read-all"),
    onSuccess: () => {
      notify("Toutes les notifications sont marquées comme lues.", "success");
      invalidateNotifications(queryClient);
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  const removeNotification = useMutation({
    mutationFn: (id: string) => apiDelete(`/me/notifications/${id}`),
    onSuccess: () => {
      notify("Notification supprimée.", "success");
      invalidateNotifications(queryClient);
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  const clearNotifications = useMutation({
    mutationFn: () => apiDelete<{ ok: boolean; cleared: number }>("/me/notifications"),
    onSuccess: (result) => {
      setPage(1);
      notify(
        result.cleared > 0
          ? "Toutes les notifications ont été supprimées."
          : "Aucune notification à supprimer.",
        result.cleared > 0 ? "success" : "info",
      );
      invalidateNotifications(queryClient);
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  if (loading) return <Loading />;
  if (!user) return <Navigate to="/connexion" state={{ from: "/notifications" }} replace />;

  const data = query.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const openNotification = (item: NotificationItem) => {
    if (!item.readAt) markRead.mutate(item.id);
    navigate(item.url);
  };

  return (
    <div className="page personal-page">
      <header className="page-header">
        <p className="eyebrow">Mon espace</p>
        <h1>Notifications</h1>
        <p className="lead">
          Réponses à vos commentaires, réactions, publications et mises à jour des contenus que vous
          suivez.
        </p>
      </header>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Filtre des notifications">
          <button
            type="button"
            role="tab"
            aria-selected={!unreadOnly}
            className={`tab${!unreadOnly ? " active" : ""}`}
            onClick={() => {
              setUnreadOnly(false);
              setPage(1);
            }}
          >
            Toutes
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={unreadOnly}
            className={`tab${unreadOnly ? " active" : ""}`}
            onClick={() => {
              setUnreadOnly(true);
              setPage(1);
            }}
          >
            Non lues{data ? ` (${data.unreadCount})` : ""}
          </button>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button button-sm"
            disabled={markAllRead.isPending || !data || data.unreadCount === 0}
            onClick={() => markAllRead.mutate()}
          >
            Tout marquer comme lu
          </button>
          <button
            type="button"
            className="button button-danger button-sm"
            disabled={clearNotifications.isPending || !data || (data.total === 0 && data.unreadCount === 0)}
            onClick={() => {
              if (window.confirm("Supprimer toutes vos notifications ? Cette action est irréversible.")) {
                clearNotifications.mutate();
              }
            }}
          >
            Tout supprimer
          </button>
        </div>
      </div>

      {query.isLoading && <Loading label="Chargement des notifications…" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {data && data.notifications.length === 0 && (
        <EmptyState title={unreadOnly ? "Aucune notification non lue" : "Aucune notification"}>
          Vous serez prévenu ici lorsqu'un contenu que vous suivez est publié ou mis à jour, ou
          lorsqu'un membre interagit avec vos commentaires.
        </EmptyState>
      )}
      {data && data.notifications.length > 0 && (
        <>
          <ul className="notification-list">
            {data.notifications.map((item) => (
              <li
                key={item.id}
                className={`card notification-card${item.readAt ? "" : " unread"}`}
              >
                <div className="notification-main">
                  <span className="notification-icon" aria-hidden="true">
                    {NOTIFICATION_ICONS[item.type]}
                  </span>
                  <div className="notification-content">
                    <button
                      type="button"
                      className="notification-title"
                      onClick={() => openNotification(item)}
                    >
                      {item.title}
                    </button>
                    {item.body && <p className="small notification-body">{item.body}</p>}
                    <p className="small muted">
                      {item.actorDisplayName ? `${item.actorDisplayName} · ` : ""}
                      <time
                        dateTime={item.createdAt}
                        title={formatDateTime(item.createdAt)}
                      >
                        {formatRelative(item.createdAt)}
                      </time>
                      {!item.readAt && <span className="unread-dot"> · non lue</span>}
                    </p>
                  </div>
                </div>
                <div className="notification-actions">
                  <button
                    type="button"
                    className="button button-sm"
                    onClick={() => openNotification(item)}
                  >
                    Ouvrir
                  </button>
                  {!item.readAt && (
                    <button
                      type="button"
                      className="button button-ghost button-sm"
                      onClick={() => markRead.mutate(item.id)}
                      disabled={markRead.isPending}
                    >
                      Marquer lu
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-danger button-sm"
                    onClick={() => removeNotification.mutate(item.id)}
                    disabled={removeNotification.isPending}
                  >
                    Supprimer
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {totalPages > 1 && (
            <nav className="pagination" aria-label="Pagination des notifications">
              <button
                type="button"
                className="button button-sm"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                ← Précédent
              </button>
              <span className="small muted">
                Page {data.page} / {totalPages} · {data.total} notification(s)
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
          <p className="small muted">
            <Link to="/compte">Gérer mes préférences</Link>
          </p>
        </>
      )}
    </div>
  );
}
