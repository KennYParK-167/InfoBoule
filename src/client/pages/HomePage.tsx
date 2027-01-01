import { useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DASHBOARD_WIDGET_LABELS,
  type DashboardWidgetId,
} from "@shared/constants";
import type {
  DashboardPayload,
  DashboardWidgetPreference,
  HomePayload,
} from "@shared/types";
import { useAuth } from "../auth";
import { apiGet, errorMessage } from "../lib/api";
import { formatDate, formatRelative } from "../lib/format";
import { usePreferences } from "../lib/preferences";
import { useToast } from "../lib/toast";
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

      {loggedIn && <DashboardSection />}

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

function DashboardSection() {
  const queryClient = useQueryClient();
  const { preferences, savePreferences } = usePreferences();
  const { notify } = useToast();
  const [customizing, setCustomizing] = useState(false);
  const query = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiGet<DashboardPayload>("/me/dashboard"),
  });

  const widgets = preferences.dashboard.widgets;
  const visibleWidgets = widgets.filter((widget) => widget.visible);

  const saveWidgets = async (next: DashboardWidgetPreference[]) => {
    try {
      await savePreferences({ dashboard: { widgets: next } });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= widgets.length) return;
    const next = [...widgets];
    const [item] = next.splice(index, 1);
    if (!item) return;
    next.splice(target, 0, item);
    void saveWidgets(next);
  };

  const toggle = (id: DashboardWidgetId) => {
    void saveWidgets(
      widgets.map((widget) => (widget.id === id ? { ...widget, visible: !widget.visible } : widget)),
    );
  };

  return (
    <section className="section dashboard-section" aria-labelledby="dashboard-title">
      <div className="section-header">
        <h2 id="dashboard-title">Mon tableau de bord</h2>
        <button
          type="button"
          className="button button-sm"
          onClick={() => setCustomizing((value) => !value)}
          aria-expanded={customizing}
        >
          {customizing ? "Terminer la personnalisation" : "Personnaliser"}
        </button>
      </div>

      {customizing && (
        <div className="card dashboard-customize">
          <div className="card-body">
            <p className="small muted">
              Affichez, masquez et réordonnez les blocs de votre tableau de bord. Vos choix sont
              enregistrés sur votre compte.
            </p>
            <ul className="widget-manage-list">
              {widgets.map((widget, index) => (
                <li key={widget.id} className="widget-manage-row">
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={widget.visible}
                      onChange={() => toggle(widget.id)}
                    />
                    {DASHBOARD_WIDGET_LABELS[widget.id]}
                  </label>
                  <span className="widget-manage-actions">
                    <button
                      type="button"
                      className="button button-ghost button-sm"
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      aria-label={`Monter ${DASHBOARD_WIDGET_LABELS[widget.id]}`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="button button-ghost button-sm"
                      disabled={index === widgets.length - 1}
                      onClick={() => move(index, 1)}
                      aria-label={`Descendre ${DASHBOARD_WIDGET_LABELS[widget.id]}`}
                    >
                      ↓
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {query.isLoading && <Loading label="Chargement de votre espace…" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && visibleWidgets.length === 0 && (
        <EmptyState title="Tous les blocs sont masqués">
          Utilisez « Personnaliser » pour afficher de nouveau vos widgets.
        </EmptyState>
      )}
      {query.data && (
        <div className="dashboard-widgets">
          {visibleWidgets.map((widget) => (
            <DashboardWidget
              key={widget.id}
              id={widget.id}
              data={query.data}
              onHide={() => toggle(widget.id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function DashboardWidget({
  id,
  data,
  onHide,
}: {
  id: DashboardWidgetId;
  data: DashboardPayload;
  onHide: () => void;
}) {
  const header = (
    <div className="section-header widget-header">
      <h3>{DASHBOARD_WIDGET_LABELS[id]}</h3>
      <div className="widget-header-actions">
        {id === "favorites" && (
          <Link to="/favoris" className="text-link">
            Tout voir ({data.favoriteTotal})
          </Link>
        )}
        {id === "activity" && (
          <Link to="/historique" className="text-link">
            Tout l'historique
          </Link>
        )}
        <button
          type="button"
          className="link-button small"
          onClick={onHide}
          title="Masquer ce bloc (modifiable via Personnaliser)"
        >
          Masquer
        </button>
      </div>
    </div>
  );

  return (
    <section className="dashboard-widget" aria-label={DASHBOARD_WIDGET_LABELS[id]}>
      {header}
      {id === "resume" && <ResumeWidget data={data} />}
      {id === "recent_docs" && <RecentDocsWidget data={data} />}
      {id === "recent_articles" && <RecentArticlesWidget data={data} />}
      {id === "favorites" && <FavoritesWidget data={data} />}
      {id === "progress" && <ProgressWidget data={data} />}
      {id === "activity" && <ActivityWidget data={data} />}
    </section>
  );
}

function ResumeWidget({ data }: { data: DashboardPayload }) {
  if (data.resume.length === 0) {
    return (
      <EmptyState title="Aucune lecture en cours">
        Ouvrez une page de documentation ou un article : votre reprise de lecture apparaîtra ici.
      </EmptyState>
    );
  }
  return (
    <ul className="resume-list">
      {data.resume.map((item) => (
        <li key={`${item.resourceType}-${item.resourceId}`} className="resume-item">
          <div className="resume-info">
            <Link to={item.url} className="resume-title">
              {item.title}
            </Link>
            <span className="muted">
              {item.context} · lu {formatRelative(item.lastReadAt)}
            </span>
          </div>
          <div className="resume-progress" aria-hidden="true">
            <div style={{ width: `${Math.round((item.progress ?? 0) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function DocProgressList({ items }: { items: DashboardPayload["recentDocuments"] }) {
  return (
    <ul className="progress-list">
      {items.map((doc) => (
        <li key={doc.documentationId} className="progress-item">
          <div className="progress-item-main">
            <Link
              to={doc.resumeUrl ?? `/docs/${doc.techSlug}/${doc.docSlug}`}
              className="progress-title"
            >
              {doc.title}
            </Link>
            <span className="small muted">
              {doc.techName} · {doc.completedPages}/{doc.totalPages} page(s) terminée(s) ·{" "}
              {doc.percent}%{doc.status === "completed" ? " · terminé" : ""}
            </span>
          </div>
          <div className="resume-progress" aria-hidden="true">
            <div style={{ width: `${doc.percent}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function RecentDocsWidget({ data }: { data: DashboardPayload }) {
  if (data.recentDocuments.length === 0) {
    return <EmptyState title="Aucune documentation consultée récemment" />;
  }
  return <DocProgressList items={data.recentDocuments} />;
}

function RecentArticlesWidget({ data }: { data: DashboardPayload }) {
  if (data.recentArticles.length === 0) {
    return <EmptyState title="Aucun article consulté récemment" />;
  }
  return (
    <ul className="link-list">
      {data.recentArticles.map((item) => (
        <li key={item.resourceId}>
          <Link to={item.url} className="list-card">
            <span className="list-card-title">{item.title}</span>
            <span className="muted">Lu {formatRelative(item.lastViewedAt)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function FavoritesWidget({ data }: { data: DashboardPayload }) {
  if (data.favorites.length === 0) {
    return (
      <EmptyState title="Aucun favori">
        Ajoutez des documentations, pages ou articles à vos favoris pour les retrouver ici.
      </EmptyState>
    );
  }
  return (
    <ul className="link-list">
      {data.favorites.map((item) => (
        <li key={item.id}>
          <Link to={item.url} className="list-card">
            <span className="list-card-title">
              {item.title} <AccessBadge level={item.accessLevel} />
            </span>
            <span className="muted">{item.context}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ProgressWidget({ data }: { data: DashboardPayload }) {
  if (data.progress.length === 0) {
    return <EmptyState title="Aucune progression enregistrée" />;
  }
  return <DocProgressList items={data.progress} />;
}

function ActivityWidget({ data }: { data: DashboardPayload }) {
  if (data.activity.length === 0) {
    return <EmptyState title="Aucune activité récente" />;
  }
  return (
    <ul className="activity-list">
      {data.activity.map((item) => (
        <li key={item.id} className="activity-item">
          <Link to={item.url} className="activity-title">
            {item.title}
          </Link>
          <span className="small muted">
            {item.context} · {formatRelative(item.lastViewedAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}
