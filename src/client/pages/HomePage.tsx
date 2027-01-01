import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { HomePayload } from "@shared/types";
import { useAuth } from "../auth";
import { apiGet } from "../lib/api";
import { formatDate, formatRelative } from "../lib/format";
import { AccessBadge, EmptyState, ErrorBox, Loading } from "../components/ui";
import { BookIcon, FileTextIcon, LayersIcon, SearchIcon } from "../components/icons";

export function HomePage() {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ["home"], queryFn: () => apiGet<HomePayload>("/home") });

  return (
    <div className="page">
      <header className="page-hero">
        <p className="eyebrow">Espace développeur</p>
        <h1>{user ? `Bonjour, ${user.displayName}` : "Documentation technique & articles pratiques"}</h1>
        <p className="lead">
          Des documentations structurées par technologie, des articles de terrain et une recherche
          plein texte pour trouver l'information utile sans détour.
        </p>
        <form className="hero-search" role="search" action="/recherche" method="get">
          <SearchIcon className="hero-search-icon" />
          <label htmlFor="hero-search-input" className="sr-only">
            Rechercher
          </label>
          <input id="hero-search-input" type="search" name="q" placeholder="Rechercher une page, un article, une technologie…" />
          <button type="submit" className="button button-primary">
            Rechercher
          </button>
        </form>
      </header>

      {query.isLoading && <Loading label="Chargement du tableau de bord…" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && <HomeContent data={query.data} loggedIn={Boolean(user)} />}
    </div>
  );
}

function HomeContent({ data, loggedIn }: { data: HomePayload; loggedIn: boolean }) {
  const stats = [
    { label: "Technologies", value: data.technologies.length, icon: <LayersIcon /> },
    { label: "Documentations récentes", value: data.recentDocumentations.length, icon: <BookIcon /> },
    { label: "Articles récents", value: data.recentArticles.length, icon: <FileTextIcon /> },
  ];

  return (
    <>
      <section className="stat-grid" aria-label="Aperçu du contenu">
        {stats.map((stat) => (
          <div key={stat.label} className="stat-card">
            <span className="stat-icon" aria-hidden="true">
              {stat.icon}
            </span>
            <span className="stat-value">{stat.value}</span>
            <span className="stat-label">{stat.label}</span>
          </div>
        ))}
      </section>

      {loggedIn && (
        <section className="section" aria-labelledby="resume-title">
          <div className="section-header">
            <h2 id="resume-title">Reprendre la lecture</h2>
          </div>
          {data.resume.length === 0 ? (
            <EmptyState title="Aucune lecture en cours">
              Ouvrez une page de documentation ou un article : votre progression apparaîtra ici.
            </EmptyState>
          ) : (
            <ul className="resume-list">
              {data.resume.map((item) => (
                <li key={`${item.resourceType}-${item.resourceId}`} className="resume-item">
                  <div className="resume-info">
                    <Link to={item.url} className="resume-title">
                      {item.title}
                    </Link>
                    <span className="muted">
                      {item.resourceType === "page" ? "Documentation" : "Article"} · lu{" "}
                      {formatRelative(item.lastReadAt)}
                    </span>
                  </div>
                  <div className="resume-progress" aria-hidden="true">
                    <div style={{ width: `${Math.round((item.progress ?? 0) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="section" aria-labelledby="tech-title">
        <div className="section-header">
          <h2 id="tech-title">Technologies</h2>
          <Link to="/technologies" className="text-link">
            Tout voir
          </Link>
        </div>
        {data.technologies.length === 0 ? (
          <EmptyState title="Aucune technologie publiée pour le moment." />
        ) : (
          <div className="tech-grid">
            {data.technologies.map((tech) => (
              <Link key={tech.id} to={`/technologies/${tech.slug}`} className="tech-card">
                <span className="tech-card-name">{tech.name}</span>
                {tech.description && <span className="tech-card-desc">{tech.description}</span>}
                <span className="tech-card-meta">{tech.docCount ?? 0} page{(tech.docCount ?? 0) > 1 ? "s" : ""} publiée{(tech.docCount ?? 0) > 1 ? "s" : ""}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <div className="two-columns">
        <section className="section" aria-labelledby="docs-title">
          <div className="section-header">
            <h2 id="docs-title">Documentations récentes</h2>
          </div>
          {data.recentDocumentations.length === 0 ? (
            <EmptyState title="Aucune documentation publiée." />
          ) : (
            <ul className="link-list">
              {data.recentDocumentations.map((doc) => (
                <li key={doc.id}>
                  <Link to={`/docs/${doc.techSlug}/${doc.slug}`} className="list-card">
                    <span className="list-card-title">
                      {doc.title} <AccessBadge level={doc.accessLevel} />
                    </span>
                    <span className="muted">
                      {doc.techName} · {doc.pageCount ?? 0} page{(doc.pageCount ?? 0) > 1 ? "s" : ""}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="section" aria-labelledby="articles-title">
          <div className="section-header">
            <h2 id="articles-title">Articles récents</h2>
            <Link to="/articles" className="text-link">
              Tout voir
            </Link>
          </div>
          {data.recentArticles.length === 0 ? (
            <EmptyState title="Aucun article publié." />
          ) : (
            <ul className="link-list">
              {data.recentArticles.map((article) => (
                <li key={article.id}>
                  <Link to={`/articles/${article.slug}`} className="list-card">
                    <span className="list-card-title">
                      {article.title} <AccessBadge level={article.accessLevel} />
                    </span>
                    <span className="muted">{formatDate(article.publishedAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
