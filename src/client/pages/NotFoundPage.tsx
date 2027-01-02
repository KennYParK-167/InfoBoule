import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="page">
      <div className="access-panel">
        <p className="eyebrow">Erreur 404</p>
        <h1>Page introuvable</h1>
        <p className="muted">L'adresse demandée n'existe pas ou a été déplacée.</p>
        <div className="access-actions">
          <Link to="/app" className="button button-primary">
            Retour à l'application
          </Link>
          <Link to="/" className="button">
            Page d'accueil
          </Link>
        </div>
      </div>
    </div>
  );
}
