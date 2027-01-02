import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCESS_LEVELS, ACCESS_LABELS, type AccessLevel } from "@shared/constants";
import type { AdminDocumentationDetail } from "@shared/types";
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";
import { AccessBadge, ErrorBox, Loading, SectionCard, StatusBadge } from "../components/ui";

export function AdminDocumentation() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const query = useQuery({
    queryKey: ["admin-documentation", id],
    queryFn: () => apiGet<AdminDocumentationDetail>(`/admin/documentations/${id}`),
  });
  const techQuery = useQuery({
    queryKey: ["admin-technologies"],
    queryFn: () => apiGet<{ technologies: Array<{ id: string; name: string }> }>("/admin/technologies"),
  });

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [accessLevel, setAccessLevel] = useState<AccessLevel>("public");
  const [status, setStatus] = useState<"draft" | "published" | "archived">("draft");
  const [sortOrder, setSortOrder] = useState(0);
  const [technologyId, setTechnologyId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [chapterTitle, setChapterTitle] = useState("");
  const [chapterSlug, setChapterSlug] = useState("");
  const [chapterError, setChapterError] = useState<string | null>(null);

  const [newPageChapterId, setNewPageChapterId] = useState("");
  const [pageTitle, setPageTitle] = useState("");
  const [pageSlug, setPageSlug] = useState("");
  const [pageAccess, setPageAccess] = useState<AccessLevel>("public");
  const [pageError, setPageError] = useState<string | null>(null);
  const [savingDoc, setSavingDoc] = useState(false);
  const [addingChapter, setAddingChapter] = useState(false);
  const [addingPage, setAddingPage] = useState(false);

  const doc = query.data?.documentation;

  useEffect(() => {
    if (!doc) return;
    setTitle(doc.title);
    setSlug(doc.slug);
    setDescription(doc.description ?? "");
    setAccessLevel(doc.accessLevel);
    setStatus(doc.status ?? "draft");
    setSortOrder(doc.sortOrder ?? 0);
    setTechnologyId(doc.technologyId);
  }, [doc]);

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  if (!doc) return null;
  const chapters = query.data?.chapters ?? [];

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin-documentation", id] }),
      queryClient.invalidateQueries({ queryKey: ["admin-documentations"] }),
    ]);
  };

  const saveDoc = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSavingDoc(true);
    try {
      await apiPatch(`/admin/documentations/${id}`, {
        technologyId,
        title: title.trim(),
        slug: slug.trim(),
        description: description.trim() || null,
        accessLevel,
        status,
        sortOrder,
      });
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["technologies"] }),
      ]);
      notify("Documentation enregistrée.", "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingDoc(false);
    }
  };

  const addChapter = async (event: FormEvent) => {
    event.preventDefault();
    setChapterError(null);
    setAddingChapter(true);
    try {
      await apiPost(`/admin/documentations/${id}/chapters`, {
        title: chapterTitle.trim(),
        slug: chapterSlug.trim() || undefined,
      });
      setChapterTitle("");
      setChapterSlug("");
      await refresh();
      notify("Chapitre ajouté.", "success");
    } catch (err) {
      setChapterError(errorMessage(err));
    } finally {
      setAddingChapter(false);
    }
  };

  const addPage = async (event: FormEvent) => {
    event.preventDefault();
    setPageError(null);
    if (!newPageChapterId) {
      setPageError("Choisissez un chapitre.");
      return;
    }
    setAddingPage(true);
    try {
      const response = await apiPost<{ page: { id: string } }>(`/admin/chapters/${newPageChapterId}/pages`, {
        title: pageTitle.trim(),
        slug: pageSlug.trim() || undefined,
        accessLevel: pageAccess,
        status: "draft",
      });
      await queryClient.invalidateQueries({ queryKey: ["admin-documentation", id] });
      notify("Page créée en brouillon. Vous pouvez la rédiger.", "success");
      navigate(`/admin/pages/${response.page.id}`);
    } catch (err) {
      setPageError(errorMessage(err));
      setAddingPage(false);
    }
  };

  return (
    <>
      <nav className="breadcrumb" aria-label="Fil d'Ariane">
        <Link to="/admin/technologies">Technologies &amp; docs</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{doc.title}</span>
      </nav>
      <header className="page-header">
        <p className="eyebrow">Documentation · {doc.techName}</p>
        <h1>{doc.title}</h1>
        <p className="muted">
          <AccessBadge level={doc.accessLevel} /> <StatusBadge status={doc.status ?? "draft"} />{" "}
          <Link to={`/docs/${doc.techSlug}/${doc.slug}`}>Voir la page publique</Link>
        </p>
      </header>

      <SectionCard title="Paramètres de la documentation" id="doc-settings-title">
        <form className="form" onSubmit={saveDoc}>
          <div className="form-grid">
            <label className="field">
              <span>Technologie</span>
              <select value={technologyId} onChange={(event) => setTechnologyId(event.target.value)}>
                {(techQuery.data?.technologies ?? []).map((tech) => (
                  <option key={tech.id} value={tech.id}>{tech.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Titre</span>
              <input type="text" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required />
            </label>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Slug</span>
              <input type="text" value={slug} onChange={(event) => setSlug(event.target.value)} maxLength={100} required />
            </label>
            <label className="field">
              <span>Ordre d'affichage</span>
              <input type="number" value={sortOrder} onChange={(event) => setSortOrder(Number(event.target.value))} />
            </label>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Niveau d'accès</span>
              <select value={accessLevel} onChange={(event) => setAccessLevel(event.target.value as AccessLevel)}>
                {ACCESS_LEVELS.map((level) => (
                  <option key={level} value={level}>{ACCESS_LABELS[level]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Statut</span>
              <select value={status} onChange={(event) => setStatus(event.target.value as "draft" | "published" | "archived")}>
                <option value="draft">Brouillon</option>
                <option value="published">Publié</option>
                <option value="archived">Archivé</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>Description</span>
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={2} maxLength={1000} />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={savingDoc}>
              {savingDoc ? "Enregistrement en cours…" : "Enregistrer"}
            </button>
          </div>
        </form>
      </SectionCard>

      <SectionCard title="Ajouter un chapitre" id="new-chapter-title">
        <form className="form" onSubmit={addChapter}>
          <div className="form-grid">
            <label className="field">
              <span>Titre du chapitre</span>
              <input type="text" value={chapterTitle} onChange={(event) => setChapterTitle(event.target.value)} maxLength={160} required />
            </label>
            <label className="field">
              <span>Slug (facultatif)</span>
              <input type="text" value={chapterSlug} onChange={(event) => setChapterSlug(event.target.value)} maxLength={100} />
            </label>
          </div>
          {chapterError && <p className="form-error" role="alert">{chapterError}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-primary button-sm" disabled={addingChapter}>
              {addingChapter ? "Ajout en cours…" : "Ajouter le chapitre"}
            </button>
          </div>
        </form>
      </SectionCard>

      <SectionCard title="Chapitres et pages" id="chapters-title">
        {chapters.length === 0 ? (
          <p className="muted">Aucun chapitre. Ajoutez-en un pour créer des pages.</p>
        ) : (
          <div className="chapters-admin">
            {chapters.map((chapter) => (
              <ChapterAdmin
                key={chapter.id}
                chapter={chapter}
                docSlug={doc.slug}
                techSlug={doc.techSlug ?? ""}
                onChanged={refresh}
                notify={notify}
              />
            ))}
          </div>
        )}
      </SectionCard>

      {chapters.length > 0 && (
        <SectionCard title="Créer une page" id="new-page-title">
          <form className="form" onSubmit={addPage}>
            <div className="form-grid">
              <label className="field">
                <span>Chapitre</span>
                <select value={newPageChapterId} onChange={(event) => setNewPageChapterId(event.target.value)} required>
                  <option value="">— Choisir —</option>
                  {chapters.map((chapter) => (
                    <option key={chapter.id} value={chapter.id}>{chapter.title}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Titre de la page</span>
                <input type="text" value={pageTitle} onChange={(event) => setPageTitle(event.target.value)} maxLength={160} required />
              </label>
            </div>
            <div className="form-grid">
              <label className="field">
                <span>Slug (facultatif)</span>
                <input type="text" value={pageSlug} onChange={(event) => setPageSlug(event.target.value)} maxLength={100} />
              </label>
              <label className="field">
                <span>Niveau d'accès</span>
                <select value={pageAccess} onChange={(event) => setPageAccess(event.target.value as AccessLevel)}>
                  {ACCESS_LEVELS.map((level) => (
                    <option key={level} value={level}>{ACCESS_LABELS[level]}</option>
                  ))}
                </select>
              </label>
            </div>
            {pageError && <p className="form-error" role="alert">{pageError}</p>}
            <div className="form-actions">
              <button type="submit" className="button button-primary" disabled={addingPage}>
                {addingPage ? "Création en cours…" : "Créer la page (brouillon)"}
              </button>
            </div>
          </form>
        </SectionCard>
      )}
    </>
  );
}

function ChapterAdmin({
  chapter,
  docSlug,
  techSlug,
  onChanged,
  notify,
}: {
  chapter: AdminDocumentationDetail["chapters"][number];
  docSlug: string;
  techSlug: string;
  onChanged: () => Promise<void>;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(chapter.title);
  const [slug, setSlug] = useState(chapter.slug);
  const [sortOrder, setSortOrder] = useState(chapter.sortOrder);

  const save = useMutation({
    mutationFn: () => apiPatch(`/admin/chapters/${chapter.id}`, { title: title.trim(), slug: slug.trim(), sortOrder }),
    onSuccess: async () => {
      await onChanged();
      setEditing(false);
      notify("Chapitre mis à jour.", "success");
    },
    onError: (err) => notify(errorMessage(err), "error"),
  });

  const remove = useMutation({
    mutationFn: () => apiDelete(`/admin/chapters/${chapter.id}`),
    onSuccess: async () => {
      await onChanged();
      notify("Chapitre supprimé.", "success");
    },
    onError: (err) => notify(errorMessage(err), "error"),
  });

  const deletePage = useMutation({
    mutationFn: (pageId: string) => apiDelete(`/admin/pages/${pageId}`),
    onSuccess: async () => {
      await onChanged();
      notify("Page supprimée.", "success");
    },
    onError: (err) => notify(errorMessage(err), "error"),
  });

  return (
    <section className="chapter-admin">
      <div className="chapter-admin-header">
        {editing ? (
          <div className="inline-edit">
            <input type="text" value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Titre du chapitre" maxLength={160} />
            <input type="text" value={slug} onChange={(event) => setSlug(event.target.value)} aria-label="Slug du chapitre" maxLength={100} />
            <input type="number" value={sortOrder} onChange={(event) => setSortOrder(Number(event.target.value))} aria-label="Ordre du chapitre" className="input-narrow" />
            <div className="button-row">
              <button type="button" className="button button-primary button-sm" onClick={() => save.mutate()} disabled={save.isPending}>
                {save.isPending ? "Enregistrement…" : "Enregistrer"}
              </button>
              <button type="button" className="button button-ghost button-sm" onClick={() => setEditing(false)} disabled={save.isPending}>Annuler</button>
            </div>
          </div>
        ) : (
          <>
            <h3>{chapter.title}</h3>
            <div className="button-row">
              <span className="muted small">slug : <code>{chapter.slug}</code> · ordre {chapter.sortOrder}</span>
              <button type="button" className="button button-ghost button-sm" onClick={() => setEditing(true)}>Modifier</button>
              <button
                type="button"
                className="button button-danger button-sm"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Supprimer le chapitre « ${chapter.title} » et toutes ses pages ?`)) remove.mutate();
                }}
              >
                {remove.isPending ? "Suppression…" : "Supprimer"}
              </button>
            </div>
          </>
        )}
      </div>
      {chapter.pages.length === 0 ? (
        <p className="muted small">Aucune page dans ce chapitre.</p>
      ) : (
        <ul className="admin-page-list">
          {chapter.pages.map((page) => (
            <li key={page.id}>
              <div className="admin-page-info">
                <Link to={`/admin/pages/${page.id}`}>{page.title}</Link>
                <span className="small muted"><code>{page.slug}</code></span>
                <AccessBadge level={page.accessLevel} />
                <StatusBadge status={page.status} />
              </div>
              <div className="button-row">
                {page.status === "published" && (
                  <Link
                    to={`/docs/${techSlug}/${docSlug}/${chapter.slug}/${page.slug}`}
                    className="button button-ghost button-sm"
                  >
                    Voir
                  </Link>
                )}
                <Link to={`/admin/pages/${page.id}`} className="button button-sm">Éditer</Link>
                <button
                  type="button"
                  className="button button-danger button-sm"
                  disabled={deletePage.isPending}
                  onClick={() => {
                    if (window.confirm(`Supprimer la page « ${page.title} » ?`)) deletePage.mutate(page.id);
                  }}
                >
                  {deletePage.isPending && deletePage.variables === page.id ? "Suppression…" : "Supprimer"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
