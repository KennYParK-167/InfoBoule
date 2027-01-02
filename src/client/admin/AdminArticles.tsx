import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ACCESS_LEVELS, ACCESS_LABELS, type AccessLevel } from "@shared/constants";
import type { ArticleSummary } from "@shared/types";
import { apiGet, apiPost, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { AccessBadge, EmptyState, ErrorBox, Loading, SectionCard, StatusBadge } from "../components/ui";
import { ArticleTaxonomies } from "./ArticleTaxonomies";

export function AdminArticles() {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["admin-articles"],
    queryFn: () => apiGet<{ articles: ArticleSummary[] }>("/admin/articles"),
  });

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [accessLevel, setAccessLevel] = useState<AccessLevel>("public");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await apiPost<{ article: { id: string } }>("/admin/articles", {
        title: title.trim(),
        slug: slug.trim() || undefined,
        accessLevel,
      });
      navigate(`/admin/articles/${response.article.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">Administration</p>
        <h1>Articles</h1>
        <p className="lead">Rédigez les articles et gérez les catégories et tags qui servent à les classer.</p>
      </header>

      <SectionCard title="Nouvel article" id="new-article-title">
        <form className="form" onSubmit={create}>
          <div className="form-grid">
            <label className="field">
              <span>Titre</span>
              <input type="text" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required />
            </label>
            <label className="field">
              <span>Slug (facultatif)</span>
              <input type="text" value={slug} onChange={(event) => setSlug(event.target.value)} maxLength={100} />
            </label>
          </div>
          <label className="field field-narrow">
            <span>Niveau d'accès</span>
            <select value={accessLevel} onChange={(event) => setAccessLevel(event.target.value as AccessLevel)}>
              {ACCESS_LEVELS.map((level) => (
                <option key={level} value={level}>{ACCESS_LABELS[level]}</option>
              ))}
            </select>
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={pending}>
              {pending ? "Création…" : "Créer le brouillon"}
            </button>
          </div>
        </form>
      </SectionCard>

      <SectionCard title="Tous les articles" id="articles-list-title">
        {query.isLoading && <Loading />}
        {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
        {query.data && query.data.articles.length === 0 && <EmptyState title="Aucun article." />}
        {query.data && query.data.articles.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Titre</th><th>Accès</th><th>Statut</th><th>Catégories / tags</th><th>Modifié le</th></tr>
              </thead>
              <tbody>
                {query.data.articles.map((article) => (
                  <tr key={article.id}>
                    <td>
                      <Link to={`/admin/articles/${article.id}`}>{article.title}</Link>
                      <div className="small muted"><code>{article.slug}</code></div>
                    </td>
                    <td><AccessBadge level={article.accessLevel} /></td>
                    <td><StatusBadge status={article.status ?? "draft"} /></td>
                    <td className="small">
                      {[...article.categories.map((c) => c.name), ...article.tags.map((t) => `#${t.name}`)].join(", ") || "—"}
                    </td>
                    <td className="small">{formatDateTime(article.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <ArticleTaxonomies />
    </>
  );
}
