import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { HomePayload } from "@shared/types";
import { useAuth } from "../auth";
import { useTheme } from "../lib/theme";
import { apiGet } from "../lib/api";
import { formatDate } from "../lib/format";
import { AccessBadge, Avatar } from "../components/ui";
import {
  BookIcon,
  ClockIcon,
  FileTextIcon,
  HomeIcon,
  LayersIcon,
  MoonIcon,
  SearchIcon,
  SparkleIcon,
  StarIcon,
  SunIcon,
} from "../components/icons";
import "../styles/landing.scss";

/**
 * Révélation discrète des sections au défilement.
 * Progressive enhancement : sans IntersectionObserver ou avec `prefers-reduced-motion`,
 * les éléments restent simplement visibles.
 */
function useLandingReveal(dependency: unknown) {
  const observers = useRef<
    Array<{ observer: IntersectionObserver; elements: HTMLElement[] }>
  >([]);

  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!("IntersectionObserver" in window)) return;

    const elements = Array.from(
      document.querySelectorAll<HTMLElement>(
        "[data-reveal]:not(.is-reveal-ready):not(.is-revealed)",
      ),
    );
    if (elements.length === 0) return;

    for (const element of elements) element.classList.add("is-reveal-ready");

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-revealed");
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.05 },
    );
    for (const element of elements) observer.observe(element);
    observers.current.push({ observer, elements });
  }, [dependency]);

  useEffect(() => {
    const registry = observers.current;
    return () => {
      for (const entry of registry) {
        entry.observer.disconnect();
        // Compatible StrictMode : les éléments non encore révélés redeviennent éligibles.
        for (const element of entry.elements) {
          if (!element.classList.contains("is-revealed")) {
            element.classList.remove("is-reveal-ready");
          }
        }
      }
      observers.current = [];
    };
  }, []);
}

export function LandingPage() {
  const { user } = useAuth();
  const { theme, toggle } = useTheme();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const query = useQuery({
    queryKey: ["home"],
    queryFn: () => apiGet<HomePayload>("/home"),
    staleTime: 60_000,
  });
  useLandingReveal(query.isFetched);

  const data = query.data;

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = search.trim();
    navigate(trimmed ? `/recherche?q=${encodeURIComponent(trimmed)}` : "/recherche");
  };

  return (
    <div className="landing">
      <a className="skip-link" href="#contenu-landing">
        Aller au contenu principal
      </a>

      <header className="landing-header">
        <div className="landing-container landing-header-inner">
          <Link to="/" className="landing-brand" aria-label="Infoboule — accueil">
            <span aria-hidden="true" className="landing-brand-mark">
              {"{ }"}
            </span>
            <span>Infoboule</span>
          </Link>

          <nav className="landing-nav" aria-label="Sections du site">
            <a href="#fonctionnalites">Fonctionnalités</a>
            <a href="#technologies">Technologies</a>
            <a href="#articles">Articles</a>
          </nav>

          <div className="landing-header-actions">
            <button
              type="button"
              className="icon-button"
              onClick={toggle}
              aria-label={theme === "dark" ? "Activer le thème clair" : "Activer le thème sombre"}
              title={theme === "dark" ? "Thème clair" : "Thème sombre"}
            >
              {theme === "dark" ? <SunIcon /> : <MoonIcon />}
            </button>
            {user ? (
              <Link to="/app" className="landing-pill landing-pill-primary landing-pill-sm">
                <Avatar url={user.avatarUrl} name={user.displayName} size={22} />
                <span>Ouvrir l'application</span>
              </Link>
            ) : (
              <>
                <Link
                  to="/connexion"
                  className="landing-pill landing-pill-ghost landing-pill-sm landing-hide-mobile"
                >
                  Connexion
                </Link>
                <Link to="/inscription" className="landing-pill landing-pill-primary landing-pill-sm">
                  Créer un compte
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="contenu-landing">
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-container landing-hero-grid">
            <div className="landing-hero-copy">
              <p className="landing-kicker">Bibliothèque technique pour développeurs</p>
              <h1 id="landing-title">
                La documentation technique, <em>bien rangée</em>.
              </h1>
              <p className="landing-lead">
                Des documentations structurées par technologie, des articles de terrain et une
                recherche plein texte, réunis dans un espace de lecture clair. Suivez votre
                progression, retrouvez vos favoris et reprenez votre lecture là où vous l'avez
                laissée.
              </p>
              <form className="landing-search" role="search" onSubmit={submitSearch}>
                <SearchIcon className="landing-search-icon" width={17} height={17} />
                <label htmlFor="landing-search-input" className="sr-only">
                  Rechercher dans la documentation et les articles
                </label>
                <input
                  id="landing-search-input"
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Rechercher une page, un article, une technologie…"
                  autoComplete="off"
                />
                <button type="submit" className="landing-pill landing-pill-primary landing-pill-sm">
                  Rechercher
                </button>
              </form>
              <div className="landing-hero-actions">
                <Link to="/app" className="landing-pill landing-pill-primary">
                  Ouvrir l'application <span aria-hidden="true">→</span>
                </Link>
                <Link to="/technologies" className="landing-pill landing-pill-ghost">
                  Parcourir les technologies
                </Link>
              </div>
            </div>

            <figure
              className="landing-mock"
              role="img"
              aria-label="Aperçu de l'interface Infoboule : tableau de bord, statistiques, documentations récentes et progression de lecture"
            >
              <div className="landing-mock-shell">
                <div className="landing-mock-app" aria-hidden="true">
                  <div className="landing-mock-sidebar">
                    <div className="landing-mock-logo">
                      <span className="landing-mock-logo-mark">{"{ }"}</span>
                      <span>Infoboule</span>
                    </div>
                    <div className="landing-mock-nav">
                      <span className="is-active">
                        <HomeIcon width={13} height={13} /> Accueil
                      </span>
                      <span>
                        <LayersIcon width={13} height={13} /> Technologies
                      </span>
                      <span>
                        <FileTextIcon width={13} height={13} /> Articles
                      </span>
                      <span>
                        <StarIcon width={13} height={13} /> Favoris
                      </span>
                      <span>
                        <ClockIcon width={13} height={13} /> Historique
                      </span>
                    </div>
                    <div className="landing-mock-side-card">
                      <strong>Espace personnel</strong>
                      <span>Favoris, progression et reprise de lecture.</span>
                    </div>
                  </div>

                  <div className="landing-mock-main">
                    <div className="landing-mock-topbar">
                      <strong>Tableau de bord</strong>
                      <span className="landing-mock-chip">Explorer</span>
                    </div>
                    <div className="landing-mock-stats">
                      <div className="landing-mock-stat">
                        <span className="landing-mock-stat-icon">
                          <LayersIcon width={14} height={14} />
                        </span>
                        <div>
                          <strong>{data ? data.technologies.length : "–"}</strong>
                          <span>Technologies</span>
                        </div>
                      </div>
                      <div className="landing-mock-stat">
                        <span className="landing-mock-stat-icon">
                          <BookIcon width={14} height={14} />
                        </span>
                        <div>
                          <strong>{data ? data.recentDocumentations.length : "–"}</strong>
                          <span>Documentations</span>
                        </div>
                      </div>
                      <div className="landing-mock-stat">
                        <span className="landing-mock-stat-icon">
                          <FileTextIcon width={14} height={14} />
                        </span>
                        <div>
                          <strong>{data ? data.recentArticles.length : "–"}</strong>
                          <span>Articles</span>
                        </div>
                      </div>
                    </div>

                    <div className="landing-mock-card">
                      <p className="landing-mock-card-title">Documentations récentes</p>
                      {data && data.recentDocumentations.length > 0 ? (
                        <ul className="landing-mock-list">
                          {data.recentDocumentations.slice(0, 3).map((doc) => (
                            <li key={doc.id}>
                              <div>
                                <strong>{doc.title}</strong>
                                <span>
                                  {doc.techName ?? "Documentation"} · {doc.pageCount ?? 0} page
                                  {(doc.pageCount ?? 0) > 1 ? "s" : ""}
                                </span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <ul className="landing-mock-list">
                          <li>
                            <div>
                              <strong>Documentations structurées</strong>
                              <span>Technologies, chapitres et pages</span>
                            </div>
                          </li>
                          <li>
                            <div>
                              <strong>Articles pratiques</strong>
                              <span>Guides et retours de terrain</span>
                            </div>
                          </li>
                        </ul>
                      )}
                      {data && data.resume[0] && data.resume[0].progress !== null && (
                        <div className="landing-mock-row-progress">
                          <div>
                            <span>{data.resume[0].title}</span>
                            <strong>{Math.round(data.resume[0].progress)} %</strong>
                          </div>
                          <div className="landing-mock-progress">
                            <i
                              style={{
                                width: `${Math.min(100, Math.max(0, data.resume[0].progress))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </figure>
          </div>
        </section>

        <section
          id="fonctionnalites"
          className="landing-section"
          aria-labelledby="landing-features-title"
          data-reveal
        >
          <div className="landing-container">
            <div className="landing-section-head">
              <h2 id="landing-features-title">
                Une bibliothèque pensée pour lire, reprendre et progresser
              </h2>
              <p>
                L'essentiel pour trouver l'information utile sans détour, sans bruit et sans
                complications.
              </p>
            </div>
            <div className="landing-features">
              <article className="landing-feature">
                <span className="landing-feature-icon" aria-hidden="true">
                  <BookIcon />
                </span>
                <h3>Documentation structurée</h3>
                <p>
                  Technologies, documentations, chapitres et pages : une hiérarchie claire et un
                  sommaire toujours à portée de main.
                </p>
              </article>
              <article className="landing-feature">
                <span className="landing-feature-icon" aria-hidden="true">
                  <StarIcon />
                </span>
                <h3>Favoris et reprise</h3>
                <p>
                  Enregistrez les pages utiles, suivez votre progression et reprenez exactement où
                  vous vous étiez arrêté.
                </p>
              </article>
              <article className="landing-feature">
                <span className="landing-feature-icon" aria-hidden="true">
                  <FileTextIcon />
                </span>
                <h3>Articles de terrain</h3>
                <p>
                  Des guides pratiques et retours d'expérience, classés par catégories et tags,
                  avec une recherche plein texte en français.
                </p>
              </article>
              <article className="landing-feature">
                <span className="landing-feature-icon" aria-hidden="true">
                  <SparkleIcon />
                </span>
                <h3>Communauté et Premium</h3>
                <p>
                  Commentez, échangez avec les autres lecteurs et débloquez des contenus Premium
                  lorsque vous en avez besoin.
                </p>
              </article>
            </div>
          </div>
        </section>

        {data && data.technologies.length > 0 && (
          <section
            id="technologies"
            className="landing-section"
            aria-labelledby="landing-tech-title"
            data-reveal
          >
            <div className="landing-container">
              <div className="landing-section-bar">
                <div className="landing-section-head">
                  <h2 id="landing-tech-title">Technologies</h2>
                  <p>Les rayons de la bibliothèque : choisissez un sujet et commencez à lire.</p>
                </div>
                <Link to="/technologies" className="landing-inline-link">
                  Tout voir →
                </Link>
              </div>
              <div className="landing-tech-grid">
                {data.technologies.slice(0, 8).map((tech) => (
                  <Link
                    key={tech.id}
                    to={`/technologies/${tech.slug}`}
                    className="landing-tech"
                  >
                    <strong>{tech.name}</strong>
                    {tech.description && <span className="landing-tech-desc">{tech.description}</span>}
                    <span className="landing-tech-meta">
                      {tech.docCount ?? 0} page{(tech.docCount ?? 0) > 1 ? "s" : ""} publiée
                      {(tech.docCount ?? 0) > 1 ? "s" : ""}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}

        {data && data.recentArticles.length > 0 && (
          <section
            id="articles"
            className="landing-section"
            aria-labelledby="landing-articles-title"
            data-reveal
          >
            <div className="landing-container">
              <div className="landing-section-bar">
                <div className="landing-section-head">
                  <h2 id="landing-articles-title">Articles récents</h2>
                  <p>Des lectures ciblées pour compléter la documentation.</p>
                </div>
                <Link to="/articles" className="landing-inline-link">
                  Tous les articles →
                </Link>
              </div>
              <div className="landing-articles">
                {data.recentArticles.slice(0, 4).map((article) => (
                  <Link
                    key={article.id}
                    to={`/articles/${article.slug}`}
                    className="landing-article"
                  >
                    <h3>{article.title}</h3>
                    {article.excerpt && <p>{article.excerpt}</p>}
                    <span className="landing-article-meta">
                      <AccessBadge level={article.accessLevel} />
                      {article.publishedAt && <span>{formatDate(article.publishedAt)}</span>}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}

        <section className="landing-section" aria-labelledby="landing-cta-title" data-reveal>
          <div className="landing-container">
            <div className="landing-cta">
              <div>
                <h2 id="landing-cta-title">
                  {user ? `Bonjour, ${user.displayName}` : "Entrez dans la bibliothèque"}
                </h2>
                <p>
                  {user
                    ? "Votre tableau de bord, vos favoris et votre progression vous attendent."
                    : "Créez un compte membre gratuit pour suivre votre progression et enregistrer vos favoris."}
                </p>
              </div>
              <div className="landing-cta-actions">
                {user ? (
                  <Link to="/app" className="landing-pill landing-pill-primary">
                    Ouvrir l'application <span aria-hidden="true">→</span>
                  </Link>
                ) : (
                  <>
                    <Link to="/inscription" className="landing-pill landing-pill-primary">
                      Créer un compte
                    </Link>
                    <Link to="/app" className="landing-pill landing-pill-ghost">
                      Explorer sans compte
                    </Link>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <div className="landing-footer-brand">
            <span aria-hidden="true" className="landing-brand-mark">
              {"{ }"}
            </span>
            <span>Infoboule — documentation technique et articles pratiques.</span>
          </div>
          <nav className="landing-footer-links" aria-label="Liens de pied de page">
            <Link to="/app">Application</Link>
            <Link to="/technologies">Technologies</Link>
            <Link to="/articles">Articles</Link>
            <Link to="/recherche">Recherche</Link>
            {user ? (
              <Link to="/compte">Mon compte</Link>
            ) : (
              <Link to="/connexion">Connexion</Link>
            )}
          </nav>
        </div>
      </footer>
    </div>
  );
}
