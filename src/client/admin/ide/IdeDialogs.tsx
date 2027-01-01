import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { IdeTreePayload } from "@shared/types";
import { apiPost, errorMessage } from "../../lib/api";
import { Modal } from "../../components/ui";
import {
  chapterOptions,
  documentationOptions,
  findArticle,
  findChapter,
  findDocumentation,
  findPage,
  findTechnology,
  technologyOptions,
  type IdeKind,
} from "./ideModel";

const KIND_LABELS: Record<IdeKind, string> = {
  technology: "technologie",
  documentation: "documentation",
  chapter: "chapitre",
  page: "page",
  article: "article",
};

function countDescendants(tree: IdeTreePayload, kind: IdeKind, id: string): number {
  if (kind === "technology") {
    const tech = findTechnology(tree, id);
    if (!tech) return 0;
    let count = 0;
    for (const doc of tech.documentations) {
      count += 1;
      for (const chapter of doc.chapters) {
        count += 1;
        count += chapter.pages.length;
      }
    }
    return count;
  }
  if (kind === "documentation") {
    const found = findDocumentation(tree, id);
    if (!found) return 0;
    let count = 0;
    for (const chapter of found.doc.chapters) {
      count += 1;
      count += chapter.pages.length;
    }
    return count;
  }
  if (kind === "chapter") {
    const found = findChapter(tree, id);
    return found?.chapter.pages.length ?? 0;
  }
  return 0;
}

export function IdeCreateDialog({
  open,
  kind,
  tree,
  defaultParentId,
  onClose,
  onCreated,
  onTreeDirty,
}: {
  open: boolean;
  kind: IdeKind | null;
  tree: IdeTreePayload | undefined;
  defaultParentId?: string;
  onClose: () => void;
  onCreated: (kind: IdeKind, id: string) => void;
  onTreeDirty: () => void;
}) {
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [parentId, setParentId] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open || !kind) return;
    setTitle("");
    setSlug("");
    setError(null);
    setPending(false);
    setContentMd("");
    if (!tree) {
      setParentId("");
      return;
    }
    if (kind === "documentation") {
      setParentId(defaultParentId && findTechnology(tree, defaultParentId) ? defaultParentId : tree.technologies[0]?.id ?? "");
    } else if (kind === "chapter") {
      const options = documentationOptions(tree);
      const fromPageOrChapter = defaultParentId;
      let selected = "";
      if (fromPageOrChapter) {
        const direct = findDocumentation(tree, fromPageOrChapter);
        if (direct) selected = direct.doc.id;
        else {
          const chapter = findChapter(tree, fromPageOrChapter);
          if (chapter) selected = chapter.doc.id;
        }
      }
      setParentId(selected || options[0]?.id || "");
    } else if (kind === "page") {
      const options = chapterOptions(tree);
      let selected = "";
      if (defaultParentId) {
        const direct = findChapter(tree, defaultParentId);
        if (direct) selected = direct.chapter.id;
        else {
          const doc = findDocumentation(tree, defaultParentId);
          if (doc) selected = doc.doc.chapters[0]?.id ?? "";
        }
      }
      setParentId(selected || options[0]?.id || "");
    } else {
      setParentId("");
    }
  }, [open, kind, tree, defaultParentId]);

  if (!kind) return null;
  const label = KIND_LABELS[kind];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError("Le titre est obligatoire.");
      return;
    }
    if ((kind === "documentation" || kind === "chapter" || kind === "page") && !parentId) {
      setError("Choisissez un parent pour ce contenu.");
      return;
    }
    setPending(true);
    try {
      const body: Record<string, unknown> = {};
      if (kind === "technology") {
        body.name = title.trim();
      } else {
        body.title = title.trim();
      }
      if (slug.trim()) body.slug = slug.trim();
      if (kind === "documentation") body.technologyId = parentId;
      if (kind === "page") body.contentMd = contentMd;
      let id = "";
      if (kind === "technology") {
        const response = await apiPost<{ id: string }>("/admin/technologies", body);
        id = response.id;
      } else if (kind === "documentation") {
        const response = await apiPost<{ id: string }>("/admin/documentations", body);
        id = response.id;
      } else if (kind === "chapter") {
        const response = await apiPost<{ id: string }>(`/admin/documentations/${parentId}/chapters`, body);
        id = response.id;
      } else if (kind === "page") {
        const response = await apiPost<{ page: { id: string } }>(`/admin/chapters/${parentId}/pages`, body);
        id = response.page.id;
      } else {
        const response = await apiPost<{ article: { id: string } }>("/admin/articles", body);
        id = response.article.id;
      }
      onTreeDirty();
      onCreated(kind, id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const parentOptions = useMemo(() => {
    if (!tree) return [];
    if (kind === "documentation") return technologyOptions(tree);
    if (kind === "chapter") return documentationOptions(tree);
    if (kind === "page") return chapterOptions(tree);
    return [];
  }, [kind, tree]);

  return (
    <Modal open={open} title={`Nouvelle ${label}`} onClose={onClose}>
      <form className="form" onSubmit={(event) => void submit(event)}>
        {kind !== "technology" && kind !== "article" && (
          <label className="field">
            <span>
              {kind === "documentation" ? "Technologie" : kind === "chapter" ? "Documentation" : "Chapitre"}
            </span>
            <select value={parentId} onChange={(event) => setParentId(event.target.value)} required>
              <option value="">— Sélectionner —</option>
              {parentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>{kind === "technology" ? "Nom" : "Titre"}</span>
          <input
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={160}
            required
            autoFocus
            placeholder={kind === "page" ? "Nouvelle page" : kind === "article" ? "Nouvel article" : ""}
          />
        </label>
        <label className="field">
          <span>Slug (facultatif, généré depuis le titre)</span>
          <input
            type="text"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            maxLength={100}
            placeholder="minuscules-avec-tirets"
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
          />
        </label>
        {kind === "page" && (
          <label className="field">
            <span>Contenu Markdown initial (facultatif)</span>
            <textarea
              rows={5}
              value={contentMd}
              onChange={(event) => setContentMd(event.target.value)}
              placeholder="# Titre&#10;&#10;Contenu…"
            />
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="button button-primary" disabled={pending}>
            {pending ? "Création…" : "Créer"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function IdeRenameDialog({
  open,
  kind,
  initialTitle,
  initialSlug,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  kind: IdeKind | null;
  initialTitle: string;
  initialSlug: string;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (title: string, slug: string) => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [slug, setSlug] = useState(initialSlug);

  useEffect(() => {
    if (open) {
      setTitle(initialTitle);
      setSlug(initialSlug);
    }
  }, [open, initialTitle, initialSlug]);

  if (!kind) return null;
  const isTech = kind === "technology";
  return (
    <Modal open={open} title={`Renommer — ${KIND_LABELS[kind]}`} onClose={onClose}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(title.trim(), slug.trim());
        }}
      >
        <label className="field">
          <span>{isTech ? "Nom" : "Titre"}</span>
          <input
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={160}
            required
            autoFocus
          />
        </label>
        <label className="field">
          <span>Slug</span>
          <input
            type="text"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            maxLength={100}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            required
          />
          <span className="hint">
            Modifier le slug change l'URL publique du contenu. Les anciennes URL ne sont pas
            redirigées automatiquement.
          </span>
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
          <button type="submit" className="button button-primary" disabled={pending || !title.trim()}>
            {pending ? "Enregistrement…" : "Renommer"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function IdeMoveDialog({
  open,
  kind,
  tree,
  currentParentId,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  kind: IdeKind | null;
  tree: IdeTreePayload | undefined;
  currentParentId: string;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (parentId: string) => void;
}) {
  const [target, setTarget] = useState(currentParentId);
  useEffect(() => {
    if (open) setTarget(currentParentId);
  }, [open, currentParentId]);
  const options = useMemo(() => {
    if (!tree) return [];
    if (kind === "page") return chapterOptions(tree);
    if (kind === "chapter") return documentationOptions(tree);
    if (kind === "documentation") return technologyOptions(tree);
    return [];
  }, [kind, tree]);
  if (!kind || !tree) return null;
  const label =
    kind === "page" ? "chapitre" : kind === "chapter" ? "documentation" : "technologie";
  return (
    <Modal open={open} title={`Déplacer — ${KIND_LABELS[kind]}`} onClose={onClose}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          if (target) onSubmit(target);
        }}
      >
        <label className="field">
          <span>Nouveau {label}</span>
          <select value={target} onChange={(event) => setTarget(event.target.value)}>
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
                {option.id === currentParentId ? " (actuel)" : ""}
              </option>
            ))}
          </select>
          <span className="hint">
            {kind === "page"
              ? "Le contenu, les médias référencés et l'historique de la page sont conservés."
              : kind === "chapter"
                ? "Les pages du chapitre sont déplacées avec lui."
                : "Les chapitres et pages de la documentation sont déplacés avec elle."}
          </span>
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
            className="button button-primary"
            disabled={pending || !target || target === currentParentId}
          >
            {pending ? "Déplacement…" : "Déplacer"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function IdeDeleteDialog({
  open,
  kind,
  title,
  tree,
  id,
  unsavedCount = 0,
  pending,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  kind: IdeKind | null;
  title: string;
  tree: IdeTreePayload | undefined;
  id: string;
  unsavedCount?: number;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!kind) return null;
  const descendants = tree ? countDescendants(tree, kind, id) : 0;
  let detail = "";
  if (kind === "technology") {
    const tech = tree ? findTechnology(tree, id) : null;
    detail = tech
      ? `${tech.documentations.length} documentation(s) et ${Math.max(0, descendants - tech.documentations.length)} chapitre(s)/page(s)`
      : "";
  } else if (kind === "documentation") {
    const found = tree ? findDocumentation(tree, id) : null;
    detail = found
      ? `${found.doc.chapters.length} chapitre(s) et ${descendants - found.doc.chapters.length} page(s)`
      : "";
  } else if (kind === "chapter") {
    detail = `${descendants} page(s)`;
  } else if (kind === "page") {
    detail = "son historique de versions, son avancement et ses commentaires";
  } else {
    const article = tree ? findArticle(tree, id) : null;
    detail = article ? "son historique, ses commentaires et son avancement" : "";
  }
  return (
    <Modal open={open} title={`Supprimer — ${KIND_LABELS[kind]}`} onClose={onClose}>
      <div className="form">
        <p>
          Supprimer définitivement {KIND_LABELS[kind]} <strong>« {title} »</strong> ?
        </p>
        {descendants > 0 && (
          <p className="form-error">
            Cette suppression entraîne aussi la suppression de {detail}. Les médias référencés ne
            sont pas supprimés de la médiathèque.
          </p>
        )}
        {descendants === 0 && detail && <p className="muted">Seront également supprimés : {detail}.</p>}
        {unsavedCount > 0 && (
          <p className="form-error">
            {unsavedCount} onglet(s) ouvert(s) sur cet élément contiennent des modifications non
            enregistrées qui seront perdues.
          </p>
        )}
        <p className="muted">Cette action est irréversible.</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="button button-danger" disabled={pending} onClick={onConfirm}>
            {pending ? "Suppression…" : "Supprimer définitivement"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function IdeQuickOpen({
  open,
  items,
  onClose,
  onSelect,
}: {
  open: boolean;
  items: Array<{ kind: IdeKind; id: string; title: string; path: string; status?: string }>;
  onClose: () => void;
  onSelect: (kind: IdeKind, id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
    }
  }, [open]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter((item) => `${item.title} ${item.path} ${item.kind}`.toLowerCase().includes(q))
      : items;
    return list.slice(0, 60);
  }, [items, query]);
  useEffect(() => {
    setIndex(0);
  }, [query]);
  if (!open) return null;
  return (
    <Modal open={open} title="Ouverture rapide" onClose={onClose} wide>
      <div className="ide-quickopen">
        <input
          type="search"
          className="ide-quickopen-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setIndex((current) => Math.min(filtered.length - 1, current + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setIndex((current) => Math.max(0, current - 1));
            } else if (event.key === "Enter") {
              event.preventDefault();
              const item = filtered[index];
              if (item) onSelect(item.kind, item.id);
            }
          }}
          placeholder="Rechercher une page, un chapitre, une documentation, un article…"
          aria-label="Rechercher un document"
          autoFocus
        />
        <ul className="ide-quickopen-list" role="listbox">
          {filtered.length === 0 && <li className="ide-explorer-message muted">Aucun résultat.</li>}
          {filtered.map((item, itemIndex) => (
            <li key={`${item.kind}:${item.id}`}>
              <button
                type="button"
                className={`ide-quickopen-item${itemIndex === index ? " is-active" : ""}`}
                onMouseEnter={() => setIndex(itemIndex)}
                onClick={() => onSelect(item.kind, item.id)}
              >
                <span className="ide-quickopen-kind">{KIND_LABELS[item.kind]}</span>
                <span className="ide-quickopen-title">{item.title}</span>
                <span className="ide-quickopen-path">{item.path}</span>
                {item.status && item.status !== "published" && (
                  <span className="badge badge-muted">{item.status === "draft" ? "brouillon" : item.status}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <p className="small muted ide-quickopen-help">↑ ↓ naviguer · Entrée ouvrir · Échap fermer</p>
      </div>
    </Modal>
  );
}

export function IdeShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const shortcuts: Array<[string, string]> = [
    ["Ctrl/Cmd + S", "Enregistrer l'onglet actif (publication, métadonnées, contenu)"],
    ["Ctrl/Cmd + P", "Ouverture rapide d'un document"],
    ["Ctrl/Cmd + W", "Fermer l'onglet actif"],
    ["F2", "Renommer l'élément sélectionné dans l'explorateur"],
    ["Ctrl/Cmd + B", "Afficher / masquer l'explorateur"],
    ["Ctrl/Cmd + J", "Afficher / masquer le panneau contextuel"],
    ["Tous onglets", "Sauvegarde automatique des onglets modifiés après 1,4 s d'inactivité"],
    ["Flèches / Début / Fin", "Naviguer entre les onglets et l'arborescence au clavier"],
    ["Échap", "Fermer la boîte de dialogue en cours"],
  ];
  return (
    <Modal open={open} title="Raccourcis clavier" onClose={onClose}>
      <table className="ide-shortcuts">
        <tbody>
          {shortcuts.map(([keys, description]) => (
            <tr key={keys}>
              <th>
                <kbd>{keys}</kbd>
              </th>
              <td>{description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

export { findPage, errorMessage };
