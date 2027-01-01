import { Outlet, useOutletContext, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { DocumentationTree } from "@shared/types";
import { apiGet } from "../lib/api";
import { DocSidebar } from "../components/DocSidebar";
import { ErrorBox, Loading } from "../components/ui";

interface DocsContext {
  tree: DocumentationTree;
}

export function useDocsContext(): DocsContext {
  return useOutletContext<DocsContext>();
}

export function DocsLayout() {
  const { techSlug = "", docSlug = "" } = useParams();
  const query = useQuery({
    queryKey: ["doc-tree", techSlug, docSlug],
    queryFn: () => apiGet<DocumentationTree>(`/docs/${encodeURIComponent(techSlug)}/${encodeURIComponent(docSlug)}`),
    retry: false,
  });

  if (query.isLoading) return <Loading label="Chargement de la documentation…" />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data) return null;

  return (
    <div className="reader-layout">
      <DocSidebar tree={query.data} />
      <div className="reader-main">
        <Outlet context={{ tree: query.data } satisfies DocsContext} />
      </div>
    </div>
  );
}
