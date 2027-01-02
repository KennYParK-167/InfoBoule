import { Link, useLocation } from "react-router";
import { ApiError } from "../lib/api";
import { useAuth } from "../auth";

export function AccessDenied({ error }: { error: unknown }) {
  const location = useLocation();
  const { user } = useAuth();
  const apiError = error instanceof ApiError ? error : null;
  const code = apiError?.code;

  if (code === "not_found" || apiError?.status === 404) {
    return (
      <div className="access-panel">
        <p className="eyebrow">Erreur 404</p>
        <h1>Contenu introuvable</h1>
        <p className="muted">Ce contenu n'existe pas ou n'est pas publié.</p>
        <Link to="/app" className="button">
          Retour à l'accueil
        </Link>
      </div>
    );
  }

  if (code === "auth_required" || apiError?.status === 401) {
    const required =
      apiError?.details && typeof apiError.details === "object" && "required" in apiError.details
        ? String((apiError.details as { required?: string }).required)
        : "member";
    return (
      <div className="access-panel">
        <p className="eyebrow">Accès restreint</p>
        <h1>Connectez-vous pour lire ce contenu</h1>
        <p className="muted">
          {required === "premium"
            ? "Cette page est réservée aux membres Premium. Elle est accessible à tout compte disposant d'un abonnement Premium actif."
            : "Cette page est réservée aux membres. Créez un compte gratuit ou connectez-vous pour continuer."}
        </p>
        <div className="access-actions">
          <Link to="/connexion" state={{ from: location.pathname }} className="button button-primary">
            Se connecter
          </Link>
          {!user && (
            <Link to="/inscription" className="button">
              Créer un compte
            </Link>
          )}
          {required === "premium" && (
            <Link to="/premium" className="button">
              Découvrir Premium
            </Link>
          )}
        </div>
      </div>
    );
  }

  if (code === "member_required") {
    return (
      <div className="access-panel">
        <p className="eyebrow">Accès restreint</p>
        <h1>Contenu réservé aux membres</h1>
        <p className="muted">
          Votre compte ne permet pas d'accéder à ce contenu. Vérifiez votre statut de compte ou
          contactez un administrateur.
        </p>
        <Link to="/compte" className="button">
          Mon compte
        </Link>
      </div>
    );
  }

  if (code === "premium_required") {
    return (
      <div className="access-panel">
        <p className="eyebrow">Accès Premium</p>
        <h1>Ce contenu est réservé aux membres Premium</h1>
        <p className="muted">
          Activez un code Premium pour débloquer les documentations et articles Premium. Votre
          abonnement est cumulable et activé immédiatement.
        </p>
        <div className="access-actions">
          <Link to="/premium" className="button button-primary">
            Activer un code Premium
          </Link>
          <Link to="/compte" className="button">
            Mon compte
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="access-panel">
      <p className="eyebrow">Erreur</p>
      <h1>Impossible de charger ce contenu</h1>
      <p className="muted">{apiError?.message ?? "Une erreur est survenue."}</p>
    </div>
  );
}
