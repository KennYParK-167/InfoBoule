import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCESS_LABELS, FAVORITE_FOLDER_NAME_MAX, FAVORITE_TYPES, type FavoriteType } from "@shared/constants";
import type { FavoriteFolder, FavoritesPayload } from "@shared/types";
import { useAuth } from "../auth";
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from "../lib/api";
import { formatRelative } from "../lib/format";
import { useToast } from "../lib/toast";
import { AccessBadge, EmptyState, ErrorBox, Loading } from "../components/ui";

const TYPE_LABELS: Record<FavoriteType, string> = {
  documentation: "Documentation",
  page: "Page",
  article: "Article",
};

export function FavoritesPage() {
  const { user, loading } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [folderMode, setFolderMode] = useState<"all" | "none" | "folder">("all");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [type, setType] = useState<FavoriteType | "">("");
  const [newFolderName, setNewFolderName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["favorites", folderMode, folderId, type],
    queryFn: () =>
      apiGet<FavoritesPayload>("/me/favorites", {
        folderMode,
        folderId: folderMode === "folder" ? folderId : undefined,
        type,
      }),
    enabled: Boolean(user),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["favorites"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const selectAll = () => {
    setFolderMode("all");
    setFolderId(null);
  };
  const selectNone = () => {
    setFolderMode("none");
    setFolderId(null);
  };
  const selectFolder = (folder: FavoriteFolder) => {
    setFolderMode("folder");
    setFolderId(folder.id);
  };

  if (loading) return <Loading />;
  if (!user) return <Navigate to="/connexion" state={{ from: "/favoris" }} replace />;

  const folders = query.data?.folders ?? [];
  const favorites = query.data?.favorites ?? [];

  const createFolder = async (event: FormEvent) => {
    event.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    setError(null);
    try {
      const response = await apiPost<{ folder: FavoriteFolder }>("/me/favorite-folders", { name });
      setNewFolderName("");
      notify("Dossier créé.", "success");
      invalidate();
      selectFolder(response.folder);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const renameFolder = async (folder: FavoriteFolder) => {
    const next = window.prompt("Nouveau nom du dossier :", folder.name);
    if (!next || !next.trim() || next.trim() === folder.name) return;
    try {
      await apiPatch(`/me/favorite-folders/${folder.id}`, { name: next.trim() });
      notify("Dossier renommé.", "success");
      invalidate();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  const removeFolder = async (folder: FavoriteFolder) => {
    if (
      !window.confirm(
        `Supprimer le dossier « ${folder.name} » ? Les favoris qu'il contient ne seront pas supprimés et reviendront dans « Non classés ».`,
      )
    ) {
      return;
    }
    try {
      await apiDelete(`/me/favorite-folders/${folder.id}`);
      if (folderId === folder.id) selectNone();
      notify("Dossier supprimé.", "success");
      invalidate();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  return (
    <div className="page personal-page">
      <header className="page-header">
        <p className="eyebrow">Mon espace</p>
        <h1>Mes favoris</h1>
        <p className="lead">
          Retrouvez les documentations, pages et articles que vous avez enregistrés. Classez-les dans
          vos dossiers personnels.
        </p>
      </header>

      <div className="favorites-layout">
        <aside className="favorites-sidebar card">
          <div className="card-header">
            <h2>Dossiers</h2>
          </div>
          <div className="card-body">
            <button
              type="button"
              className={`folder-button${folderMode === "all" ? " active" : ""}`}
              onClick={selectAll}
            >
              Tous les favoris
            </button>
            <button
              type="button"
              className={`folder-button${folderMode === "none" ? " active" : ""}`}
              onClick={selectNone}
            >
              Non classés
            </button>
            <ul className="folder-list">
              {folders.map((folder) => (
                <li key={folder.id} className="folder-row">
                  <button
                    type="button"
                    className={`folder-button${folderMode === "folder" && folderId === folder.id ? " active" : ""}`}
                    onClick={() => selectFolder(folder)}
                  >
                    <span className="folder-name">{folder.name}</span>
                    <span className="folder-count">{folder.favoriteCount}</span>
                  </button>
                  <span className="folder-actions">
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => void renameFolder(folder)}
                      aria-label={`Renommer ${folder.name}`}
                    >
                      Renommer
                    </button>
                    <button
                      type="button"
                      className="link-button link-danger"
                      onClick={() => void removeFolder(folder)}
                      aria-label={`Supprimer ${folder.name}`}
                    >
                      Suppr.
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <form className="folder-create" onSubmit={(event) => void createFolder(event)}>
              <label htmlFor="new-folder-name" className="sr-only">
                Nouveau dossier
              </label>
              <input
                id="new-folder-name"
                type="text"
                value={newFolderName}
                onChange={(event) => setNewFolderName(event.target.value)}
                maxLength={FAVORITE_FOLDER_NAME_MAX}
                placeholder="Nouveau dossier"
              />
              <button type="submit" className="button button-sm" disabled={!newFolderName.trim()}>
                Créer
              </button>
            </form>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </div>
        </aside>

        <section className="favorites-main" aria-label="Liste des favoris">
          <div className="toolbar">
            <label className="inline-field">
              <span>Type</span>
              <select value={type} onChange={(event) => setType(event.target.value as FavoriteType | "")}>
                <option value="">Tous</option>
                {FAVORITE_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {TYPE_LABELS[value]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {query.isLoading && <Loading label="Chargement des favoris…" />}
          {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
          {query.data && favorites.length === 0 && (
            <EmptyState title="Aucun favori dans cette vue">
              Utilisez le bouton « Ajouter aux favoris » sur une documentation, une page ou un article.
            </EmptyState>
          )}
          {favorites.length > 0 && (
            <ul className="favorite-list">
              {favorites.map((favorite) => (
                <FavoriteRow
                  key={favorite.id}
                  favorite={favorite}
                  folders={folders}
                  onChanged={invalidate}
                  notify={notify}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function FavoriteRow({
  favorite,
  folders,
  onChanged,
  notify,
}: {
  favorite: FavoritesPayload["favorites"][number];
  folders: FavoriteFolder[];
  onChanged: () => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
}) {
  const move = useMutation({
    mutationFn: (nextFolderId: string | null) =>
      apiPatch(`/me/favorites/${favorite.id}`, { folderId: nextFolderId }),
    onSuccess: () => {
      notify("Dossier du favori mis à jour.", "success");
      onChanged();
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  const remove = useMutation({
    mutationFn: () => apiDelete(`/me/favorites/${favorite.id}`),
    onSuccess: () => {
      notify("Favori retiré.", "success");
      onChanged();
    },
    onError: (error) => notify(errorMessage(error), "error"),
  });

  return (
    <li className="card favorite-card">
      <div className="favorite-card-main">
        <div>
          <Link to={favorite.url} className="favorite-card-title">
            {favorite.title}
          </Link>
          <p className="small muted">
            {TYPE_LABELS[favorite.resourceType]} · {favorite.context} · ajouté{" "}
            {formatRelative(favorite.createdAt)}
          </p>
          {!favorite.accessible && (
            <p className="small muted">
              Accès restreint ({ACCESS_LABELS[favorite.accessLevel]}) — abonnement Premium requis.
            </p>
          )}
        </div>
        <AccessBadge level={favorite.accessLevel} />
      </div>
      <div className="favorite-card-actions">
        <label className="inline-field">
          <span>Dossier</span>
          <select
            value={favorite.folderId ?? ""}
            onChange={(event) => move.mutate(event.target.value || null)}
            disabled={move.isPending}
          >
            <option value="">Non classés</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button button-danger button-sm"
          onClick={() => {
            if (window.confirm(`Retirer « ${favorite.title} » de vos favoris ?`)) remove.mutate();
          }}
          disabled={remove.isPending}
        >
          Retirer
        </button>
      </div>
    </li>
  );
}
