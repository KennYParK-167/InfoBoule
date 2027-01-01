import { Link, useParams } from "react-router";
import { AccessBadge, EmptyState, ErrorBox, Loading } from "../components/ui";
import { useTechnologies } from "./TechnologiesPage";

export function TechnologyPage() {
  const { slug = "" } = useParams();
  const query = useTechnologies();

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  const tech = query.data?.technologies.find((item) => item.slug === slug);
  if (!tech) {
    return (
      <div className="page">
        <EmptyState title="Technologie introuvable.">
          <Link to="/technologies">Retour aux technologies</Link>
        </EmptyState>
      </div>
    );
  }

  const totalPages = tech.documentations.reduce((sum, doc) => sum + doc.pageCount, 0);

  return (
    <div className="page">
      <nav className="breadcrumb" aria-label="Fil d'Ariane">
        <Link to="/technologies">Technologies</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{tech.name}</span>
      </nav>
      <header className="page-header">
        <p className="eyebrow">Technologie</p>
        <h1>{tech.name}</h1>
        {tech.description && <p className="lead">{tech.description}</p>}
        <p className="muted">{totalPages} page(s) de documentation publiée(s)</p>
      </header>

      {tech.documentations.length === 0 ? (
        <EmptyState title="Aucune documentation publiée pour cette technologie." />
      ) : (
        <ul className="doc-list">
          {tech.documentations.map((doc) => (
            <li key={doc.slug} className="card">
              <Link to={`/docs/${tech.slug}/${doc.slug}`} className="doc-list-item doc-list-card">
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
  );
}
