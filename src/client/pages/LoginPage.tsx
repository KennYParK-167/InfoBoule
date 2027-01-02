import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import type { LoginResponse } from "@shared/types";
import { useAuth } from "../auth";
import { apiPost, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";

interface LocationState {
  from?: string;
}

export function LoginPage() {
  const { user, setUser } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const from = (location.state as LocationState | null)?.from ?? "/app";

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"credentials" | "totp">("credentials");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (user && step === "credentials") {
    return <Navigate to={from} replace />;
  }

  const finish = async (response: LoginResponse) => {
    if (response.user) setUser(response.user);
    await queryClient.invalidateQueries();
    notify("Connexion réussie.", "success");
    navigate(from, { replace: true });
  };

  const submitCredentials = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await apiPost<LoginResponse>("/auth/login", { identifier: identifier.trim(), password });
      if (response.requires2fa) {
        setStep("totp");
        setCode("");
        setPending(false);
        return;
      }
      await finish(response);
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  };

  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await apiPost<LoginResponse>("/auth/login/totp", { code: code.trim() });
      await finish(response);
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  };

  const cancelTwofa = async () => {
    setStep("credentials");
    setCode("");
    setError(null);
    try {
      await apiPost("/auth/logout");
    } catch {
      // Le cookie temporaire expirera de toute façon.
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card card">
        <p className="eyebrow">Connexion</p>
        <h1>{step === "totp" ? "Vérification en deux étapes" : "Accéder à votre espace"}</h1>

        {step === "credentials" ? (
          <form className="form" onSubmit={submitCredentials}>
            <label className="field">
              <span>Identifiant</span>
              <input
                type="text"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                autoComplete="username"
                required
                autoFocus
              />
              <span className="hint">Votre pseudonyme (pas d'adresse e-mail).</span>
            </label>
            <label className="field">
              <span>Mot de passe</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" className="button button-primary" disabled={pending}>
                {pending ? "Connexion…" : "Se connecter"}
              </button>
            </div>
            <p className="small muted">
              <Link to="/recuperation">Mot de passe oublié ?</Link> ·{" "}
              <Link to="/inscription">Créer un compte</Link>
            </p>
          </form>
        ) : (
          <form className="form" onSubmit={submitCode}>
            <p className="muted">
              Saisissez le code à 6 chiffres affiché par votre application d'authentification, ou un
              code de récupération.
            </p>
            <label className="field">
              <span>Code de vérification</span>
              <input
                type="text"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="one-time-code"
                inputMode="numeric"
                required
                autoFocus
                className="code-input"
              />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" className="button button-primary" disabled={pending}>
                {pending ? "Vérification…" : "Valider"}
              </button>
              <button type="button" className="button button-ghost" onClick={() => void cancelTwofa()}>
                Annuler
              </button>
            </div>
            <p className="small muted">
              Code de récupération épuisé ? <Link to="/recuperation">Réinitialiser l'accès</Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
