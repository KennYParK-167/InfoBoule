import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { PublicProfile } from "@shared/types";
import { useAuth } from "../auth";
import { apiGet } from "../lib/api";
import { formatDate } from "../lib/format";
import { Avatar, EmptyState, Loading } from "../components/ui";

export function ProfilePage() {
  const { username = "" } = useParams();
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ["profile", username],
    queryFn: () => apiGet<{ profile: PublicProfile }>(`/users/${encodeURIComponent(username)}`),
    retry: false,
  });

  if (query.isLoading) return <Loading />;
  if (query.isError) {
    return (
      <div className="page">
        <EmptyState title="Profil introuvable.">
          <Link to="/">Retour à l'accueil</Link>
        </EmptyState>
      </div>
    );
  }
  const profile = query.data!.profile;
  const isSelf = user?.username === profile.username;

  if (profile.private) {
    return (
      <div className="page">
        <div className="access-panel">
          <Avatar url={profile.avatarUrl} name={profile.displayName ?? profile.username} size={64} />
          <h1>Profil privé</h1>
          <p className="muted">
            @{profile.username} a choisi de ne pas rendre son profil public.
            {isSelf && " Vous pouvez modifier cette visibilité depuis votre compte."}
          </p>
          {isSelf && (
            <Link to="/compte" className="button">
              Mon compte
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="page profile-page">
      <header className="profile-header card">
        <Avatar url={profile.avatarUrl} name={profile.displayName ?? profile.username} size={80} />
        <div className="profile-info">
          <h1>{profile.displayName}</h1>
          <p className="muted">@{profile.username}</p>
          {profile.statusText && <p className="profile-status">{profile.statusText}</p>}
          <div className="chip-row">
            {profile.role === "admin" && <span className="badge badge-accent">Administrateur</span>}
            {profile.premiumLabel ? (
              <span className="badge badge-premium">{profile.premiumLabel}</span>
            ) : (
              <span className="badge badge-muted">Membre</span>
            )}
          </div>
          {profile.bio && <p className="profile-bio">{profile.bio}</p>}
          <p className="muted small">Membre depuis le {formatDate(profile.createdAt)}</p>
          {isSelf && (
            <Link to="/compte" className="button button-sm">
              Modifier mon profil
            </Link>
          )}
        </div>
      </header>
    </div>
  );
}
