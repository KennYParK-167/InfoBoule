import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { ArticleSummary, CategoryItem, TagItem } from "@shared/types";
import { apiGet } from "../lib/api";
import { formatDate } from "../lib/format";
import { AccessBadge, EmptyState, ErrorBox, Loading } from "../components/ui";

export function ArticlesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const category = searchParams.get("category") ?? "";
  const tag = searchParams.get("tag") ?? "";

  const articlesQuery = useQuery({
    queryKey: ["articles", category, tag],
    queryFn: () => apiGet<{ articles: ArticleSummary[] }>("/articles", { category, tag }),
  });
  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => apiGet<{ categories: CategoryItem[] }>("/categories"),
  });
  const tagsQuery = useQuery({
    queryKey: ["tags"],
    queryFn: () => apiGet<{ tags: TagItem[] }>("/tags"),
  });

  const updateFilter = (key: "category" | "tag", value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || next.get(key) === value) next.delete(key);
    else next.set(key, value);
    setSearchParams(next);
  };

  return (
    <div className="page">
      <header className="page-header">
        <p className="eyebrow">Publications</p>
        <h1>Articles</h1>
        <p className="lead">Articles techniques, retours d'expérience et guides pratiques.</p>
      </header>

      <div className="filters">
        <div className="filter-group" role="group" aria-label="Filtrer par catégorie">
          <span className="filter-label">Catégories</span>
          <div className="chip-row">
            <button
              type="button"
              className={`chip${category === "" ? " active" : ""}`}
              aria-pressed={category === ""}
              onClick={() => updateFilter("category", "")}
            >
              Toutes
            </button>
            {(categoriesQuery.data?.categories ?? []).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`chip${category === item.slug ? " active" : ""}`}
                aria-pressed={category === item.slug}
                onClick={() => updateFilter("category", item.slug)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>
        {(tagsQuery.data?.tags.length ?? 0) > 0 && (
          <div className="filter-group" role="group" aria-label="Filtrer par tag">
            <span className="filter-label">Tags</span>
            <div className="chip-row">
              <button
                type="button"
                className={`chip${tag === "" ? " active" : ""}`}
                aria-pressed={tag === ""}
                onClick={() => updateFilter("tag", "")}
              >
                Tous
              </button>
              {(tagsQuery.data?.tags ?? []).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`chip${tag === item.slug ? " active" : ""}`}
                  aria-pressed={tag === item.slug}
                  onClick={() => updateFilter("tag", item.slug)}
                >
                  #{item.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {articlesQuery.isLoading && <Loading />}
      {articlesQuery.isError && <ErrorBox error={articlesQuery.error} onRetry={() => void articlesQuery.refetch()} />}
      {articlesQuery.data &&
        (articlesQuery.data.articles.length === 0 ? (
          <EmptyState title="Aucun article ne correspond à ces filtres." />
        ) : (
          <ul className="article-list">
            {articlesQuery.data.articles.map((article) => (
              <li key={article.id} className="card article-card">
                <Link to={`/articles/${article.slug}`} className="article-card-link">
                  <h2>{article.title}</h2>
                </Link>
                <p className="article-card-meta muted">
                  <AccessBadge level={article.accessLevel} />
                  <span>{formatDate(article.publishedAt)}</span>
                </p>
                {article.excerpt && <p>{article.excerpt}</p>}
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
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
