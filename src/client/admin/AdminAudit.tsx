import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuditEntry } from "@shared/types";
import { apiGet } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { EmptyState, ErrorBox, Loading, SectionCard } from "../components/ui";

const CATEGORIES = ["", "auth", "security", "content", "premium", "moderation", "admin"] as const;

export function AdminAudit() {
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ["admin-audit", category, q, page],
    queryFn: () => apiGet<{ entries: AuditEntry[]; total: number; page: number; pageSize: number }>("/admin/audit", { category, q, page }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setQ(search.trim());
  };

  const totalPages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.pageSize)) : 1;

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Journal d'audit</h1>
        <p className="lead">
          Actions sensibles journalisées. Les entrées de plus de 180 jours sont automatiquement
          purgées (rétention {query.data ? query.data.pageSize : 50} entrées par page).
        </p>
      </header>

      <SectionCard title="Filtrer" id="audit-filter-title">
        <div className="toolbar">
          <form className="toolbar-search" role="search" onSubmit={submit}>
            <label htmlFor="audit-search" className="sr-only">Rechercher</label>
            <input id="audit-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Action, utilisateur, cible…" />
            <button type="submit" className="button">Rechercher</button>
          </form>
          <label className="inline-field">
            <span>Catégorie</span>
            <select value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }}>
              {CATEGORIES.map((value) => (
                <option key={value} value={value}>{value === "" ? "Toutes" : value}</option>
              ))}
            </select>
          </label>
        </div>
      </SectionCard>

      <SectionCard title="Entrées" id="audit-entries-title">
        {query.isLoading && <Loading />}
        {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
        {query.data && query.data.entries.length === 0 && <EmptyState title="Aucune entrée." />}
        {query.data && query.data.entries.length > 0 && (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Date</th><th>Catégorie</th><th>Action</th><th>Acteur</th><th>Cible</th><th>Détails</th></tr>
                </thead>
                <tbody>
                  {query.data.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="small nowrap">{formatDateTime(entry.createdAt)}</td>
                      <td><span className="badge badge-muted">{entry.category}</span></td>
                      <td><code className="small">{entry.action}</code></td>
                      <td>{entry.actorUsername ? `@${entry.actorUsername}` : "—"}</td>
                      <td className="small">{entry.targetType ? `${entry.targetType}${entry.targetId ? `:${entry.targetId.slice(0, 8)}…` : ""}` : "—"}</td>
                      <td className="small">
                        {Object.keys(entry.metadata ?? {}).length > 0 ? (
                          <code className="metadata">{JSON.stringify(entry.metadata)}</code>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <button type="button" className="button button-sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>← Précédent</button>
              <span className="muted small">Page {page} / {totalPages} · {query.data.total} entrée(s)</span>
              <button type="button" className="button button-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Suivant →</button>
            </div>
          </>
        )}
      </SectionCard>
    </>
  );
}
