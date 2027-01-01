import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { useAuth } from "../auth";
import { apiPost, errorMessage } from "../lib/api";
import { formatDate } from "../lib/format";
import { useToast } from "../lib/toast";
import { SectionCard } from "../components/ui";

interface RedeemResponse {
  ok: boolean;
  days: number;
  premiumUntil: string | null;
  premiumLabel: string;
}

export function PremiumPage() {
  const { user, refresh } = useAuth();
  const { notify } = useToast();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const redeem = useMutation({
    mutationFn: () => apiPost<RedeemResponse>("/premium/redeem", { code: code.trim() }),
    onSuccess: async (data) => {
      setCode("");
      setError(null);
      notify(`Code activé : ${data.premiumLabel}. Profitez-en !`, "success");
      await refresh();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!code.trim()) {
      setError("Saisissez un code Premium.");
      return;
    }
    redeem.mutate();
  };

  const premiumActive = Boolean(user?.premiumUntil && new Date(user.premiumUntil).getTime() > Date.now());

  return (
    <div className="page">
      <header className="page-header">
        <p className="eyebrow">Abonnement</p>
        <h1>Premium</h1>
        <p className="lead">
          Les contenus Premium (documentations et articles) sont réservés aux membres disposant d'un
          abonnement actif. L'accès s'active avec un code Premium à usage unique.
        </p>
      </header>

      {user && (
        <SectionCard title="Votre statut" id="premium-status">
          {premiumActive ? (
            <p>
              <span className="badge badge-premium">{user.premiumLabel ?? "Premium"}</span> Actif
              jusqu'au <strong>{formatDate(user.premiumUntil)}</strong>.
            </p>
          ) : (
            <p className="muted">
              Votre compte est un compte Membre. Activez un code Premium pour débloquer les contenus
              Premium.
            </p>
          )}
          <p className="small muted">
            Les durées des codes activés se cumulent : activer un nouveau code prolonge votre accès à
            partir de la date de fin actuelle.
          </p>
        </SectionCard>
      )}

      <div className="plans-grid">
        <div className="card plan-card">
          <h2>Premium (60J)</h2>
          <p className="plan-duration">60 jours d'accès</p>
          <ul className="plan-list">
            <li>Accès à tous les contenus Premium</li>
            <li>Documentations et articles réservés</li>
            <li>Code valable 90 jours après sa création</li>
          </ul>
        </div>
        <div className="card plan-card">
          <h2>VIP (1 an)</h2>
          <p className="plan-duration">365 jours d'accès</p>
          <ul className="plan-list">
            <li>Tout le contenu Premium pendant un an</li>
            <li>Durée cumulable avec un abonnement en cours</li>
            <li>Code valable 90 jours après sa création</li>
          </ul>
        </div>
      </div>

      <SectionCard title="Activer un code Premium" id="redeem">
        {user ? (
          <form className="form" onSubmit={submit}>
            <label className="field">
              <span>Code Premium</span>
              <input
                type="text"
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                autoComplete="off"
                spellCheck={false}
                className="code-input"
                maxLength={24}
              />
              <span className="hint">
                16 caractères (lettres A–Z et chiffres 2–7), les tirets sont facultatifs.
              </span>
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" className="button button-primary" disabled={redeem.isPending}>
                {redeem.isPending ? "Activation…" : "Activer le code"}
              </button>
            </div>
          </form>
        ) : (
          <p className="muted">
            <Link to="/connexion">Connectez-vous</Link> ou <Link to="/inscription">créez un compte</Link>{" "}
            pour activer un code Premium.
          </p>
        )}
        <p className="small muted">
          Chaque code ne peut être utilisé qu'une seule fois et ne peut pas être révoqué après
          activation. Conservez votre code jusqu'à son activation.
        </p>
      </SectionCard>
    </div>
  );
}
