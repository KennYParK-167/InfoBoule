import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCESS_LEVELS, ACCESS_LABELS, type AccessLevel } from "@shared/constants";
import type { AdminPageDetail } from "@shared/types";
import { apiDelete, apiGet, apiPatch, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { useToast } from "../lib/toast";
import { AccessBadge, ErrorBox, Loading, SectionCard, StatusBadge } from "../components/ui";
import { MarkdownEditor } from "../components/MarkdownEditor";

interface PageDetailWithChapters extends AdminPageDetail {
  chapters?: Array<{ id: string; title: string }>;
}

export function AdminPageEditor() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const query = useQuery({
    queryKey: ["admin-page", id],
    queryFn: () => apiGet<{ page: PageDetailWithChapters }>(`/admin/pages/${id}`),
  });

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [accessLevel, setAccessLevel] = useState<AccessLevel>("public");
  const [status, setStatus] = useState<"draft" | "published">("draft");
  const [sortOrder, setSortOrder] = useState(0);
  const [chapterId, setChapterId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  const page = query.data?.page;

  useEffect(() => {
    if (!page) return;
    setTitle(page.title);
    setSlug(page.slug);
    setContentMd(page.contentMd);
    setAccessLevel(page.accessLevel);
    setStatus(page.status);
    setSortOrder(page.sortOrder);
    setChapterId(page.chapterId);
  }, [page]);

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  if (!page) return null;

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const response = await apiPatch<{ page: AdminPageDetail }>(`/admin/pages/${id}`, {
        title: title.trim(),
        slug: slug.trim(),
        contentMd,
        accessLevel,
        status,
        sortOrder,
        chapterId,
      });
      queryClient.setQueryData(["admin-page", id], { page: { ...response.page, chapters: page.chapters } });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-documentation", page.documentationId] }),
        queryClient.invalidateQueries({ queryKey: ["admin-documentations"] }),
      ]);
      notify(status === "published" ? "Page enregistrée et publiée." : "Page enregistrée (brouillon).", "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Supprimer définitivement la page « ${page.title} » ?`)) return;
    setRemoving(true);
    try {
      await apiDelete(`/admin/pages/${id}`);
      await queryClient.invalidateQueries({ queryKey: ["admin-documentation", page.documentationId] });
      notify("Page supprimée.", "success");
      navigate(`/admin/documentations/${page.documentationId}`);
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setRemoving(false);
    }
  };

  const publicUrl =
    page.status === "published"
      ? `/docs/${page.techSlug}/${page.docSlug}/${page.chapterSlug}/${page.slug}`
      : null;

  return (
    <>
      <nav className="breadcrumb" aria-label="Fil d'Ariane">
        <Link to="/admin/technologies">Technologies &amp; docs</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/admin/documentations/${page.documentationId}`}>{page.documentationTitle}</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{page.title}</span>
      </nav>
      <header className="page-header">
        <p className="eyebrow">
          {page.technologyName} · {page.documentationTitle}
        </p>
        <h1>{page.title}</h1>
        <p className="muted">
          <AccessBadge level={page.accessLevel} /> <StatusBadge status={page.status} /> Mis à jour le{" "}
          {formatDateTime(page.updatedAt)}
          {publicUrl && (
            <>
              {" "}
              · <Link to={publicUrl}>Voir la page</Link>
            </>
          )}
        </p>
      </header>

      <form className="form" onSubmit={(event) => void save(event)}>
        <SectionCard title="Métadonnées" id="page-meta-title">
          <div className="form-grid">
            <label className="field">
              <span>Titre</span>
              <input type="text" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required />
            </label>
            <label className="field">
              <span>Slug</span>
              <input type="text" value={slug} onChange={(event) => setSlug(event.target.value)} maxLength={100} required />
            </label>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Chapitre</span>
              <select value={chapterId} onChange={(event) => setChapterId(event.target.value)}>
                {(page.chapters ?? []).map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>{chapter.title}</option>
                ))}
                {!page.chapters?.some((chapter) => chapter.id === page.chapterId) && (
                  <option value={page.chapterId}>{page.chapterTitle}</option>
                )}
              </select>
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
              <select value={status} onChange={(event) => setStatus(event.target.value as "draft" | "published")}>
                <option value="draft">Brouillon</option>
                <option value="published">Publié</option>
              </select>
            </label>
          </div>
        </SectionCard>

        <SectionCard title="Contenu" id="page-content-title">
          <MarkdownEditor
            id="page-content-md"
            value={contentMd}
            onChange={setContentMd}
            textareaRef={textareaRef}
          />
        </SectionCard>

        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="sticky-actions">
          <button type="submit" className="button button-primary" disabled={saving}>
            {saving ? "Enregistrement…" : "Enregistrer la page"}
          </button>
          <Link to={`/admin/documentations/${page.documentationId}`} className="button button-ghost">
            Retour à la documentation
          </Link>
          <button type="button" className="button button-danger" onClick={() => void remove()} disabled={saving || removing}>
            {removing ? "Suppression en cours…" : "Supprimer la page"}
          </button>
        </div>
      </form>
    </>
  );
}
