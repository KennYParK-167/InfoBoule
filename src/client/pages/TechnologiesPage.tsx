import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { AccessLevel } from "@shared/constants";
import type { TechnologyItem } from "@shared/types";
import { apiGet } from "../lib/api";
import { AccessBadge, EmptyState, ErrorBox, Loading } from "../components/ui";

export interface TechnologyWithDocs extends TechnologyItem {
  documentations: Array<{
    title: string;
    slug: string;
    description: string | null;
    accessLevel: AccessLevel;
    pageCount: number;
  }>;
}

export function useTechnologies() {
  return useQuery({
    queryKey: ["technologies"],
    queryFn: () => apiGet<{ technologies: TechnologyWithDocs[] }>("/technologies"),
  });
}

export function TechnologiesPage() {
  const query = useTechnologies();
  return (
    <div className="page">
      <header className="page-header">
        <p className="eyebrow">Documentation</p>
        <h1>Technologies</h1>
        <p className="lead">
          Choisissez une technologie pour parcourir ses documentations, chapitres et pages.
        </p>
      </header>

      {query.isLoading && <Loading />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data &&
        (query.data.technologies.length === 0 ? (
          <EmptyState title="Aucune technologie publiée pour le moment." />
        ) : (
          <div className="tech-sections">
            {query.data.technologies.map((tech) => (
              <section key={tech.id} className="card" aria-labelledby={`tech-${tech.id}`}>
                <div className="card-header">
                  <h2 id={`tech-${tech.id}`}>
                    <Link to={`/technologies/${tech.slug}`}>{tech.name}</Link>
                  </h2>
                  <span className="muted">{tech.pageCount ?? 0} page(s)</span>
                </div>
                <div className="card-body">
                  {tech.description && <p className="muted">{tech.description}</p>}
                  {tech.documentations.length === 0 ? (
                    <p className="muted">Aucune documentation publiée.</p>
                  ) : (
                    <ul className="doc-list">
                      {tech.documentations.map((doc) => (
                        <li key={doc.slug}>
                          <Link to={`/docs/${tech.slug}/${doc.slug}`} className="doc-list-item">
                            <span className="doc-list-title">
                              {doc.title} <AccessBadge level={doc.accessLevel} />
                            </span>
                            {doc.description && <span className="muted">{doc.description}</span>}
                            <span className="muted">{doc.pageCount} page(s)</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            ))}
          </div>
        ))}
    </div>
  );
}
