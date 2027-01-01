import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminMediaItem } from "@shared/types";
import { apiDelete, apiGet, apiPatch, apiUpload, errorMessage } from "../lib/api";
import { formatBytes, formatDateTime } from "../lib/format";
import { useToast } from "../lib/toast";
import { EmptyState, ErrorBox, Loading, SectionCard } from "../components/ui";

export function AdminMedia() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const query = useQuery({
    queryKey: ["admin-media"],
    queryFn: () => apiGet<{ media: AdminMediaItem[] }>("/admin/media"),
  });

  const [file, setFile] = useState<File | null>(null);
  const [altText, setAltText] = useState("");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["admin-media"] });

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!file) {
      setError("Choisissez une image (JPEG, PNG ou WebP, 5 Mo max).");
      return;
    }
    setPending(true);
    try {
      const form = new FormData();
      form.append("file", file);
      if (altText.trim()) form.append("altText", altText.trim());
      if (caption.trim()) form.append("caption", caption.trim());
      await apiUpload("/admin/media", form);
      setFile(null);
      setAltText("");
      setCaption("");
      const input = document.getElementById("media-file") as HTMLInputElement | null;
      if (input) input.value = "";
      notify("Média téléversé.", "success");
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const copy = async (media: AdminMediaItem) => {
    const markdown = `![${media.altText ?? ""}](${media.url})`;
    try {
      await navigator.clipboard.writeText(markdown);
      notify("Syntaxe Markdown copiée.", "success");
    } catch {
      window.prompt("Copiez la syntaxe Markdown :", markdown);
    }
  };

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Médias</h1>
        <p className="lead">
          Images utilisées dans les documentations et articles. Bucket privé : les fichiers sont servis
          par le Worker après contrôle d'accès au contenu.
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
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                required
              />
              <span className="hint">Le format réel est vérifié à partir du contenu binaire du fichier.</span>
            </label>
            <label className="field">
              <span>Texte alternatif</span>
              <input type="text" value={altText} onChange={(event) => setAltText(event.target.value)} maxLength={300} placeholder="Description de l'image pour l'accessibilité" />
            </label>
          </div>
          <label className="field">
            <span>Légende (facultatif)</span>
            <input type="text" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={500} />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={pending}>
              {pending ? "Téléversement…" : "Téléverser"}
            </button>
          </div>
        </form>
      </SectionCard>

      <SectionCard title="Médiathèque" id="media-list-title">
        {query.isLoading && <Loading />}
        {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
        {query.data && query.data.media.length === 0 && <EmptyState title="Aucun média téléversé." />}
        {query.data && query.data.media.length > 0 && (
          <ul className="media-grid">
            {query.data.media.map((media) => (
              <MediaCard key={media.id} media={media} onChanged={refresh} onCopy={() => void copy(media)} notify={notify} />
            ))}
          </ul>
        )}
      </SectionCard>
    </>
  );
}

function MediaCard({
  media,
  onChanged,
  onCopy,
  notify,
}: {
  media: AdminMediaItem;
  onChanged: () => void;
  onCopy: () => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
}) {
  const [altText, setAltText] = useState(media.altText ?? "");
  const [caption, setCaption] = useState(media.caption ?? "");
  const [editing, setEditing] = useState(false);

  const save = async () => {
    try {
      await apiPatch(`/admin/media/${media.id}`, { altText: altText.trim() || null, caption: caption.trim() || null });
      notify("Média mis à jour.", "success");
      setEditing(false);
      onChanged();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  const remove = async () => {
    if (!window.confirm("Supprimer ce média ?")) return;
    try {
      await apiDelete(`/admin/media/${media.id}`);
      notify("Média supprimé.", "success");
      onChanged();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  return (
    <li className="card media-card">
      <div className="media-thumb">
        <img src={media.url} alt={media.altText ?? ""} loading="lazy" />
      </div>
      <div className="media-info">
        <p className="small">
          <code>{media.storageKey}</code>
        </p>
        <p className="small muted">
          {media.mime} · {media.width && media.height ? `${media.width}×${media.height} · ` : ""}
          {formatBytes(media.sizeBytes)} · {formatDateTime(media.createdAt)}
        </p>
        <p className="small muted">Utilisé dans {media.usageCount} contenu(s){media.uploadedByUsername ? ` · par @${media.uploadedByUsername}` : ""}</p>
        {editing ? (
          <div className="form">
            <label className="field">
              <span>Texte alternatif</span>
              <input type="text" value={altText} onChange={(event) => setAltText(event.target.value)} maxLength={300} />
            </label>
            <label className="field">
              <span>Légende</span>
              <input type="text" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={500} />
            </label>
            <div className="button-row">
              <button type="button" className="button button-primary button-sm" onClick={() => void save()}>Enregistrer</button>
              <button type="button" className="button button-ghost button-sm" onClick={() => setEditing(false)}>Annuler</button>
            </div>
          </div>
        ) : (
          <>
            <p className="small">{media.altText ? `Alt : ${media.altText}` : <span className="muted">Sans texte alternatif</span>}</p>
            <div className="button-row">
              <button type="button" className="button button-sm" onClick={onCopy}>Copier le Markdown</button>
              <button type="button" className="button button-ghost button-sm" onClick={() => setEditing(true)}>Modifier</button>
              <button type="button" className="button button-danger button-sm" onClick={() => void remove()} disabled={media.usageCount > 0} title={media.usageCount > 0 ? "Média utilisé dans un contenu" : undefined}>
                Supprimer
              </button>
            </div>
          </>
        )}
      </div>
    </li>
  );
}
