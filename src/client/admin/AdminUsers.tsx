import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { AdminUserItem } from "@shared/types";
import { apiGet } from "../lib/api";
import { formatDate, formatDateTime } from "../lib/format";
import { EmptyState, ErrorBox, Loading, StatusBadge } from "../components/ui";

export function AdminUsers() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const q = searchParams.get("q") ?? "";
  const role = searchParams.get("role") ?? "";
  const status = searchParams.get("status") ?? "";
  const [search, setSearch] = useState(q);

  const query = useQuery({
    queryKey: ["admin-users", q, role, status],
    queryFn: () => apiGet<{ users: AdminUserItem[] }>("/admin/users", { q, role, status }),
  });

  const apply = (next: Record<string, string>) => {
    const params = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    setSearchParams(params);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    apply({ q: search.trim() });
  };

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Utilisateurs</h1>
      </header>

      <div className="toolbar">
        <form className="toolbar-search" role="search" onSubmit={submit}>
          <label htmlFor="user-search" className="sr-only">Rechercher un utilisateur</label>
          <input
            id="user-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Pseudonyme ou nom affiché…"
          />
          <button type="submit" className="button">Rechercher</button>
        </form>
        <label className="inline-field">
          <span>Rôle</span>
          <select value={role} onChange={(event) => apply({ role: event.target.value })}>
            <option value="">Tous</option>
            <option value="member">Membre</option>
            <option value="admin">Administrateur</option>
          </select>
        </label>
        <label className="inline-field">
          <span>Statut</span>
          <select value={status} onChange={(event) => apply({ status: event.target.value })}>
            <option value="">Tous</option>
            <option value="active">Actif</option>
            <option value="suspended">Suspendu</option>
          </select>
        </label>
      </div>

      {query.isLoading && <Loading />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data &&
        (query.data.users.length === 0 ? (
          <EmptyState title="Aucun utilisateur ne correspond à ces critères." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Utilisateur</th>
                  <th scope="col">Rôle</th>
                  <th scope="col">Statut</th>
                  <th scope="col">Premium</th>
                  <th scope="col">2FA</th>
                  <th scope="col">Session active</th>
                  <th scope="col">Inscription</th>
                </tr>
              </thead>
              <tbody>
                {query.data.users.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <button type="button" className="link-button" onClick={() => navigate(`/admin/utilisateurs/${item.id}`)}>
                        {item.displayName}
                      </button>
                      <span className="muted small"> @{item.username}</span>
                    </td>
                    <td>{item.role === "admin" ? "Administrateur" : "Membre"}</td>
                    <td><StatusBadge status={item.accountStatus} /></td>
                    <td>
                      {item.premiumUntil && new Date(item.premiumUntil).getTime() > Date.now()
                        ? `jusqu'au ${formatDate(item.premiumUntil)}`
                        : "—"}
                    </td>
                    <td>{item.totpEnabled ? "Activée" : "Non"}</td>
                    <td>
                      {item.activeSessionId ? (
                        <span className="small">vu {formatDateTime(item.sessionLastSeenAt)}</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="small">{formatDate(item.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      <p className="small muted">
        <Link to="/admin">← Retour au tableau de bord</Link>
      </p>
    </>
  );
}
