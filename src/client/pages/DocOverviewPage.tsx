import { Link } from "react-router";
import { ACCESS_LABELS } from "@shared/constants";
import { AccessBadge } from "../components/ui";
import { FavoriteButton } from "../components/ReaderActions";
import { useDocsContext } from "./DocsLayout";

export function DocOverviewPage() {
  const { tree } = useDocsContext();
  const { documentation, chapters, myProgress } = tree;
  const publishedChapters = chapters
    .map((chapter) => ({ ...chapter, pages: chapter.pages.filter((page) => page.status === "published") }))
    .filter((chapter) => chapter.pages.length > 0);

  return (
    <article className="doc-overview">
      <nav className="breadcrumb" aria-label="Fil d'Ariane">
        <Link to="/technologies">Technologies</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/technologies/${documentation.techSlug}`}>{documentation.techName}</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{documentation.title}</span>
      </nav>
      <header className="page-header">
        <p className="eyebrow">Documentation</p>
        <h1>{documentation.title}</h1>
        {documentation.description && <p className="lead">{documentation.description}</p>}
        <p className="muted">
          <AccessBadge level={documentation.accessLevel} /> Contenu{" "}
          {ACCESS_LABELS[documentation.accessLevel].toLowerCase()} — {publishedChapters.reduce((sum, c) => sum + c.pages.length, 0)} page(s) publiée(s).
        </p>
        <div className="reader-actions">
          <FavoriteButton
            resourceType="documentation"
            resourceId={documentation.id}
            favoriteId={tree.favoriteId}
          />
          {myProgress && myProgress.totalPages > 0 && (
            <span className="doc-progress-summary">
              <span className="resume-progress" aria-hidden="true">
                <div style={{ width: `${myProgress.percent}%` }} />
              </span>
              <span className="small muted">
                Progression : {myProgress.completedPages}/{myProgress.totalPages} page(s) terminée(s) ({myProgress.percent}%)
                {myProgress.status === "in_progress" ? " · en cours" : myProgress.status === "completed" ? " · terminé" : ""}
              </span>
              {myProgress.resumeUrl && (
                <Link to={myProgress.resumeUrl} className="button button-primary button-sm">
                  Reprendre : {myProgress.resumeTitle}
                </Link>
              )}
            </span>
          )}
        </div>
      </header>

      {publishedChapters.length === 0 ? (
        <p className="muted">Aucune page publiée dans cette documentation pour le moment.</p>
      ) : (
        <div className="overview-chapters">
          {publishedChapters.map((chapter) => (
            <section key={chapter.id} className="card">
              <div className="card-header">
                <h2>{chapter.title}</h2>
              </div>
              <div className="card-body">
                <ul className="link-list">
                  {chapter.pages.map((page) => (
                    <li key={page.id}>
                      <Link
                        to={`/docs/${documentation.techSlug}/${documentation.slug}/${chapter.slug}/${page.slug}`}
                        className="overview-page-link"
                      >
                        <span>{page.title}</span>
                        <AccessBadge level={page.accessLevel} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ))}
        </div>
      )}
    </article>
  );
}
