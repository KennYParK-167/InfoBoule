import { useRef, useState, type FormEvent } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminMediaItem, MediaUsageItem } from "@shared/types";
import { validateMediaFile } from "@shared/media";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiUpload, errorMessage } from "../../lib/api";
import { formatBytes, formatDateTime } from "../../lib/format";
import { useToast } from "../../lib/toast";
import { cacheUploadedMedia } from "../../lib/mediaCache";
import { Modal } from "../../components/ui";
import {
  CheckIcon,
  EyeIcon,
  ImageIcon,
  PencilIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
} from "../../components/icons";

interface DuplicateDetails {
  mediaId: string;
  name: string;
  altText: string | null;
  caption: string | null;
  mime: string | null;
  url: string | null;
}

const MEDIA_PAGE_SIZE = 50;

function mediaMarkdown(media: { url: string; altText?: string | null; name?: string }): string {
  return `![${media.altText ?? media.name ?? ""}](${media.url})`;
}

export function IdeMediaPanel({
  canInsert,
  onInsert,
  onChanged,
}: {
  canInsert: boolean;
  onInsert: (markdown: string) => void;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<AdminMediaItem | null>(null);
  const [usageMedia, setUsageMedia] = useState<AdminMediaItem | null>(null);
  const [editMedia, setEditMedia] = useState<AdminMediaItem | null>(null);
  const [duplicate, setDuplicate] = useState<{
    details: DuplicateDetails;
    attempted: { name: string; altText: string; caption: string };
  } | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const query = useInfiniteQuery({
    queryKey: ["admin-media", "ide", q, unusedOnly],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      apiGet<{ media: AdminMediaItem[]; total: number; limit: number; offset: number }>(
        "/admin/media",
        {
          q,
          unused: unusedOnly ? "1" : undefined,
          limit: MEDIA_PAGE_SIZE,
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

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin-media"] }),
      queryClient.invalidateQueries({ queryKey: ["ide-tree"] }),
    ]);
    onChanged();
  };

  const replaceInputFor = useRef<HTMLInputElement | null>(null);
  const replaceTarget = useRef<string | null>(null);

  const handleReplaceFile = async (file: File, mediaId: string) => {
    const validation = validateMediaFile(file);
    if (validation) {
      notify(validation, "error");
      return;
    }
    if (!window.confirm("Remplacer le fichier de ce média ? L'URL et les contenus qui le référencent resteront identiques.")) {
      return;
    }
    setReplacingId(mediaId);
    try {
      const form = new FormData();
      form.append("file", file);
      await apiUpload(`/admin/media/${mediaId}/replace`, form);
      await refresh();
      notify("Média remplacé.", "success");
      setPreviewMedia(null);
      setEditMedia(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === "duplicate_media") {
        const details = err.details as DuplicateDetails;
        notify(`Doublon : ce fichier existe déjà sous « ${details.name} ».`, "error");
      } else {
        notify(errorMessage(err), "error");
      }
    } finally {
      setReplacingId(null);
    }
  };

  const triggerReplace = (media: AdminMediaItem) => {
    replaceTarget.current = media.id;
    replaceInputFor.current?.click();
  };

  const remove = async (media: AdminMediaItem) => {
    if (media.usageCount > 0) {
      notify("Ce média est référencé dans un contenu : retirez-le avant de le supprimer.", "error");
      return;
    }
    if (!window.confirm(`Supprimer définitivement « ${media.name} » ?`)) return;
    setRemovingId(media.id);
    try {
      await apiDelete(`/admin/media/${media.id}`);
      await refresh();
      notify("Média supprimé.", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="ide-media-panel">
      <div className="ide-media-toolbar">
        <form
          className="ide-media-search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setQ(searchInput.trim());
          }}
        >
          <SearchIcon width={13} height={13} />
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Rechercher un média…"
            aria-label="Rechercher un média"
          />
          <button type="submit" className="ide-icon-button" title="Rechercher" aria-label="Rechercher">
            <SearchIcon width={13} height={13} />
          </button>
        </form>
        <div className="ide-media-actions">
          <button
            type="button"
            className="button button-primary button-sm"
            onClick={() => setUploadOpen(true)}
          >
            <UploadIcon width={13} height={13} /> Importer
          </button>
          <button
            type="button"
            className="ide-icon-button"
            title="Rafraîchir"
            aria-label="Rafraîchir les médias"
            onClick={() => void query.refetch()}
          >
            <RefreshIcon width={13} height={13} />
          </button>
        </div>
      </div>
      <div className="ide-media-actions">
        <span className="small muted" aria-live="polite">
          {totalMedia} média{totalMedia > 1 ? "s" : ""}
          {mediaItems.length < totalMedia ? ` · ${mediaItems.length} affichés` : ""}
        </span>
        <button
          type="button"
          className="button button-ghost button-sm"
          title="Lister et supprimer les médias orphelins (non référencés)"
          onClick={() => setCleanupOpen(true)}
        >
          <TrashIcon width={13} height={13} /> Nettoyer les orphelins
        </button>
      </div>
      <label className="checkbox-label ide-media-filter">
        <input
          type="checkbox"
          checked={unusedOnly}
          onChange={(event) => setUnusedOnly(event.target.checked)}
        />
        Uniquement les médias non utilisés
      </label>
      {!canInsert && (
        <p className="ide-media-hint muted">
          Ouvrez une page ou un article pour insérer un média dans le contenu.
        </p>
      )}

      {query.isLoading && <p className="ide-explorer-message">Chargement des médias…</p>}
      {query.isError && (
        <div className="ide-explorer-message">
          <p className="form-error">{errorMessage(query.error)}</p>
          <button type="button" className="button button-sm" onClick={() => void query.refetch()}>
            Réessayer
          </button>
        </div>
      )}
      {query.data && mediaItems.length === 0 && (
        <p className="ide-explorer-message muted">
          {q || unusedOnly ? "Aucun média ne correspond à ces critères." : "Aucun média pour le moment."}
        </p>
      )}
      {mediaItems.length > 0 && (
        <ul className="ide-media-list">
          {mediaItems.map((media) => (
            <li key={media.id} className={`ide-media-card${media.usageCount === 0 ? " is-unused" : ""}`}>
              <button
                type="button"
                className="ide-media-thumb"
                title="Prévisualiser"
                aria-label={`Prévisualiser ${media.name}`}
                onClick={() => setPreviewMedia(media)}
              >
                <img src={media.thumbUrl ?? media.url} alt="" loading="lazy" />
              </button>
              <div className="ide-media-info">
                <p className="ide-media-name" title={media.name}>
                  {media.name}
                  {media.usageCount === 0 && <span className="badge badge-muted">Non utilisé</span>}
                </p>
                <p className="small muted">
                  {media.width && media.height ? `${media.width}×${media.height} · ` : ""}
                  {formatBytes(media.sizeBytes)} · utilisé {media.usageCount}×
                </p>
                <div className="ide-media-card-actions">
                  <button
                    type="button"
                    className="button button-sm"
                    disabled={!canInsert}
                    title={canInsert ? "Insérer dans le document actif" : "Ouvrez une page ou un article"}
                    onClick={() => {
                      onInsert(mediaMarkdown(media));
                      notify(`Média « ${media.name} » inséré.`, "success");
                    }}
                  >
                    Insérer
                  </button>
                  <button
                    type="button"
                    className="ide-icon-button"
                    title="Prévisualiser"
                    aria-label="Prévisualiser"
                    onClick={() => setPreviewMedia(media)}
                  >
                    <EyeIcon width={13} height={13} />
                  </button>
                  <button
                    type="button"
                    className="ide-icon-button"
                    title="Modifier nom, alt, légende"
                    aria-label="Modifier"
                    onClick={() => setEditMedia(media)}
                  >
                    <PencilIcon width={13} height={13} />
                  </button>
                  <button
                    type="button"
                    className="ide-icon-button"
                    title="Utilisations"
                    aria-label="Utilisations"
                    onClick={() => setUsageMedia(media)}
                  >
                    <CheckIcon width={13} height={13} />
                  </button>
                  <button
                    type="button"
                    className="ide-icon-button"
                    title={replacingId === media.id ? "Remplacement en cours…" : "Remplacer le fichier"}
                    aria-label="Remplacer"
                    disabled={replacingId === media.id || removingId === media.id}
                    onClick={() => triggerReplace(media)}
                  >
                    {replacingId === media.id ? (
                      <span className="spinner spinner-xs" aria-hidden="true" />
                    ) : (
                      <ImageIcon width={13} height={13} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="ide-icon-button ide-icon-danger"
                    title={
                      media.usageCount > 0
                        ? "Média référencé : suppression impossible"
                        : removingId === media.id
                          ? "Suppression en cours…"
                          : "Supprimer"
                    }
                    aria-label="Supprimer"
                    disabled={media.usageCount > 0 || removingId === media.id || replacingId === media.id}
                    onClick={() => void remove(media)}
                  >
                    {removingId === media.id ? (
                      <span className="spinner spinner-xs" aria-hidden="true" />
                    ) : (
                      <TrashIcon width={13} height={13} />
                    )}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <button
          type="button"
          className="button button-sm"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage
            ? "Chargement…"
            : `Charger plus (${totalMedia - mediaItems.length} restant(s))`}
        </button>
      )}

      <input
        ref={replaceInputFor}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        aria-label="Remplacer le fichier du média"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          const id = replaceTarget.current;
          replaceTarget.current = null;
          if (file && id) void handleReplaceFile(file, id);
        }}
      />

      <IdeMediaUploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onDone={async (media) => {
          cacheUploadedMedia(queryClient, media);
          await refresh();
          setUploadOpen(false);
          notify("Média importé.", "success");
        }}
        onDuplicate={(details, attempted) => {
          setUploadOpen(false);
          setDuplicate({ details, attempted });
        }}
      />

      <IdeDuplicateDialog
        duplicate={duplicate}
        onClose={() => setDuplicate(null)}
        onInsert={(markdown) => {
          if (canInsert) onInsert(markdown);
        }}
        onDone={async () => {
          await refresh();
          setDuplicate(null);
        }}
      />

      {previewMedia && (
        <IdeMediaPreviewModal
          media={previewMedia}
          canInsert={canInsert}
          onClose={() => setPreviewMedia(null)}
          onInsert={() => {
            onInsert(mediaMarkdown(previewMedia));
            notify(`Média « ${previewMedia.name} » inséré.`, "success");
            setPreviewMedia(null);
          }}
          onEdit={() => {
            setEditMedia(previewMedia);
            setPreviewMedia(null);
          }}
          onUsage={() => {
            setUsageMedia(previewMedia);
            setPreviewMedia(null);
          }}
        />
      )}

      {editMedia && (
        <IdeMediaEditModal
          media={editMedia}
          onClose={() => setEditMedia(null)}
          onSaved={async (updated) => {
            await refresh();
            notify("Média mis à jour.", "success");
            setEditMedia(null);
            setPreviewMedia((current) => (current && current.id === updated.id ? updated : current));
          }}
        />
      )}

      {usageMedia && (
        <IdeMediaUsageModal media={usageMedia} onClose={() => setUsageMedia(null)} />
      )}

      {cleanupOpen && (
        <IdeMediaCleanupModal
          onClose={() => setCleanupOpen(false)}
          onDone={async (report) => {
            await refresh();
            setCleanupOpen(false);
            notify(
              `${report.deleted} média(s) orphelin(s) supprimé(s)${
                report.skipped > 0 ? `, ${report.skipped} ignoré(s) (encore référencé ou trop récent)` : ""
              }.`,
              "success",
            );
          }}
        />
      )}
    </div>
  );
}

function IdeMediaUploadModal({
  open,
  onClose,
  onDone,
  onDuplicate,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (media: AdminMediaItem) => Promise<void>;
  onDuplicate: (details: DuplicateDetails, attempted: { name: string; altText: string; caption: string }) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [altText, setAltText] = useState("");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const reset = () => {
    setFile(null);
    setName("");
    setAltText("");
    setCaption("");
    setError(null);
  };

  const submit = async (event: FormEvent) => {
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
      reset();
      await onDone(response.media);
    } catch (err) {
      if (err instanceof ApiError && err.code === "duplicate_media") {
        const details = err.details as DuplicateDetails;
        onDuplicate(details, { name: name.trim(), altText: altText.trim(), caption: caption.trim() });
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal open={open} title="Importer un média" onClose={onClose}>
      <form
        className="form"
        onSubmit={(event) => void submit(event)}
      >
        <label className="field">
          <span>Fichier image (JPEG, PNG, WebP · 5 Mo max)</span>
          <input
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
            Les doublons exacts (empreinte SHA-256) sont détectés avant l'import et le média existant
            est proposé à la réutilisation.
          </span>
        </label>
        <label className="field">
          <span>Nom (facultatif)</span>
          <input type="text" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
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
          <span>Légende (facultatif)</span>
          <input
            type="text"
            value={caption}
            onChange={(event) => setCaption(event.target.value)}
            maxLength={500}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={pending}>
            Annuler
          </button>
          <button type="submit" className="button button-primary" disabled={pending}>
            {pending ? "Import en cours…" : "Importer"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function IdeDuplicateDialog({
  duplicate,
  onClose,
  onInsert,
  onDone,
}: {
  duplicate: { details: DuplicateDetails; attempted: { name: string; altText: string; caption: string } } | null;
  onClose: () => void;
  onInsert: (markdown: string) => void;
  onDone: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [name, setName] = useState("");
  const [altText, setAltText] = useState("");
  const [caption, setCaption] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const details = duplicate?.details;
  const attempted = duplicate?.attempted;

  // Synchronise les champs lorsque le doublon change.
  const [seenId, setSeenId] = useState<string | null>(null);
  if (duplicate && details && seenId !== details.mediaId) {
    setSeenId(details.mediaId);
    setName(attempted?.name || details.name);
    setAltText(attempted?.altText || details.altText || "");
    setCaption(attempted?.caption || details.caption || "");
    setError(null);
  }
  if (!duplicate && seenId !== null) {
    setSeenId(null);
  }

  if (!duplicate || !details) return null;
  const existingUrl = details.url ?? `/api/media/${details.mediaId}`;
  const existing = {
    id: details.mediaId,
    name: details.name,
    altText: details.altText,
    caption: details.caption,
    url: existingUrl,
  };

  const changed =
    name.trim() !== details.name ||
    (altText.trim() || null) !== (details.altText ?? null) ||
    (caption.trim() || null) !== (details.caption ?? null);

  const reuseAsIs = async () => {
    onInsert(mediaMarkdown(existing));
    await onDone();
    notify(`Média existant « ${details.name} » réutilisé (aucun nouvel objet stocké).`, "success");
  };

  const updateAndReuse = async () => {
    setPending(true);
    setError(null);
    try {
      const response = await apiPatch<{ media: AdminMediaItem }>(`/admin/media/${details.mediaId}`, {
        name: name.trim() || details.name,
        altText: altText.trim() || null,
        caption: caption.trim() || null,
      });
      onInsert(mediaMarkdown(response.media));
      await onDone();
      notify("Métadonnées du média existant mises à jour et média réutilisé.", "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal
      open
      title="Doublon détecté — média déjà présent"
      onClose={() => {
        setError(null);
        onClose();
      }}
      wide
    >
      <div className="form ide-duplicate">
        <div className="ide-duplicate-preview">
          <img src={existingUrl} alt={details.altText ?? details.name} />
          <div>
            <p>
              Ce fichier a la même empreinte SHA-256 que le média existant{" "}
              <strong>« {details.name} »</strong>. Aucun nouvel objet ne sera stocké : réutilisez-le
              dans vos contenus.
            </p>
            <p className="small muted">
              Média existant : {details.mime ?? "image"} · {details.altText ? `alt : ${details.altText}` : "sans alt"}
              {details.caption ? ` · légende : ${details.caption}` : ""}
            </p>
          </div>
        </div>
        <div className="ide-duplicate-fields">
          <p className="small">
            Vous pouvez réutiliser le média tel quel, ou appliquer des métadonnées différentes (nom,
            texte alternatif, légende) au média existant avant de l'insérer. Les contenus qui le
            référencent déjà partagent les mêmes métadonnées.
          </p>
          <label className="field">
            <span>Nom du média existant</span>
            <input type="text" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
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
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={pending}>
            Annuler
          </button>
          <button type="button" className="button" onClick={() => void reuseAsIs()} disabled={pending}>
            Réutiliser tel quel
          </button>
          <button
            type="button"
            className="button button-primary"
            disabled={pending || !changed || !name.trim()}
            title={!changed ? "Modifiez un champ pour mettre à jour les métadonnées" : undefined}
            onClick={() => void updateAndReuse()}
          >
            {pending ? "Mise à jour…" : "Mettre à jour et réutiliser"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function IdeMediaPreviewModal({
  media,
  canInsert,
  onClose,
  onInsert,
  onEdit,
  onUsage,
}: {
  media: AdminMediaItem;
  canInsert: boolean;
  onClose: () => void;
  onInsert: () => void;
  onEdit: () => void;
  onUsage: () => void;
}) {
  return (
    <Modal open title={`Média — ${media.name}`} onClose={onClose} wide>
      <div className="ide-media-preview">
        <div className="ide-media-preview-image">
          <img src={media.url} alt={media.altText ?? media.name} />
        </div>
        <div className="ide-media-preview-meta">
          <p>
            <strong>{media.name}</strong>{" "}
            {media.usageCount === 0 && <span className="badge badge-muted">Non utilisé</span>}
          </p>
          <p className="small muted">
            {media.mime}
            {media.width && media.height ? ` · ${media.width}×${media.height}` : ""} ·{" "}
            {formatBytes(media.sizeBytes)} · {formatDateTime(media.createdAt)}
          </p>
          {media.originalName && <p className="small muted">Fichier d'origine : {media.originalName}</p>}
          <p className="small">{media.altText ? `Texte alternatif : ${media.altText}` : "Sans texte alternatif"}</p>
          {media.caption && <p className="small muted">Légende : {media.caption}</p>}
          <p className="small muted">
            Utilisé dans {media.usageCount} contenu(s)
            {media.uploadedByUsername ? ` · par @${media.uploadedByUsername}` : ""}
          </p>
          <p className="small muted break-all">{media.url}</p>
          <div className="button-row">
            <button type="button" className="button button-primary button-sm" disabled={!canInsert} onClick={onInsert}>
              Insérer dans le document actif
            </button>
            <button type="button" className="button button-sm" onClick={onEdit}>
              Modifier les métadonnées
            </button>
            <button type="button" className="button button-ghost button-sm" onClick={onUsage}>
              Utilisations ({media.usageCount})
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function IdeMediaEditModal({
  media,
  onClose,
  onSaved,
}: {
  media: AdminMediaItem;
  onClose: () => void;
  onSaved: (media: AdminMediaItem) => Promise<void>;
}) {
  const [name, setName] = useState(media.name);
  const [altText, setAltText] = useState(media.altText ?? "");
  const [caption, setCaption] = useState(media.caption ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Le nom est obligatoire.");
      return;
    }
    setPending(true);
    try {
      const response = await apiPatch<{ media: AdminMediaItem }>(`/admin/media/${media.id}`, {
        name: name.trim(),
        altText: altText.trim() || null,
        caption: caption.trim() || null,
      });
      await onSaved(response.media);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal open title={`Modifier — ${media.name}`} onClose={onClose}>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <label className="field">
          <span>Nom</span>
          <input type="text" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required />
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
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={onClose} disabled={pending}>
            Annuler
          </button>
          <button type="submit" className="button button-primary" disabled={pending}>
            {pending ? "Enregistrement en cours…" : "Enregistrer"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function IdeMediaUsageModal({
  media,
  onClose,
}: {
  media: AdminMediaItem;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ["admin-media-usage", media.id],
    queryFn: () => apiGet<{ usage: MediaUsageItem[] }>(`/admin/media/${media.id}/usage`),
  });
  return (
    <Modal open title={`Utilisations — ${media.name}`} onClose={onClose} wide>
      {query.isLoading && <p>Chargement…</p>}
      {query.isError && <p className="form-error">{errorMessage(query.error)}</p>}
      {query.data && query.data.usage.length === 0 && (
        <p className="muted">Ce média n'est référencé dans aucun contenu.</p>
      )}
      {query.data && query.data.usage.length > 0 && (
        <ul className="ide-usage-list">
          {query.data.usage.map((item) => (
            <li key={`${item.type}:${item.id}`}>
              <div>
                <strong>{item.title}</strong>
                <p className="small muted">
                  {item.type === "page" ? "Page" : "Article"} · {item.context} ·{" "}
                  {item.status === "published" ? "publié" : "brouillon"}
                </p>
              </div>
              <span className="small muted break-all">{item.url}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}


interface CleanupReport {
  deleted: number;
  skipped: number;
  deletedIds: string[];
}

function IdeMediaCleanupModal({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (report: CleanupReport) => Promise<void>;
}) {
  const [minAgeInput, setMinAgeInput] = useState("7");
  const [minAgeDays, setMinAgeDays] = useState(7);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmText, setConfirmText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const query = useQuery({
    queryKey: ["admin-media-orphans", minAgeDays],
    queryFn: () =>
      apiGet<{ media: AdminMediaItem[]; minAgeDays: number }>("/admin/media/orphans", {
        minAgeDays: String(minAgeDays),
      }),
  });

  const orphans = query.data?.media ?? [];
  const allSelected = orphans.length > 0 && orphans.every((item) => selected.has(item.id));

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(orphans.map((item) => item.id)));
  };

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyAgeFilter = () => {
    const value = Number.parseInt(minAgeInput, 10);
    if (!Number.isFinite(value) || value < 0 || value > 3650) {
      setError("Âge minimal invalide (0 à 3650 jours).");
      return;
    }
    setError(null);
    setSelected(new Set());
    setMinAgeDays(value);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (selected.size === 0) {
      setError("Sélectionnez au moins un média orphelin.");
      return;
    }
    if (confirmText !== "SUPPRIMER") {
      setError("Saisissez SUPPRIMER pour confirmer la suppression définitive.");
      return;
    }
    setPending(true);
    try {
      const report = await apiPost<CleanupReport>("/admin/media/cleanup", {
        mediaIds: [...selected],
        confirm: "SUPPRIMER",
        minAgeDays,
      });
      await onDone(report);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal open title="Nettoyage contrôlé des médias orphelins" onClose={onClose} wide>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <p className="small">
          Un média orphelin n'est référencé dans aucune page ni aucun article. Le serveur vérifie à
          nouveau l'absence de référence au moment de la suppression ; les médias devenus
          référencés sont ignorés. L'opération est tracée dans le journal d'audit.
        </p>
        <div className="ide-media-cleanup-age">
          <label className="field">
            <span>Âge minimal (jours)</span>
            <input
              type="number"
              min={0}
              max={3650}
              value={minAgeInput}
              onChange={(event) => setMinAgeInput(event.target.value)}
            />
          </label>
          <button type="button" className="button button-sm" onClick={applyAgeFilter}>
            Filtrer
          </button>
        </div>
        {query.isLoading && <p className="small muted">Recherche des orphelins…</p>}
        {query.isError && <p className="form-error">{errorMessage(query.error)}</p>}
        {query.data && orphans.length === 0 && (
          <p className="small muted">
            Aucun média orphelin de plus de {minAgeDays} jour(s).
          </p>
        )}
        {orphans.length > 0 && (
          <>
            <label className="checkbox-label">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} />
              Tout sélectionner ({orphans.length})
            </label>
            <ul className="ide-media-cleanup-list">
              {orphans.map((media) => (
                <li key={media.id}>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={selected.has(media.id)}
                      onChange={() => toggle(media.id)}
                    />
                    <img src={media.thumbUrl ?? media.url} alt="" loading="lazy" />
                    <span>
                      <strong>{media.name}</strong>
                      <span className="small muted">
                        {" "}
                        · {formatBytes(media.sizeBytes)} · {formatDateTime(media.createdAt)}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
        <label className="field">
          <span>
            Confirmation : saisissez <strong>SUPPRIMER</strong> pour supprimer définitivement{" "}
            {selected.size} média(s)
          </span>
          <input
            type="text"
            value={confirmText}
            onChange={(event) => setConfirmText(event.target.value)}
            autoComplete="off"
            disabled={pending}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>
            Annuler
          </button>
          <button
            type="submit"
            className="button button-danger"
            disabled={pending || selected.size === 0 || confirmText !== "SUPPRIMER"}
          >
            {pending ? "Suppression en cours…" : `Supprimer ${selected.size} média(s)`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
