import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PREMIUM_LABELS, type PremiumDuration } from "@shared/constants";
import type { PremiumCodeItem } from "@shared/types";
import { apiGet, apiPost, errorMessage } from "../lib/api";
import { formatDate, formatDateTime } from "../lib/format";
import { useToast } from "../lib/toast";
import { EmptyState, ErrorBox, Loading, SectionCard, StatusBadge } from "../components/ui";

interface GeneratedCode {
  id: string;
  code: string;
  durationDays: number;
  activationDeadline: string | null;
}

export function AdminPremium() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [duration, setDuration] = useState<PremiumDuration>(60);
  const [count, setCount] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [generated, setGenerated] = useState<GeneratedCode[]>([]);
  const [status, setStatus] = useState("");
  const [revokeReason, setRevokeReason] = useState<Record<string, string>>({});
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const codesQuery = useQuery({
    queryKey: ["admin-premium-codes", status],
    queryFn: () => apiGet<{ codes: PremiumCodeItem[] }>("/admin/premium-codes", { status }),
  });
  const grantsQuery = useQuery({
    queryKey: ["admin-premium-grants"],
    queryFn: () => apiGet<{ grants: Array<{ id: string; username: string; days: number; startsAt: string | null; endsAt: string | null; createdAt: string | null; codeHint: string | null }> }>("/admin/premium-grants"),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin-premium-codes"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-premium-grants"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-stats"] }),
    ]);
  };

  const generate = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await apiPost<{ codes: GeneratedCode[] }>("/admin/premium-codes", { durationDays: duration, count });
      setGenerated(response.codes);
      await refresh();
      notify(`${response.codes.length} code(s) généré(s). Copiez-les maintenant : ils ne seront plus affichés.`, "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const revoke = async (id: string) => {
    if (!window.confirm("Révoquer ce code ? Il ne pourra plus être activé.")) return;
    setRevokingId(id);
    try {
      await apiPost(`/admin/premium-codes/${id}/revoke`, { reason: revokeReason[id]?.trim() || null });
      await refresh();
      notify("Code révoqué.", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setRevokingId(null);
    }
  };

  const copyGenerated = async () => {
    const text = generated.map((item) => `${item.code} (${item.durationDays === 365 ? PREMIUM_LABELS.vip : PREMIUM_LABELS.premium})`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      notify("Codes copiés dans le presse-papiers.", "success");
    } catch {
      window.prompt("Copiez les codes :", text);
    }
  };

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Codes Premium</h1>
        <p className="lead">
          Générez des codes à usage unique, révocables uniquement avant activation. Les codes sont
          stockés hachés (HMAC) : seul le dernier groupe de 4 caractères est conservé en clair pour
          l'identification.
        </p>
      </header>

      <SectionCard title="Générer des codes" id="generate-title">
        <form className="form" onSubmit={generate}>
          <div className="form-grid">
            <label className="field">
              <span>Durée</span>
              <select value={duration} onChange={(event) => setDuration(Number(event.target.value) as PremiumDuration)}>
                <option value={60}>{PREMIUM_LABELS.premium} — 60 jours</option>
                <option value={365}>{PREMIUM_LABELS.vip} — 365 jours</option>
              </select>
            </label>
            <label className="field">
              <span>Nombre (1 à 100)</span>
              <input type="number" min={1} max={100} value={count} onChange={(event) => setCount(Math.min(100, Math.max(1, Number(event.target.value) || 1)))} />
            </label>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={pending}>
              {pending ? "Génération en cours…" : "Générer"}
            </button>
          </div>
        </form>

        {generated.length > 0 && (
          <div className="generated-codes">
            <div className="generated-header">
              <h3>Codes générés — affichés une seule fois</h3>
              <div className="button-row">
                <button type="button" className="button button-sm" onClick={() => void copyGenerated()}>Tout copier</button>
                <button type="button" className="button button-ghost button-sm" onClick={() => setGenerated([])}>Masquer</button>
              </div>
            </div>
            <ul className="generated-list">
              {generated.map((item) => (
                <li key={item.id}>
                  <code>{item.code}</code>
                  <span className="muted small">
                    {item.durationDays === 365 ? PREMIUM_LABELS.vip : PREMIUM_LABELS.premium} · valable jusqu'au {formatDate(item.activationDeadline)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </SectionCard>

      <SectionCard title="Liste des codes" id="codes-title">
        <div className="toolbar">
          <label className="inline-field">
            <span>Statut</span>
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">Tous</option>
              <option value="unused">Non utilisés</option>
              <option value="redeemed">Utilisés</option>
              <option value="revoked">Révoqués</option>
              <option value="expired">Expirés</option>
            </select>
          </label>
        </div>
        {codesQuery.isLoading && <Loading />}
        {codesQuery.isError && <ErrorBox error={codesQuery.error} onRetry={() => void codesQuery.refetch()} />}
        {codesQuery.data && codesQuery.data.codes.length === 0 && <EmptyState title="Aucun code." />}
        {codesQuery.data && codesQuery.data.codes.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Indice</th>
                  <th>Durée</th>
                  <th>Statut</th>
                  <th>Créé le</th>
                  <th>Limite d'activation</th>
                  <th>Activé par</th>
                  <th>Fin d'abonnement</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {codesQuery.data.codes.map((code) => (
                  <tr key={code.id}>
                    <td><code>…{code.hint}</code></td>
                    <td>{code.durationDays === 365 ? PREMIUM_LABELS.vip : PREMIUM_LABELS.premium}</td>
                    <td><StatusBadge status={code.status} /></td>
                    <td className="small">{formatDate(code.createdAt)}</td>
                    <td className="small">{formatDate(code.activationDeadline)}</td>
                    <td>{code.activatedByUsername ? `@${code.activatedByUsername}` : "—"}</td>
                    <td className="small">{code.subscriptionEndAt ? formatDate(code.subscriptionEndAt) : "—"}</td>
                    <td>
                      {code.status === "unused" ? (
                        <div className="inline-edit">
                          <input
                            type="text"
                            value={revokeReason[code.id] ?? ""}
                            onChange={(event) => setRevokeReason((prev) => ({ ...prev, [code.id]: event.target.value }))}
                            placeholder="Motif (facultatif)"
                            aria-label="Motif de révocation"
                            maxLength={300}
                          />
                          <button
                            type="button"
                            className="button button-danger button-sm"
                            disabled={revokingId !== null}
                            onClick={() => void revoke(code.id)}
                          >
                            {revokingId === code.id ? "Révocation…" : "Révoquer"}
                          </button>
                        </div>
                      ) : code.revokeReason ? (
                        <span className="small muted">{code.revokeReason}</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SectionCard title="Historique des activations" id="grants-title">
        {grantsQuery.isLoading && <Loading />}
        {grantsQuery.isError && <ErrorBox error={grantsQuery.error} />}
        {grantsQuery.data && grantsQuery.data.grants.length === 0 && <EmptyState title="Aucune activation." />}
        {grantsQuery.data && grantsQuery.data.grants.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Utilisateur</th><th>Code</th><th>Jours</th><th>Début</th><th>Fin</th><th>Activé le</th></tr>
              </thead>
              <tbody>
                {grantsQuery.data.grants.map((grant) => (
                  <tr key={grant.id}>
                    <td>@{grant.username}</td>
                    <td><code>…{grant.codeHint}</code></td>
                    <td>{grant.days} j</td>
                    <td className="small">{formatDate(grant.startsAt)}</td>
                    <td className="small">{formatDate(grant.endsAt)}</td>
                    <td className="small">{formatDateTime(grant.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </>
  );
}
