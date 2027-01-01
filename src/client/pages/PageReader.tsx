import { useEffect, useRef } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCESS_LABELS } from "@shared/constants";
import type { PageDetail } from "@shared/types";
import { apiGet, ApiError } from "../lib/api";
import { formatDate } from "../lib/format";
import { AccessBadge, Loading } from "../components/ui";
import { AccessDenied } from "../components/AccessDenied";
import { ReadingProgress } from "../components/ReadingProgress";
import { TableOfContents } from "../components/TableOfContents";
import { Comments } from "../components/Comments";
import { CompleteToggle, FavoriteButton, ReadingTools } from "../components/ReaderActions";

export function PageReader() {
  const { techSlug = "", docSlug = "", chapterSlug = "", pageSlug = "" } = useParams();
  const articleRef = useRef<HTMLElement>(null);
  const queryClient = useQueryClient();
  const queryKey = ["page", techSlug, docSlug, chapterSlug, pageSlug];

  const query = useQuery({
    queryKey,
    queryFn: () =>
      apiGet<PageDetail>(
        `/docs/${encodeURIComponent(techSlug)}/${encodeURIComponent(docSlug)}/${encodeURIComponent(chapterSlug)}/${encodeURIComponent(pageSlug)}`,
      ),
    retry: false,
  });

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [techSlug, docSlug, chapterSlug, pageSlug]);

  if (query.isLoading) return <Loading label="Chargement de la page…" />;
  if (query.isError) {
    if (query.error instanceof ApiError) return <AccessDenied error={query.error} />;
    return <AccessDenied error={query.error} />;
  }
  const page = query.data!;

  return (
    <>
      <ReadingProgress targetRef={articleRef} resourceType="page" resourceId={page.id} />
      <div className="reader-with-toc">
        <article ref={articleRef} className="reader-article">
          <nav className="breadcrumb" aria-label="Fil d'Ariane">
            <Link to="/technologies">Technologies</Link>
            <span aria-hidden="true">/</span>
            <Link to={`/technologies/${page.breadcrumb.tech.slug}`}>{page.breadcrumb.tech.name}</Link>
            <span aria-hidden="true">/</span>
            <Link to={`/docs/${page.breadcrumb.tech.slug}/${page.breadcrumb.doc.slug}`}>
              {page.breadcrumb.doc.title}
            </Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{page.title}</span>
          </nav>

          <header className="article-header">
            <h1>{page.title}</h1>
            <p className="article-meta muted">
              <AccessBadge level={page.accessLevel} />
              <span>Mis à jour le {formatDate(page.updatedAt)}</span>
              {page.publishedAt && <span>Publié le {formatDate(page.publishedAt)}</span>}
            </p>
            <div className="reader-actions">
              <FavoriteButton
                resourceType="page"
                resourceId={page.id}
                favoriteId={page.favoriteId}
                onChange={(favoriteId) =>
                  queryClient.setQueryData<PageDetail>(queryKey, (old) =>
                    old ? { ...old, favoriteId } : old,
                  )
                }
              />
              <CompleteToggle
                resourceType="page"
                resourceId={page.id}
                completed={page.completed}
                onChange={(completed) =>
                  queryClient.setQueryData<PageDetail>(queryKey, (old) =>
                    old ? { ...old, completed } : old,
                  )
                }
              />
              <ReadingTools />
            </div>
          </header>

          <div className="markdown" dangerouslySetInnerHTML={{ __html: page.contentHtml }} />

          {(page.prev || page.next) && (
            <nav className="pager" aria-label="Pages précédente et suivante">
              {page.prev ? (
                <Link
                  to={`/docs/${page.breadcrumb.tech.slug}/${page.breadcrumb.doc.slug}/${page.prev.chapterSlug}/${page.prev.slug}`}
                  className="pager-link pager-prev"
                >
                  <span className="pager-label">← Précédent</span>
                  <span className="pager-title">{page.prev.title}</span>
                  {page.prev.accessLevel !== "public" && (
                    <span className="muted">Réservé : {ACCESS_LABELS[page.prev.accessLevel]}</span>
                  )}
                </Link>
              ) : (
                <span />
              )}
              {page.next ? (
                <Link
                  to={`/docs/${page.breadcrumb.tech.slug}/${page.breadcrumb.doc.slug}/${page.next.chapterSlug}/${page.next.slug}`}
                  className="pager-link pager-next"
                >
                  <span className="pager-label">Suivant →</span>
                  <span className="pager-title">{page.next.title}</span>
                  {page.next.accessLevel !== "public" && (
                    <span className="muted">Réservé : {ACCESS_LABELS[page.next.accessLevel]}</span>
                  )}
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}

          <Comments targetType="page" targetId={page.id} />
        </article>

        <aside className="reader-toc">
          <TableOfContents items={page.toc} />
        </aside>
      </div>
    </>
  );
}
