import { Link, Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth";
import { Loading } from "../components/ui";

export function AdminLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <Loading />;
  if (!user) return <Navigate to="/connexion" state={{ from: location.pathname }} replace />;
  if (user.role !== "admin") {
    return (
      <div className="page">
        <div className="access-panel">
          <p className="eyebrow">Accès refusé</p>
          <h1>Administration réservée</h1>
          <p className="muted">Votre compte ne dispose pas des droits d'administration.</p>
          <Link to="/app" className="button">
            Retour à l'accueil
          </Link>
        </div>
      </div>
    );
  }
  if (user.needs2faSetup) {
    return (
      <div className="page">
        <div className="access-panel">
          <p className="eyebrow">Sécurité</p>
          <h1>Activez la double authentification</h1>
          <p className="muted">
            La 2FA est obligatoire pour les comptes administrateurs. Configurez-la depuis votre compte
            pour accéder à l'administration.
          </p>
          <Link to="/compte" className="button button-primary">
            Configurer la 2FA
          </Link>
        </div>
      </div>
    );
  }

  if (location.pathname === "/admin/ide") {
    return (
      <div className="admin-page admin-page-ide">
        <Outlet />
      </div>
    );
  }

  return (
    <div className="page admin-page">
      <Outlet />
    </div>
  );
}
