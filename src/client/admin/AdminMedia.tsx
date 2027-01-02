import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminMediaItem, MediaUsageItem } from "@shared/types";
import { validateMediaFile } from "@shared/media";
import { ApiError, apiDelete, apiGet, apiPatch, apiUpload, errorMessage } from "../lib/api";
import { formatBytes, formatDateTime } from "../lib/format";
import { useToast } from "../lib/toast";
import { cacheUploadedMedia } from "../lib/mediaCache";
import { EmptyState, ErrorBox, Loading, Modal, SectionCard } from "../components/ui";

function duplicateMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === "duplicate_media") {
    const details = error.details as { name?: string } | null;
    return details?.name
      ? `Ce fichier est déjà présent dans la médiathèque sous le nom « ${details.name} ».`
      : "Ce fichier est déjà présent dans la médiathèque.";
  }
  return errorMessage(error);
}

export function AdminMedia() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);

  const query = useInfiniteQuery({
    queryKey: ["admin-media", q, unusedOnly],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      apiGet<{ media: AdminMediaItem[]; total: number; limit: number; offset: number }>(
        "/admin/media",
        {
          q,
          unused: unusedOnly ? "1" : undefined,
          limit: 50,
          offset: pageParam,
        },
      ),
    getNextPageParam: (lastPage) => {
      const next = lastPage.offset + lastPage.media.length;
      return next < lastPage.total ? next : undefined;
    },
  });
  const mediaItems = query.data?.pages.flatMap((page) => page.media) ?? [];
  const totalMedia = query.data?.pages[0]?.total ?? mediaItems.length;

  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [altText, setAltText] = useState("");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [usageMedia, setUsageMedia] = useState<AdminMediaItem | null>(null);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin-media"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!file) {
      setError("Choisissez une image (JPEG, PNG ou WebP, 5 Mo max).");
      return;
    }
    const validation = validateMediaFile(file);
    if (validation) {
      setError(validation);
      return;
    }
    setPending(true);
    try {
      const form = new FormData();
      form.append("file", file);
      if (name.trim()) form.append("name", name.trim());
      if (altText.trim()) form.append("altText", altText.trim());
      if (caption.trim()) form.append("caption", caption.trim());
      const response = await apiUpload<{ media: AdminMediaItem }>("/admin/media", form);
      cacheUploadedMedia(queryClient, response.media);
      await refresh();
      setFile(null);
      setName("");
      setAltText("");
      setCaption("");
      const input = document.getElementById("media-file") as HTMLInputElement | null;
      if (input) input.value = "";
      notify("Média téléversé.", "success");
    } catch (err) {
      setError(duplicateMessage(err));
    } finally {
      setPending(false);
    }
  };

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setQ(searchInput.trim());
  };

  const copy = async (media: AdminMediaItem) => {
    const markdown = `![${media.altText ?? media.name}](${media.url})`;
    try {
      await navigator.clipboard.writeText(markdown);
      notify("Syntaxe Markdown copiée.", "success");
    } catch {
      window.prompt("Copiez la syntaxe Markdown :", markdown);
    }
  };

  const copyUrl = async (media: AdminMediaItem) => {
    try {
      await navigator.clipboard.writeText(media.url);
      notify("URL du média copiée.", "success");
    } catch {
      window.prompt("Copiez l'URL du média :", media.url);
    }
  };

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Médiathèque</h1>
        <p className="lead">
          Bibliothèque centralisée d'images : téléversement, recherche, renommage, remplacement,
          réutilisation dans les contenus et détection des médias non utilisés. Les JPEG volumineux
          sont compressés et une vignette est générée quand c'est pertinent.
        </p>
      </header>

      <SectionCard title="Téléverser un média" id="upload-media-title">
        <form className="form" onSubmit={upload}>
          <div className="form-grid">
            <label className="field">
              <span>Fichier image (JPEG, PNG, WebP · 5 Mo max)</span>
              <input
                id="media-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => {
                  const next = event.target.files?.[0] ?? null;
                  setFile(next);
                  setError(next ? validateMediaFile(next) : null);
                }}
                required
              />
              <span className="hint">
                Le format réel est vérifié à partir du contenu binaire. Les doublons exacts (même
                empreinte SHA-256) sont refusés.
              </span>
            </label>
            <label className="field">
              <span>Nom du média (facultatif)</span>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                placeholder="Par défaut : nom du fichier"
              />
            </label>
            <label className="field">
              <span>Texte alternatif</span>
              <input
                type="text"
                value={altText}
                onChange={(event) => setAltText(event.target.value)}
                maxLength={300}
                placeholder="Description de l'image pour l'accessibilité"
              />
            </label>
            <label className="field">
              <span>Légende (facultatif)</span>
              <input
                type="text"
                value={caption}
                onChange={(event) => setCaption(event.target.value)}
                maxLength={500}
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
              {pending ? "Téléversement en cours…" : "Téléverser"}
            </button>
          </div>
        </form>
      </SectionCard>

      <SectionCard title="Médiathèque" id="media-list-title">
        <div className="toolbar">
          <form className="toolbar-search" role="search" onSubmit={submitSearch}>
            <label htmlFor="media-search" className="sr-only">
              Rechercher un média
            </label>
            <input
              id="media-search"
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Nom, texte alternatif, nom d'origine…"
            />
            <button type="submit" className="button">
              Rechercher
            </button>
          </form>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={unusedOnly}
              onChange={(event) => setUnusedOnly(event.target.checked)}
            />
            Uniquement les médias non utilisés
          </label>
        </div>

        {query.isLoading && <Loading />}
        {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
        {query.data && mediaItems.length === 0 && (
          <EmptyState title="Aucun média">
            {q || unusedOnly
              ? "Aucun média ne correspond à ces critères."
              : "Téléversez votre première image pour commencer."}
          </EmptyState>
        )}
        {mediaItems.length > 0 && (
          <>
            <p className="small muted">
              {totalMedia} média{totalMedia > 1 ? "s" : ""}
              {mediaItems.length < totalMedia ? ` · ${mediaItems.length} affichés` : ""}
            </p>
            <ul className="media-grid">
              {mediaItems.map((media) => (
                <MediaCard
                  key={media.id}
                  media={media}
                  onChanged={refresh}
                  onCopy={() => void copy(media)}
                  onCopyUrl={() => void copyUrl(media)}
                  onShowUsage={() => setUsageMedia(media)}
                  notify={notify}
                />
              ))}
            </ul>
            {query.hasNextPage && (
              <div className="button-row">
                <button
                  type="button"
                  className="button"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  {query.isFetchingNextPage
                    ? "Chargement…"
                    : `Charger plus (${totalMedia - mediaItems.length} restant(s))`}
                </button>
              </div>
            )}
          </>
        )}
      </SectionCard>

      <MediaUsageModal media={usageMedia} onClose={() => setUsageMedia(null)} />
    </>
  );
}

function MediaCard({
  media,
  onChanged,
  onCopy,
  onCopyUrl,
  onShowUsage,
  notify,
}: {
  media: AdminMediaItem;
  onChanged: () => Promise<void>;
  onCopy: () => void;
  onCopyUrl: () => void;
  onShowUsage: () => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
}) {
  const [name, setName] = useState(media.name);
  const [altText, setAltText] = useState(media.altText ?? "");
  const [caption, setCaption] = useState(media.caption ?? "");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const replaceInput = useRef<HTMLInputElement>(null);

  const save = async () => {
    setSaving(true);
    try {
      await apiPatch(`/admin/media/${media.id}`, {
        name: name.trim(),
        altText: altText.trim() || null,
        caption: caption.trim() || null,
      });
      await onChanged();
      setEditing(false);
      notify("Média mis à jour.", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const replace = async (nextFile: File) => {
    const validation = validateMediaFile(nextFile);
    if (validation) {
      notify(validation, "error");
      return;
    }
    if (!window.confirm(`Remplacer le fichier de « ${media.name} » ? L'URL du média restera identique.`)) {
      return;
    }
    setReplacing(true);
    try {
      const form = new FormData();
      form.append("file", nextFile);
      await apiUpload(`/admin/media/${media.id}/replace`, form);
      await onChanged();
      notify("Média remplacé.", "success");
    } catch (err) {
      notify(duplicateMessage(err), "error");
    } finally {
      setReplacing(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Supprimer définitivement « ${media.name} » ?`)) return;
    setRemoving(true);
    try {
      await apiDelete(`/admin/media/${media.id}`);
      await onChanged();
      notify("Média supprimé.", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setRemoving(false);
    }
  };

  return (
    <li className="card media-card">
      <div className="media-thumb">
        <img src={media.thumbUrl ?? media.url} alt={media.altText ?? ""} loading="lazy" />
      </div>
      <div className="media-info">
        <p className="media-card-title">
          <strong>{media.name}</strong>
          {media.usageCount === 0 && <span className="badge badge-muted">Non utilisé</span>}
        </p>
        {media.originalName && (
          <p className="small muted">Fichier d'origine : {media.originalName}</p>
        )}
        <p className="small muted">
          {media.mime} · {media.width && media.height ? `${media.width}×${media.height} · ` : ""}
          {formatBytes(media.sizeBytes)} · {formatDateTime(media.createdAt)}
        </p>
        <p className="small muted">
          Utilisé dans {media.usageCount} contenu(s)
          {media.uploadedByUsername ? ` · par @${media.uploadedByUsername}` : ""}
        </p>
        {editing ? (
          <div className="form">
            <label className="field">
              <span>Nom</span>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
              />
            </label>
            <label className="field">
              <span>Texte alternatif</span>
              <input
                type="text"
                value={altText}
                onChange={(event) => setAltText(event.target.value)}
                maxLength={300}
              />
            </label>
            <label className="field">
              <span>Légende</span>
              <input
                type="text"
                value={caption}
                onChange={(event) => setCaption(event.target.value)}
                maxLength={500}
              />
            </label>
            <div className="button-row">
              <button
                type="button"
                className="button button-primary button-sm"
                onClick={() => void save()}
                disabled={saving}
              >
                {saving ? "Enregistrement…" : "Enregistrer"}
              </button>
              <button
                type="button"
                className="button button-ghost button-sm"
                onClick={() => setEditing(false)}
                disabled={saving}
              >
                Annuler
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="small">
              {media.altText ? `Alt : ${media.altText}` : <span className="muted">Sans texte alternatif</span>}
            </p>
            {media.caption && <p className="small muted">Légende : {media.caption}</p>}
            <div className="button-row">
              <button type="button" className="button button-sm" onClick={onCopy}>
                Copier le Markdown
              </button>
              <button type="button" className="button button-ghost button-sm" onClick={onCopyUrl}>
                Copier l'URL
              </button>
              <button
                type="button"
                className="button button-ghost button-sm"
                onClick={() => setEditing(true)}
                disabled={replacing || removing}
              >
                Modifier
              </button>
              <button
                type="button"
                className="button button-ghost button-sm"
                onClick={onShowUsage}
                disabled={saving || replacing || removing}
              >
                Utilisations ({media.usageCount})
              </button>
              <button
                type="button"
                className="button button-ghost button-sm"
                onClick={() => replaceInput.current?.click()}
                disabled={replacing || removing}
              >
                {replacing ? "Remplacement en cours…" : "Remplacer"}
              </button>
              <button
                type="button"
                className="button button-danger button-sm"
                onClick={() => void remove()}
                disabled={media.usageCount > 0 || removing || replacing}
                title={media.usageCount > 0 ? "Média encore utilisé dans un contenu" : undefined}
              >
                {removing ? "Suppression en cours…" : "Supprimer"}
              </button>
            </div>
            <input
              ref={replaceInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label={`Remplacer le fichier de ${media.name}`}
              onChange={(event) => {
                const nextFile = event.target.files?.[0];
                event.target.value = "";
                if (nextFile) void replace(nextFile);
              }}
            />
          </>
        )}
      </div>
    </li>
  );
}

function MediaUsageModal({
  media,
  onClose,
}: {
  media: AdminMediaItem | null;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ["admin-media-usage", media?.id],
    queryFn: () => apiGet<{ usage: MediaUsageItem[] }>(`/admin/media/${media!.id}/usage`),
    enabled: Boolean(media),
  });

  return (
    <Modal open={Boolean(media)} title={`Utilisations — ${media?.name ?? ""}`} onClose={onClose} wide>
      {query.isLoading && <Loading />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && query.data.usage.length === 0 && (
        <EmptyState title="Ce média n'est utilisé dans aucun contenu." />
      )}
      {query.data && query.data.usage.length > 0 && (
        <ul className="usage-list">
          {query.data.usage.map((item) => (
            <li key={`${item.type}-${item.id}`} className="usage-item">
              <div>
                <Link
                  to={
                    item.type === "page"
                      ? `/admin/pages/${item.id}`
                      : `/admin/articles/${item.id}`
                  }
                  className="usage-title"
                >
                  {item.title}
                </Link>
                <p className="small muted">
                  {item.type === "page" ? "Page" : "Article"} · {item.context} ·{" "}
                  {item.status === "published" ? "Publié" : "Brouillon"}
                </p>
              </div>
              <Link to={item.url} className="button button-sm" target="_blank" rel="noreferrer">
                Voir
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
