import { useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AdminMediaItem, TocItem } from "@shared/types";
import { apiGet, apiPost, errorMessage } from "../lib/api";
import { formatBytes } from "../lib/format";
import { Modal } from "./ui";

export function MarkdownEditor({
  value,
  onChange,
  textareaRef,
  label = "Contenu Markdown",
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  label?: string;
  id: string;
}) {
  const [preview, setPreview] = useState<{ html: string; toc: TocItem[] } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);

  const runPreview = async () => {
    setPreviewError(null);
    setPreviewing(true);
    try {
      const response = await apiPost<{ html: string; toc: TocItem[] }>("/admin/markdown/preview", {
        markdown: value,
      });
      setPreview(response);
    } catch (err) {
      setPreviewError(errorMessage(err));
    } finally {
      setPreviewing(false);
    }
  };

  const insertAtCursor = (snippet: string) => {
    const textarea = textareaRef?.current;
    if (!textarea) {
      onChange(`${value}${value.endsWith("\n") || value.length === 0 ? "" : "\n"}\n${snippet}\n`);
      return;
    }
    const start = textarea.selectionStart ?? value.length;
    const end = textarea.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${snippet}${value.slice(end)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      textarea.focus();
      const position = start + snippet.length;
      textarea.setSelectionRange(position, position);
    });
  };

  return (
    <div className="markdown-editor">
      <div className="editor-toolbar">
        <label htmlFor={id} className="editor-label">
          {label}
        </label>
        <div className="button-row">
          <button type="button" className="button button-sm" onClick={() => setMediaOpen(true)}>
            Insérer un média
          </button>
          <button type="button" className="button button-sm" onClick={() => void runPreview()} disabled={previewing}>
            {previewing ? "Aperçu…" : "Aperçu serveur"}
          </button>
          {preview && (
            <button type="button" className="button button-ghost button-sm" onClick={() => setPreview(null)}>
              Fermer l'aperçu
            </button>
          )}
        </div>
      </div>
      <textarea
        id={id}
        ref={textareaRef}
        className="editor-textarea"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={22}
        spellCheck={false}
        maxLength={300000}
      />
      <p className="small muted editor-help">
        {value.length} caractères · Le HTML brut est échappé par sécurité (utilisez le Markdown). Les
        images doivent être des médias internes insérés depuis la médiathèque, ou des URL https.
      </p>
      {previewError && (
        <p className="form-error" role="alert">
          {previewError}
        </p>
      )}
      {preview && (
        <div className="editor-preview">
          <p className="eyebrow">Aperçu rendu côté serveur</p>
          <div className="markdown" dangerouslySetInnerHTML={{ __html: preview.html }} />
          {preview.toc.length > 0 && (
            <p className="small muted">
              Sommaire : {preview.toc.map((item) => item.text).join(" · ")}
            </p>
          )}
        </div>
      )}
      <MediaPickerModal
        open={mediaOpen}
        onClose={() => setMediaOpen(false)}
        onSelect={(media) => {
          const alt = media.altText ?? "";
          insertAtCursor(`![${alt}](${media.url})`);
          setMediaOpen(false);
        }}
      />
    </div>
  );
}

function MediaPickerModal({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (media: AdminMediaItem) => void;
}) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const query = useQuery({
    queryKey: ["admin-media", "picker", q],
    queryFn: () => apiGet<{ media: AdminMediaItem[] }>("/admin/media", { q }),
    enabled: open,
  });

  return (
    <Modal open={open} title="Insérer un média" onClose={onClose} wide>
      <form
        className="toolbar-search media-picker-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          setQ(search.trim());
        }}
      >
        <label htmlFor="media-picker-query" className="sr-only">
          Rechercher un média
        </label>
        <input
          id="media-picker-query"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Rechercher par nom ou texte alternatif…"
        />
        <button type="submit" className="button">
          Rechercher
        </button>
      </form>
      {query.isLoading && <p>Chargement…</p>}
      {query.isError && <p className="form-error">{errorMessage(query.error)}</p>}
      {query.data && query.data.media.length === 0 && (
        <p className="muted">
          {q
            ? "Aucun média ne correspond à cette recherche."
            : "Aucun média. Téléversez-en depuis Administration → Médias."}
        </p>
      )}
      {query.data && query.data.media.length > 0 && (
        <ul className="media-picker">
          {query.data.media.map((media) => (
            <li key={media.id}>
              <button type="button" className="media-picker-item" onClick={() => onSelect(media)}>
                <img src={media.thumbUrl ?? media.url} alt="" loading="lazy" />
                <span className="small">{media.name}</span>
                <span className="small muted">{media.altText ?? media.originalName ?? media.mime}</span>
                <span className="small muted">
                  {media.mime} · {formatBytes(media.sizeBytes)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
