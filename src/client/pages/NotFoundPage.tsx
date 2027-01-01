import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="page">
      <div className="access-panel">
        <p className="eyebrow">Erreur 404</p>
        <h1>Page introuvable</h1>
        <p className="muted">L'adresse demandée n'existe pas ou a été déplacée.</p>
        <Link to="/" className="button button-primary">
          Retour à l'accueil
        </Link>
      </div>
    </div>
  );
}
