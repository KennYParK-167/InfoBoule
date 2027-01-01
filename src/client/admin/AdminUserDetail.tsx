import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPatch, apiPost, errorMessage } from "../lib/api";
import { formatDate, formatDateTime } from "../lib/format";
import { useToast } from "../lib/toast";
import { Avatar, ErrorBox, Loading, SectionCard, StatusBadge } from "../components/ui";

interface AdminUserDetailResponse {
  user: {
    id: string;
    username: string;
    displayName: string;
    birthDate: string;
    sex: string;
    role: "member" | "admin";
    accountStatus: "active" | "suspended";
    premiumUntil: string | null;
    profileVisibility: "public" | "private";
    bio: string | null;
    statusText: string | null;
    avatarUrl: string | null;
    totpEnabled: boolean;
    createdAt: string;
    recoveryCodesRemaining: number;
    commentsCount: number;
  };
  activeSession: {
    id: string;
    createdAt: string | null;
    lastSeenAt: string | null;
    expiresAt: string | null;
    absoluteExpiresAt: string | null;
    userAgent: string | null;
  } | null;
  grants: Array<{ id: string; days: number; startsAt: string | null; endsAt: string | null; createdAt: string | null; codeHint: string | null }>;
  activatedCodes: Array<{ id: string; hint: string; durationDays: number; status: string; activatedAt: string | null; subscriptionEndAt: string | null }>;
}

export function AdminUserDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const query = useQuery({
    queryKey: ["admin-user", id],
    queryFn: () => apiGet<AdminUserDetailResponse>(`/admin/users/${id}`),
  });

  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [id]);

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data!;
  const user = data.user;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-user", id] });
  const onDone = (message: string) => {
    notify(message, "success");
    void refresh();
  };
  const onError = (err: unknown) => setError(errorMessage(err));

  const patchUser = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiPatch(`/admin/users/${id}`, body),
    onSuccess: () => onDone("Utilisateur mis à jour."),
    onError,
  });

  const revokeSession = useMutation({
    mutationFn: () => apiPost(`/admin/users/${id}/revoke-session`),
    onSuccess: () => onDone("Session révoquée."),
    onError,
  });

  const reset2fa = useMutation({
    mutationFn: () => apiPost(`/admin/users/${id}/revoke-2fa`),
    onSuccess: () => onDone("Double authentification réinitialisée."),
    onError,
  });

  return (
    <>
      <nav className="breadcrumb" aria-label="Fil d'Ariane">
        <Link to="/admin/utilisateurs">Utilisateurs</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">@{user.username}</span>
      </nav>
      <header className="page-header">
        <Avatar url={user.avatarUrl} name={user.displayName} size={56} />
        <h1>{user.displayName}</h1>
        <p className="muted">
          @{user.username} · inscrit le {formatDate(user.createdAt)} · {user.commentsCount} commentaire(s)
        </p>
      </header>

      {error && <p className="form-error" role="alert">{error}</p>}

      <div className="admin-grid">
        <SectionCard title="Informations" id="user-info-title">
          <dl className="meta-list">
            <div><dt>Rôle</dt><dd>{user.role === "admin" ? "Administrateur" : "Membre"}</dd></div>
            <div><dt>Statut du compte</dt><dd><StatusBadge status={user.accountStatus} /></dd></div>
            <div><dt>Premium</dt><dd>{user.premiumUntil && new Date(user.premiumUntil).getTime() > Date.now() ? `Actif jusqu'au ${formatDateTime(user.premiumUntil)}` : "Non actif"}</dd></div>
            <div><dt>Profil</dt><dd>{user.profileVisibility === "public" ? "Public" : "Privé"}</dd></div>
            <div><dt>Date de naissance</dt><dd>{user.birthDate}</dd></div>
            <div><dt>2FA</dt><dd>{user.totpEnabled ? `Activée · ${user.recoveryCodesRemaining} code(s) restant(s)` : "Non activée"}</dd></div>
            <div><dt>Bio</dt><dd>{user.bio ?? "—"}</dd></div>
            <div><dt>Statut affiché</dt><dd>{user.statusText ?? "—"}</dd></div>
          </dl>
          <p className="small muted">
            Profil public : <Link to={`/@${encodeURIComponent(user.username)}`}>/@{user.username}</Link>
          </p>
        </SectionCard>

        <SectionCard title="Actions" id="user-actions-title">
          <div className="form">
            <label className="field">
              <span>Motif (journalisé dans l'audit)</span>
              <input type="text" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} placeholder="Ex. : demande de l'utilisateur" />
            </label>
            <div className="button-row">
              {user.role === "member" ? (
                <button type="button" className="button button-sm" disabled={patchUser.isPending} onClick={() => patchUser.mutate({ role: "admin", reason: reason || null })}>
                  Promouvoir administrateur
                </button>
              ) : (
                <button type="button" className="button button-sm" disabled={patchUser.isPending} onClick={() => patchUser.mutate({ role: "member", reason: reason || null })}>
                  Rétrograder en membre
                </button>
              )}
              {user.accountStatus === "active" ? (
                <button type="button" className="button button-danger button-sm" disabled={patchUser.isPending} onClick={() => { if (window.confirm("Suspendre ce compte ? Sa session active sera fermée.")) patchUser.mutate({ accountStatus: "suspended", reason: reason || null }); }}>
                  Suspendre le compte
                </button>
              ) : (
                <button type="button" className="button button-primary button-sm" disabled={patchUser.isPending} onClick={() => patchUser.mutate({ accountStatus: "active", reason: reason || null })}>
                  Réactiver le compte
                </button>
              )}
              <button type="button" className="button button-sm" disabled={!data.activeSession || revokeSession.isPending} onClick={() => { if (window.confirm("Révoquer la session active de cet utilisateur ?")) revokeSession.mutate(); }}>
                Révoquer la session active
              </button>
              <button type="button" className="button button-danger button-sm" disabled={!user.totpEnabled || reset2fa.isPending} onClick={() => { if (window.confirm("Réinitialiser la 2FA de cet utilisateur ? Toutes ses sessions seront fermées.")) reset2fa.mutate(); }}>
                Réinitialiser la 2FA
              </button>
            </div>
            <p className="small muted">
              Vous ne pouvez pas modifier votre propre rôle, statut ou 2FA depuis l'administration.
            </p>
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Session active" id="session-title">
        {data.activeSession ? (
          <dl className="meta-list">
            <div><dt>Créée le</dt><dd>{formatDateTime(data.activeSession.createdAt)}</dd></div>
            <div><dt>Dernière activité</dt><dd>{formatDateTime(data.activeSession.lastSeenAt)}</dd></div>
            <div><dt>Expire le</dt><dd>{formatDateTime(data.activeSession.expiresAt)}</dd></div>
            <div><dt>Limite absolue</dt><dd>{formatDateTime(data.activeSession.absoluteExpiresAt)}</dd></div>
            <div><dt>Client</dt><dd className="small break-all">{data.activeSession.userAgent ?? "—"}</dd></div>
          </dl>
        ) : (
          <p className="muted">Aucune session active.</p>
        )}
      </SectionCard>

      <SectionCard title="Historique Premium" id="grants-title">
        {data.grants.length === 0 ? (
          <p className="muted">Aucun abonnement Premium activé.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Jours</th><th>Début</th><th>Fin</th><th>Code</th><th>Activé le</th></tr>
              </thead>
              <tbody>
                {data.grants.map((grant) => (
                  <tr key={grant.id}>
                    <td>{grant.days} j</td>
                    <td>{formatDate(grant.startsAt)}</td>
                    <td>{formatDate(grant.endsAt)}</td>
                    <td><code>…{grant.codeHint}</code></td>
                    <td>{formatDateTime(grant.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.activatedCodes.length > 0 && (
          <p className="small muted">
            Codes activés par ce compte : {data.activatedCodes.map((code) => `…${code.hint} (${code.durationDays} j, ${code.status})`).join(", ")}
          </p>
        )}
      </SectionCard>

      <p className="small muted">
        <button type="button" className="button button-ghost button-sm" onClick={() => navigate("/admin/utilisateurs")}>
          ← Retour à la liste
        </button>{" "}
        <Link to={`/admin/commentaires?q=${encodeURIComponent(user.username)}`}>Voir ses commentaires</Link>
      </p>
    </>
  );
}
