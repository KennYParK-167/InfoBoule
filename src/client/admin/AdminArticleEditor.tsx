import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCESS_LEVELS, ACCESS_LABELS, type AccessLevel } from "@shared/constants";
import type { CategoryItem, TagItem, TocItem } from "@shared/types";
import { apiDelete, apiGet, apiPatch, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { useToast } from "../lib/toast";
import { AccessBadge, ErrorBox, Loading, SectionCard, StatusBadge } from "../components/ui";
import { MarkdownEditor } from "../components/MarkdownEditor";

interface AdminArticleDetail {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  contentMd: string;
  contentHtml: string;
  toc: TocItem[];
  accessLevel: AccessLevel;
  status: "draft" | "published";
  publishedAt: string | null;
  updatedAt: string;
  categoryIds: string[];
  tagIds: string[];
}

export function AdminArticleEditor() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const query = useQuery({
    queryKey: ["admin-article", id],
    queryFn: () => apiGet<{ article: AdminArticleDetail }>(`/admin/articles/${id}`),
  });
  const categoriesQuery = useQuery({
    queryKey: ["admin-categories"],
    queryFn: () => apiGet<{ categories: CategoryItem[] }>("/admin/categories"),
  });
  const tagsQuery = useQuery({
    queryKey: ["admin-tags"],
    queryFn: () => apiGet<{ tags: TagItem[] }>("/admin/tags"),
  });

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [accessLevel, setAccessLevel] = useState<AccessLevel>("public");
  const [status, setStatus] = useState<"draft" | "published">("draft");
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  const article = query.data?.article;

  useEffect(() => {
    if (!article) return;
    setTitle(article.title);
    setSlug(article.slug);
    setExcerpt(article.excerpt ?? "");
    setContentMd(article.contentMd);
    setAccessLevel(article.accessLevel);
    setStatus(article.status);
    setCategoryIds(article.categoryIds);
    setTagIds(article.tagIds);
  }, [article]);

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  if (!article) return null;

  const toggle = (list: string[], value: string): string[] =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const response = await apiPatch<{ article: AdminArticleDetail }>(`/admin/articles/${id}`, {
        title: title.trim(),
        slug: slug.trim(),
        excerpt: excerpt.trim() || null,
        contentMd,
        accessLevel,
        status,
        categoryIds,
        tagIds,
      });
      queryClient.setQueryData(["admin-article", id], { article: response.article });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-articles"] }),
        queryClient.invalidateQueries({ queryKey: ["articles"] }),
      ]);
      notify(status === "published" ? "Article enregistré et publié." : "Article enregistré (brouillon).", "success");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Supprimer définitivement l'article « ${article.title} » ?`)) return;
    setRemoving(true);
    try {
      await apiDelete(`/admin/articles/${id}`);
      await queryClient.invalidateQueries({ queryKey: ["admin-articles"] });
      notify("Article supprimé.", "success");
      navigate("/admin/articles");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setRemoving(false);
    }
  };

  return (
    <>
      <nav className="breadcrumb" aria-label="Fil d'Ariane">
        <Link to="/admin/articles">Articles</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{article.title}</span>
      </nav>
      <header className="page-header">
        <p className="eyebrow">Article</p>
        <h1>{article.title}</h1>
        <p className="muted">
          <AccessBadge level={article.accessLevel} /> <StatusBadge status={article.status} /> Mis à jour le{" "}
          {formatDateTime(article.updatedAt)}
          {article.status === "published" && (
            <>
              {" "}
              · <Link to={`/articles/${article.slug}`}>Voir l'article</Link>
            </>
          )}
        </p>
      </header>

      <form className="form" onSubmit={(event) => void save(event)}>
        <SectionCard title="Métadonnées" id="article-meta-title">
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
          <label className="field">
            <span>Extrait (facultatif)</span>
            <textarea value={excerpt} onChange={(event) => setExcerpt(event.target.value)} rows={2} maxLength={500} />
            <span className="hint">Affiché dans les listes et utilisé comme description SEO.</span>
          </label>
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

          <fieldset className="field checkbox-fieldset">
            <legend>Catégories</legend>
            {(categoriesQuery.data?.categories ?? []).length === 0 ? (
              <p className="muted small">Aucune catégorie. Créez-en dans la page Articles.</p>
            ) : (
              <div className="chip-checks">
                {(categoriesQuery.data?.categories ?? []).map((category) => (
                  <label key={category.id} className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={categoryIds.includes(category.id)}
                      onChange={() => setCategoryIds((list) => toggle(list, category.id))}
                    />
                    {category.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>

          <fieldset className="field checkbox-fieldset">
            <legend>Tags</legend>
            {(tagsQuery.data?.tags ?? []).length === 0 ? (
              <p className="muted small">Aucun tag. Créez-en dans la page Articles.</p>
            ) : (
              <div className="chip-checks">
                {(tagsQuery.data?.tags ?? []).map((tag) => (
                  <label key={tag.id} className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={tagIds.includes(tag.id)}
                      onChange={() => setTagIds((list) => toggle(list, tag.id))}
                    />
                    #{tag.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        </SectionCard>

        <SectionCard title="Contenu" id="article-content-title">
          <MarkdownEditor
            id="article-content-md"
            value={contentMd}
            onChange={setContentMd}
            textareaRef={textareaRef}
          />
        </SectionCard>

        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="sticky-actions">
          <button type="submit" className="button button-primary" disabled={saving}>
            {saving ? "Enregistrement…" : "Enregistrer l'article"}
          </button>
          <Link to="/admin/articles" className="button button-ghost">
            Retour aux articles
          </Link>
          <button type="button" className="button button-danger" onClick={() => void remove()} disabled={saving || removing}>
            {removing ? "Suppression en cours…" : "Supprimer l'article"}
          </button>
        </div>
      </form>
    </>
  );
}
