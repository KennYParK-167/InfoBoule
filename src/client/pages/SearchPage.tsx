import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { SearchResult } from "@shared/types";
import { apiGet } from "../lib/api";
import { AccessBadge, EmptyState, ErrorBox, Loading } from "../components/ui";

const TYPE_LABELS: Record<SearchResult["type"], string> = {
  page: "Documentation",
  article: "Article",
  technology: "Technologie",
};

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = (searchParams.get("q") ?? "").trim();
  const [input, setInput] = useState(q);

  useEffect(() => {
    setInput(q);
  }, [q]);

  const query = useQuery({
    queryKey: ["search", q],
    queryFn: () => apiGet<{ results: SearchResult[] }>("/search", { q }),
    enabled: q.length >= 2,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = input.trim();
    setSearchParams(trimmed ? { q: trimmed } : {});
  };

  return (
    <div className="page">
      <header className="page-header">
        <p className="eyebrow">Recherche</p>
        <h1>Rechercher</h1>
        <p className="lead">
          Recherche plein texte (français) dans les documentations et articles publiés, filtrée
          selon vos droits d'accès.
        </p>
      </header>

      <form className="search-page-form" role="search" onSubmit={submit}>
        <label htmlFor="search-page-input" className="sr-only">
          Termes de recherche
        </label>
        <input
          id="search-page-input"
          type="search"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ex. : transaction, index, cache…"
          autoFocus
        />
        <button type="submit" className="button button-primary">
          Rechercher
        </button>
      </form>

      {q.length > 0 && q.length < 2 && <p className="muted">Saisissez au moins 2 caractères.</p>}
      {query.isFetching && <Loading label="Recherche en cours…" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && !query.isFetching && (
        <>
          <p className="muted search-count" role="status">
            {query.data.results.length} résultat(s) pour « {q} »
          </p>
          {query.data.results.length === 0 ? (
            <EmptyState title="Aucun résultat.">
              Essayez des termes plus généraux ou vérifiez l'orthographe.
            </EmptyState>
          ) : (
            <ul className="search-results">
              {query.data.results.map((result) => (
                <li key={`${result.type}-${result.url}`} className="card search-result">
                  <div className="search-result-top">
                    <span className="search-type">{TYPE_LABELS[result.type]}</span>
                    {result.accessLevel && <AccessBadge level={result.accessLevel} />}
                  </div>
                  <h2>
                    <Link to={result.url}>{result.title}</Link>
                  </h2>
                  {result.context && <p className="muted small">{result.context}</p>}
                  {result.snippet && (
                    <p className="search-snippet" dangerouslySetInnerHTML={{ __html: result.snippet }} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
