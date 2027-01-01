import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@shared/constants";
import { apiPost, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";

export function RecoveryPage() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [identifier, setIdentifier] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (newPassword !== confirm) {
      setError("Les deux mots de passe ne correspondent pas.");
      return;
    }
    setPending(true);
    try {
      await apiPost("/auth/recovery/reset", {
        identifier: identifier.trim(),
        recoveryCode: recoveryCode.trim(),
        newPassword,
      });
      notify("Mot de passe réinitialisé. Vous pouvez vous connecter.", "success");
      navigate("/connexion", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card auth-card-wide card">
        <p className="eyebrow">Récupération</p>
        <h1>Réinitialiser mon mot de passe</h1>
        <p className="muted">
          Utilisez un code de récupération (usage unique) pour définir un nouveau mot de passe. Toutes
          les sessions actives seront fermées.
        </p>
        <form className="form" onSubmit={submit}>
          <label className="field">
            <span>Pseudonyme</span>
            <input
              type="text"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              autoComplete="username"
              required
            />
          </label>
          <label className="field">
            <span>Code de récupération</span>
            <input
              type="text"
              value={recoveryCode}
              onChange={(event) => setRecoveryCode(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              required
            />
          </label>
          <div className="form-grid">
            <label className="field">
              <span>Nouveau mot de passe</span>
              <input
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete="new-password"
                required
              />
            </label>
            <label className="field">
              <span>Confirmation</span>
              <input
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete="new-password"
                required
              />
            </label>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={pending}>
              {pending ? "Réinitialisation…" : "Réinitialiser le mot de passe"}
            </button>
          </div>
          <p className="small muted">
            <Link to="/connexion">Retour à la connexion</Link>
          </p>
        </form>
      </div>
    </div>
  );
}
