import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  DISPLAY_NAME_PATTERN,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SEX_LABELS,
  SEX_VALUES,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  USERNAME_PATTERN,
  type SexValue,
} from "@shared/constants";
import type { RegisterResponse } from "@shared/types";
import { useAuth } from "../auth";
import { apiPost, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";
import { RecoveryCodesBox } from "../components/ui";

export function RegisterPage() {
  const { user, setUser } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [sex, setSex] = useState<SexValue>("unspecified");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<RegisterResponse | null>(null);
  const [saved, setSaved] = useState(false);

  if (user && !result) return <Navigate to="/app" replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Les deux mots de passe ne correspondent pas.");
      return;
    }
    setPending(true);
    try {
      const response = await apiPost<RegisterResponse>("/auth/register", {
        username: username.trim(),
        displayName: displayName.trim(),
        birthDate,
        sex,
        password,
      });
      setResult(response);
      setUser(response.user);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  if (result) {
    return (
      <div className="auth-page">
        <div className="auth-card auth-card-wide card">
          <p className="eyebrow">Compte créé</p>
          <h1>Bienvenue, {result.user.displayName} !</h1>
          <p>
            Votre compte <strong>@{result.user.username}</strong> est actif. Voici vos codes de
            récupération : ils servent à vous connecter si vous perdez votre mot de passe ou votre
            seconde authentification.
          </p>
          <RecoveryCodesBox codes={result.recoveryCodes} />
          <label className="checkbox-label">
            <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
            J'ai conservé mes codes de récupération dans un endroit sûr.
          </label>
          <div className="form-actions">
            <button
              type="button"
              className="button button-primary"
              disabled={!saved}
              onClick={() => {
                notify("Compte créé. Bonne lecture !", "success");
                navigate("/app", { replace: true });
              }}
            >
              Continuer vers Infoboule
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-card auth-card-wide card">
        <p className="eyebrow">Inscription</p>
        <h1>Créer un compte membre</h1>
        <p className="muted">
          Aucune adresse e-mail ni numéro de téléphone n'est demandé. Votre identifiant de connexion
          est votre pseudonyme.
        </p>
        <form className="form" onSubmit={submit}>
          <div className="form-grid">
            <label className="field">
              <span>Pseudonyme (identifiant)</span>
              <input
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                required
                minLength={USERNAME_MIN_LENGTH}
                maxLength={USERNAME_MAX_LENGTH}
                pattern={USERNAME_PATTERN.source}
                autoComplete="username"
                aria-describedby="username-hint"
              />
              <span className="hint" id="username-hint">
                {USERNAME_MIN_LENGTH}–{USERNAME_MAX_LENGTH} caractères : lettres, chiffres, tirets et
                tirets bas.
              </span>
            </label>
            <label className="field">
              <span>Nom affiché</span>
              <input
                type="text"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                minLength={DISPLAY_NAME_MIN_LENGTH}
                maxLength={DISPLAY_NAME_MAX_LENGTH}
                aria-describedby="display-hint"
              />
              <span className="hint" id="display-hint">
                {DISPLAY_NAME_MIN_LENGTH}–{DISPLAY_NAME_MAX_LENGTH} caractères, différent du pseudonyme
                (insensible à la casse). C'est le nom visible publiquement.
              </span>
              {displayName.trim().length > 0 && !DISPLAY_NAME_PATTERN.test(displayName.trim()) && (
                <span className="field-warning">Caractères non autorisés (lettres, chiffres, espaces, _ et -).</span>
              )}
            </label>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Date de naissance</span>
              <input
                type="date"
                value={birthDate}
                onChange={(event) => setBirthDate(event.target.value)}
                required
                aria-describedby="birth-hint"
              />
              <span className="hint" id="birth-hint">
                Vous devez avoir au moins 14 ans (vérifié par le serveur).
              </span>
            </label>
            <label className="field">
              <span>Sexe (facultatif)</span>
              <select value={sex} onChange={(event) => setSex(event.target.value as SexValue)}>
                {SEX_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {SEX_LABELS[value]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Mot de passe</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete="new-password"
                aria-describedby="password-hint"
              />
              <span className="hint" id="password-hint">
                {PASSWORD_MIN_LENGTH} caractères minimum.
              </span>
            </label>
            <label className="field">
              <span>Confirmation du mot de passe</span>
              <input
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                required
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete="new-password"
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
              {pending ? "Création du compte…" : "Créer mon compte"}
            </button>
          </div>
          <p className="small muted">
            Déjà un compte ? <Link to="/connexion">Se connecter</Link>
          </p>
        </form>
      </div>
    </div>
  );
}
