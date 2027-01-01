import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { AdminStats, AuditEntry } from "@shared/types";
import { apiGet } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { ErrorBox, Loading, SectionCard } from "../components/ui";

export function AdminDashboard() {
  const statsQuery = useQuery({
    queryKey: ["admin-stats"],
    queryFn: () => apiGet<{ stats: AdminStats }>("/admin/stats"),
  });
  const auditQuery = useQuery({
    queryKey: ["admin-audit", "recent"],
    queryFn: () => apiGet<{ entries: AuditEntry[]; total: number }>("/admin/audit", { page: 1 }),
  });

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Tableau de bord</h1>
        <p className="lead">Vue d'ensemble de la plateforme et accès rapides.</p>
      </header>

      {statsQuery.isLoading && <Loading />}
      {statsQuery.isError && <ErrorBox error={statsQuery.error} onRetry={() => void statsQuery.refetch()} />}
      {statsQuery.data && (
        <div className="stat-grid stat-grid-admin">
          {[
            { label: "Utilisateurs", value: statsQuery.data.stats.usersTotal, to: "/admin/utilisateurs" },
            { label: "Administrateurs", value: statsQuery.data.stats.admins, to: "/admin/utilisateurs?role=admin" },
            { label: "Premium actifs", value: statsQuery.data.stats.premiumActive, to: "/admin/utilisateurs" },
            { label: "Comptes suspendus", value: statsQuery.data.stats.suspended, to: "/admin/utilisateurs?status=suspended" },
            { label: "Pages publiées", value: statsQuery.data.stats.pagesPublished, to: "/admin/technologies" },
            { label: "Articles publiés", value: statsQuery.data.stats.articlesPublished, to: "/admin/articles" },
            { label: "Commentaires visibles", value: statsQuery.data.stats.commentsVisible, to: "/admin/commentaires" },
            { label: "Signalements ouverts", value: statsQuery.data.stats.reportsOpen, to: "/admin/commentaires" },
            { label: "Codes Premium disponibles", value: statsQuery.data.stats.codesUnused, to: "/admin/premium" },
          ].map((item) => (
            <Link key={item.label} to={item.to} className="stat-card stat-card-link">
              <span className="stat-value">{item.value}</span>
              <span className="stat-label">{item.label}</span>
            </Link>
          ))}
        </div>
      )}

      <div className="two-columns">
        <SectionCard title="Accès rapides" id="quick-title">
          <ul className="quick-links">
            <li><Link to="/admin/technologies">Gérer les technologies et documentations</Link></li>
            <li><Link to="/admin/articles">Rédiger ou modifier un article</Link></li>
            <li><Link to="/admin/medias">Téléverser un média</Link></li>
            <li><Link to="/admin/commentaires">Modérer les commentaires et signalements</Link></li>
            <li><Link to="/admin/premium">Générer des codes Premium</Link></li>
            <li><Link to="/admin/parametres">Réglages du site</Link></li>
          </ul>
        </SectionCard>

        <SectionCard title="Activité récente" id="recent-audit-title" actions={<Link to="/admin/audit" className="text-link">Tout le journal</Link>}>
          {auditQuery.isLoading && <Loading />}
          {auditQuery.isError && <ErrorBox error={auditQuery.error} />}
          {auditQuery.data && (
            <ul className="audit-mini-list">
              {auditQuery.data.entries.slice(0, 8).map((entry) => (
                <li key={entry.id}>
                  <code className="audit-action">{entry.action}</code>
                  <span className="muted small">
                    {entry.actorUsername ? `@${entry.actorUsername} · ` : ""}
                    {formatDateTime(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}
