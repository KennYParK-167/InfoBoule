import { Link } from "react-router";
import type { DocumentationTree } from "@shared/types";
import { ACCESS_LABELS } from "@shared/constants";

export function DocSidebar({
  tree,
  currentPageId,
}: {
  tree: DocumentationTree;
  currentPageId?: string;
}) {
  const { documentation, chapters } = tree;
  const completedPageIds = new Set(tree.myProgress?.completedPageIds ?? []);
  return (
    <nav className="doc-sidebar" aria-label={`Sommaire de la documentation ${documentation.title}`}>
      <p className="doc-sidebar-tech">
        <Link to={`/technologies/${documentation.techSlug}`}>{documentation.techName}</Link>
      </p>
      <p className="doc-sidebar-title">{documentation.title}</p>
      <p className="doc-sidebar-root">
        <Link to={`/docs/${documentation.techSlug}/${documentation.slug}`}>Vue d'ensemble</Link>
      </p>
      {chapters.map((chapter) => (
        <div key={chapter.id} className="doc-chapter">
          <p className="doc-chapter-title">{chapter.title}</p>
          {chapter.pages.length === 0 ? (
            <p className="doc-empty muted">Aucune page publiée</p>
          ) : (
            <ul className="doc-pages">
              {chapter.pages.map((page) => {
                const href = `/docs/${documentation.techSlug}/${documentation.slug}/${chapter.slug}/${page.slug}`;
                const active = page.id === currentPageId;
                return (
                  <li key={page.id}>
                    <Link
                      to={href}
                      className={`doc-page-link${active ? " active" : ""}${completedPageIds.has(page.id) ? " completed" : ""}`}
                      aria-current={active ? "page" : undefined}
                    >
                      {completedPageIds.has(page.id) && (
                        <span className="doc-complete-mark" title="Page terminée" aria-label="Page terminée">
                          ✓
                        </span>
                      )}
                      <span>{page.title}</span>
                      {page.status !== "published" && <span className="badge badge-muted">Brouillon</span>}
                      {page.accessLevel !== "public" && (
                        <span className={`doc-lock doc-lock-${page.accessLevel}`}>
                          {ACCESS_LABELS[page.accessLevel]}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ))}
    </nav>
  );
}
