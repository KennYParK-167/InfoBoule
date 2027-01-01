import { useEffect, useRef } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ArticleDetail } from "@shared/types";
import { apiGet, ApiError } from "../lib/api";
import { formatDate } from "../lib/format";
import { AccessBadge, Loading } from "../components/ui";
import { AccessDenied } from "../components/AccessDenied";
import { ReadingProgress } from "../components/ReadingProgress";
import { TableOfContents } from "../components/TableOfContents";
import { Comments } from "../components/Comments";
import { CompleteToggle, FavoriteButton, ReadingTools } from "../components/ReaderActions";

export function ArticleReader() {
  const { slug = "" } = useParams();
  const articleRef = useRef<HTMLElement>(null);
  const queryClient = useQueryClient();
  const queryKey = ["article", slug];

  const query = useQuery({
    queryKey,
    queryFn: () => apiGet<ArticleDetail>(`/articles/${encodeURIComponent(slug)}`),
    retry: false,
  });

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [slug]);

  if (query.isLoading) return <Loading label="Chargement de l'article…" />;
  if (query.isError) {
    if (query.error instanceof ApiError) {
      return (
        <div className="page">
          <AccessDenied error={query.error} />
        </div>
      );
    }
    return (
      <div className="page">
        <AccessDenied error={query.error} />
      </div>
    );
  }
  const article = query.data!;

  return (
    <div className="page article-page">
      <ReadingProgress targetRef={articleRef} resourceType="article" resourceId={article.id} />
      <div className="reader-with-toc">
        <article ref={articleRef} className="reader-article">
          <nav className="breadcrumb" aria-label="Fil d'Ariane">
            <Link to="/articles">Articles</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{article.title}</span>
          </nav>
          <header className="article-header">
            <h1>{article.title}</h1>
            {article.excerpt && <p className="lead">{article.excerpt}</p>}
            <p className="article-meta muted">
              <AccessBadge level={article.accessLevel} />
              <span>Publié le {formatDate(article.publishedAt)}</span>
              <span>Mis à jour le {formatDate(article.updatedAt)}</span>
            </p>
            <div className="reader-actions">
              <FavoriteButton
                resourceType="article"
                resourceId={article.id}
                favoriteId={article.favoriteId}
                onChange={(favoriteId) =>
                  queryClient.setQueryData<ArticleDetail>(queryKey, (old) =>
                    old ? { ...old, favoriteId } : old,
                  )
                }
              />
              <CompleteToggle
                resourceType="article"
                resourceId={article.id}
                completed={article.completed}
                onChange={(completed) =>
                  queryClient.setQueryData<ArticleDetail>(queryKey, (old) =>
                    old ? { ...old, completed } : old,
                  )
                }
              />
              <ReadingTools />
            </div>
            {(article.categories.length > 0 || article.tags.length > 0) && (
              <div className="chip-row">
                {article.categories.map((item) => (
                  <Link key={item.id} to={`/articles?category=${item.slug}`} className="tag-link">
                    {item.name}
                  </Link>
                ))}
                {article.tags.map((item) => (
                  <Link key={item.id} to={`/articles?tag=${item.slug}`} className="tag-link">
                    #{item.name}
                  </Link>
                ))}
              </div>
            )}
          </header>

          <div className="markdown" dangerouslySetInnerHTML={{ __html: article.contentHtml }} />

          <Comments targetType="article" targetId={article.id} />
        </article>
        <aside className="reader-toc">
          <TableOfContents items={article.toc} />
        </aside>
      </div>
    </div>
  );
}
