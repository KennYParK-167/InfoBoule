import {
  useMemo,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { IdeTreePayload } from "@shared/types";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookIcon,
  ChevronDownIcon,
  CodeIcon,
  CopyIcon,
  FileTextIcon,
  LayersIcon,
  MoveIcon,
  PencilIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
} from "../../components/icons";
import {
  filterTree,
  reorderedIds,
  tabKey,
  type IdeKind,
  type FlatIdeItem,
} from "./ideModel";

interface IdeExplorerProps {
  tree: IdeTreePayload | undefined;
  loading: boolean;
  error: string | null;
  query: string;
  onQueryChange: (value: string) => void;
  expanded: Set<string>;
  onToggleExpanded: (key: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  selected: { kind: IdeKind; id: string } | null;
  onOpen: (kind: IdeKind, id: string) => void;
  onCreate: (kind: IdeKind, parentId?: string) => void;
  onRename: (kind: IdeKind, id: string) => void;
  onMove: (kind: IdeKind, id: string) => void;
  onDuplicate: (kind: IdeKind, id: string) => void;
  onDelete: (kind: IdeKind, id: string) => void;
  onReorder: (
    kind: "technology" | "documentation" | "chapter" | "page",
    parentId: string | null,
    ids: string[],
  ) => void;
  onRetry: () => void;
  onOpenMedia: () => void;
  onQuickOpen: () => void;
}

function RowActions({
  kind,
  id,
  onCreate,
  onRename,
  onMove,
  onDuplicate,
  onDelete,
  canMove,
}: {
  kind: IdeKind;
  id: string;
  onCreate: (kind: IdeKind, parentId?: string) => void;
  onRename: (kind: IdeKind, id: string) => void;
  onMove: (kind: IdeKind, id: string) => void;
  onDuplicate: (kind: IdeKind, id: string) => void;
  onDelete: (kind: IdeKind, id: string) => void;
  canMove: boolean;
}) {
  const stop = (event: ReactMouseEvent) => event.stopPropagation();
  const childKind: IdeKind | null =
    kind === "technology"
      ? "documentation"
      : kind === "documentation"
        ? "chapter"
        : kind === "chapter"
          ? "page"
          : null;
  return (
    <span className="ide-row-actions" onClick={stop}>
      {childKind && (
        <button
          type="button"
          className="ide-icon-button"
          title={
            childKind === "documentation"
              ? "Nouvelle documentation"
              : childKind === "chapter"
                ? "Nouveau chapitre"
                : "Nouvelle page"
          }
          aria-label={
            childKind === "documentation"
              ? "Nouvelle documentation"
              : childKind === "chapter"
                ? "Nouveau chapitre"
                : "Nouvelle page"
          }
          onClick={(event) => {
            event.stopPropagation();
            onCreate(childKind, id);
          }}
        >
          <PlusIcon width={13} height={13} />
        </button>
      )}
      <button
        type="button"
        className="ide-icon-button"
        title="Renommer (F2)"
        aria-label="Renommer"
        onClick={(event) => {
          event.stopPropagation();
          onRename(kind, id);
        }}
      >
        <PencilIcon width={13} height={13} />
      </button>
      {canMove && (
        <button
          type="button"
          className="ide-icon-button"
          title="Déplacer"
          aria-label="Déplacer"
          onClick={(event) => {
            event.stopPropagation();
            onMove(kind, id);
          }}
        >
          <MoveIcon width={13} height={13} />
        </button>
      )}
      <button
        type="button"
        className="ide-icon-button"
        title="Dupliquer"
        aria-label="Dupliquer"
        onClick={(event) => {
          event.stopPropagation();
          onDuplicate(kind, id);
        }}
      >
        <CopyIcon width={13} height={13} />
      </button>
      <button
        type="button"
        className="ide-icon-button ide-icon-danger"
        title="Supprimer"
        aria-label="Supprimer"
        onClick={(event) => {
          event.stopPropagation();
          onDelete(kind, id);
        }}
      >
        <TrashIcon width={13} height={13} />
      </button>
    </span>
  );
}

export function IdeExplorer({
  tree,
  loading,
  error,
  query,
  onQueryChange,
  expanded,
  onToggleExpanded,
  onExpandAll,
  onCollapseAll,
  selected,
  onOpen,
  onCreate,
  onRename,
  onMove,
  onDuplicate,
  onDelete,
  onReorder,
  onRetry,
  onOpenMedia,
  onQuickOpen,
}: IdeExplorerProps) {
  const searching = query.trim().length > 0;
  const filtered = useMemo(
    () =>
      tree
        ? searching
          ? filterTree(tree, query)
          : { technologies: tree.technologies, articles: tree.articles }
        : null,
    [tree, query, searching],
  );
  const isExpanded = (key: string) => searching || expanded.has(key);
  const rowKeyDown = (kind: IdeKind, id: string) => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const key = tabKey(kind, id);
    const expandable = kind !== "page" && kind !== "article";
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(kind, id);
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      onRename(kind, id);
      return;
    }
    if (event.key === "ArrowRight" && expandable) {
      event.preventDefault();
      if (!isExpanded(key)) onToggleExpanded(key);
      return;
    }
    if (event.key === "ArrowLeft" && expandable) {
      event.preventDefault();
      if (isExpanded(key) && !searching) onToggleExpanded(key);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const container = event.currentTarget.closest(".ide-explorer-scroll");
      if (!container) return;
      const rows = Array.from(container.querySelectorAll<HTMLElement>('[role="treeitem"]'));
      const index = rows.indexOf(event.currentTarget);
      if (index < 0) return;
      event.preventDefault();
      const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
      next?.focus();
    }
  };

  const renderOrderButtons = (
    kind: "documentation" | "chapter" | "page",
    parentId: string | null,
    ids: string[],
    id: string,
  ) => {
    const index = ids.indexOf(id);
    return (
      <>
        <button
          type="button"
          className="ide-icon-button"
          title="Monter"
          aria-label="Monter"
          disabled={index <= 0}
          onClick={(event) => {
            event.stopPropagation();
            const next = reorderedIds(ids, id, -1);
            if (next) onReorder(kind, parentId, next);
          }}
        >
          <ArrowUpIcon width={12} height={12} />
        </button>
        <button
          type="button"
          className="ide-icon-button"
          title="Descendre"
          aria-label="Descendre"
          disabled={index === ids.length - 1}
          onClick={(event) => {
            event.stopPropagation();
            const next = reorderedIds(ids, id, 1);
            if (next) onReorder(kind, parentId, next);
          }}
        >
          <ArrowDownIcon width={12} height={12} />
        </button>
      </>
    );
  };

  return (
    <aside className="ide-explorer" aria-label="Explorateur de contenus">
      <div className="ide-explorer-header">
        <span className="ide-panel-title">Explorateur</span>
        <div className="ide-explorer-header-actions">
          <details className="ide-dropdown">
            <summary className="ide-icon-button" title="Créer un contenu" aria-label="Créer un contenu">
              <PlusIcon width={14} height={14} />
            </summary>
            <div className="ide-dropdown-menu">
              <button type="button" onClick={() => onCreate("technology")}>
                Nouvelle technologie
              </button>
              <button type="button" onClick={() => onCreate("documentation")}>
                Nouvelle documentation
              </button>
              <button type="button" onClick={() => onCreate("chapter")}>
                Nouveau chapitre
              </button>
              <button type="button" onClick={() => onCreate("page")}>
                Nouvelle page
              </button>
              <button type="button" onClick={() => onCreate("article")}>
                Nouvel article
              </button>
            </div>
          </details>
          <button
            type="button"
            className="ide-icon-button"
            title="Recherche rapide (Ctrl+P)"
            aria-label="Recherche rapide"
            onClick={onQuickOpen}
          >
            <SearchIcon width={14} height={14} />
          </button>
          <button
            type="button"
            className="ide-icon-button"
            title="Tout développer"
            aria-label="Tout développer"
            onClick={onExpandAll}
          >
            <ChevronDownIcon width={14} height={14} />
          </button>
          <button
            type="button"
            className="ide-icon-button"
            title="Tout réduire"
            aria-label="Tout réduire"
            onClick={onCollapseAll}
          >
            <LayersIcon width={14} height={14} />
          </button>
        </div>
      </div>

      <div className="ide-explorer-search">
        <SearchIcon width={14} height={14} />
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Rechercher dans l'arborescence…"
          aria-label="Rechercher un élément dans l'arborescence"
        />
      </div>

      <div className="ide-explorer-scroll">
        {loading && <p className="ide-explorer-message">Chargement de l'arborescence…</p>}
        {error && (
          <div className="ide-explorer-message">
            <p className="form-error">{error}</p>
            <button type="button" className="button button-sm" onClick={onRetry}>
              <RefreshIcon width={13} height={13} /> Réessayer
            </button>
          </div>
        )}
        {!loading && !error && filtered && (
          <>
            <div className="ide-tree-section-label">
              <span>Technologies &amp; documentations</span>
            </div>
            {filtered.technologies.length === 0 && (
              <p className="ide-explorer-message muted">
                {searching ? "Aucune correspondance." : "Aucune technologie pour le moment."}
              </p>
            )}
            <div role="tree" aria-label="Technologies et documentations">
            {filtered.technologies.map((tech) => {
              const techKey = tabKey("technology", tech.id);
              const techOpen = isExpanded(techKey);
              const docIds = tech.documentations.map((doc) => doc.id);
              return (
                <div key={tech.id} className="ide-tree-group" role="none">
                  <div
                    className={`ide-tree-row depth-0${selected?.kind === "technology" && selected.id === tech.id ? " is-selected" : ""}`}
                    role="treeitem"
                    aria-selected={selected?.kind === "technology" && selected.id === tech.id}
                    tabIndex={0}
                    onClick={() => onOpen("technology", tech.id)}
                    onKeyDown={rowKeyDown("technology", tech.id)}
                  >
                    <button
                      type="button"
                      className={`ide-twisty${techOpen ? " is-open" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onToggleExpanded(techKey);
                      }}
                      aria-label={techOpen ? "Réduire" : "Développer"}
                      aria-expanded={techOpen}
                    >
                      <ChevronDownIcon width={12} height={12} />
                    </button>
                    <BookIcon width={14} height={14} className="ide-node-icon" />
                    <span className="ide-node-label" title={`${tech.name} (${tech.slug})`}>
                      {tech.name}
                    </span>
                    <RowActions
                      kind="technology"
                      id={tech.id}
                      onCreate={onCreate}
                      onRename={onRename}
                      onMove={onMove}
                      onDuplicate={onDuplicate}
                      onDelete={onDelete}
                      canMove={false}
                    />
                  </div>
                  {techOpen && (
                    <div className="ide-tree-children" role="group">
                      {tech.documentations.length === 0 && (
                        <p className="ide-tree-empty depth-1">Aucune documentation</p>
                      )}
                      {tech.documentations.map((doc) => {
                        const docKey = tabKey("documentation", doc.id);
                        const docOpen = isExpanded(docKey);
                        const chapterIds = doc.chapters.map((chapter) => chapter.id);
                        return (
                          <div key={doc.id} role="group">
                            <div
                              className={`ide-tree-row depth-1${selected?.kind === "documentation" && selected.id === doc.id ? " is-selected" : ""}`}
                              role="treeitem"
                              aria-selected={selected?.kind === "documentation" && selected.id === doc.id}
                              tabIndex={0}
                              onClick={() => onOpen("documentation", doc.id)}
                              onKeyDown={rowKeyDown("documentation", doc.id)}
                            >
                              <button
                                type="button"
                                className={`ide-twisty${docOpen ? " is-open" : ""}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onToggleExpanded(docKey);
                                }}
                                aria-label={docOpen ? "Réduire" : "Développer"}
                                aria-expanded={docOpen}
                              >
                                <ChevronDownIcon width={12} height={12} />
                              </button>
                              <LayersIcon width={14} height={14} className="ide-node-icon" />
                              <span className="ide-node-label" title={`${doc.title} (${doc.slug})`}>
                                {doc.title}
                              </span>
                              {doc.status !== "published" && (
                                <span className="ide-node-flag" title="Documentation non publiée">
                                  {doc.status === "archived" ? "arch." : "brouillon"}
                                </span>
                              )}
                              <span className="ide-row-actions">
                                {renderOrderButtons("documentation", tech.id, docIds, doc.id)}
                              </span>
                              <RowActions
                                kind="documentation"
                                id={doc.id}
                                onCreate={onCreate}
                                onRename={onRename}
                                onMove={onMove}
                                onDuplicate={onDuplicate}
                                onDelete={onDelete}
                                canMove
                              />
                            </div>
                            {docOpen && (
                              <div className="ide-tree-children" role="group">
                                {doc.chapters.length === 0 && (
                                  <p className="ide-tree-empty depth-2">Aucun chapitre</p>
                                )}
                                {doc.chapters.map((chapter) => {
                                  const chapterKey = tabKey("chapter", chapter.id);
                                  const chapterOpen = isExpanded(chapterKey);
                                  const pageIds = chapter.pages.map((page) => page.id);
                                  return (
                                    <div key={chapter.id} role="group">
                                      <div
                                        className={`ide-tree-row depth-2${selected?.kind === "chapter" && selected.id === chapter.id ? " is-selected" : ""}`}
                                        role="treeitem"
                                        aria-selected={selected?.kind === "chapter" && selected.id === chapter.id}
                                        tabIndex={0}
                                        onClick={() => onOpen("chapter", chapter.id)}
                                        onKeyDown={rowKeyDown("chapter", chapter.id)}
                                      >
                                        <button
                                          type="button"
                                          className={`ide-twisty${chapterOpen ? " is-open" : ""}`}
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            onToggleExpanded(chapterKey);
                                          }}
                                          aria-label={chapterOpen ? "Réduire" : "Développer"}
                                          aria-expanded={chapterOpen}
                                        >
                                          <ChevronDownIcon width={12} height={12} />
                                        </button>
                                        <LayersIcon width={14} height={14} className="ide-node-icon" />
                                        <span className="ide-node-label" title={`${chapter.title} (${chapter.slug})`}>
                                          {chapter.title}
                                        </span>
                                        <span className="ide-row-actions">
                                          {renderOrderButtons("chapter", doc.id, chapterIds, chapter.id)}
                                        </span>
                                        <RowActions
                                          kind="chapter"
                                          id={chapter.id}
                                          onCreate={onCreate}
                                          onRename={onRename}
                                          onMove={onMove}
                                          onDuplicate={onDuplicate}
                                          onDelete={onDelete}
                                          canMove
                                        />
                                      </div>
                                      {chapterOpen && (
                                        <div className="ide-tree-children" role="group">
                                          {chapter.pages.length === 0 && (
                                            <p className="ide-tree-empty depth-3">Aucune page</p>
                                          )}
                                          {chapter.pages.map((page) => (
                                            <div
                                              key={page.id}
                                              className={`ide-tree-row depth-3${selected?.kind === "page" && selected.id === page.id ? " is-selected" : ""}`}
                                              role="treeitem"
                                              aria-selected={selected?.kind === "page" && selected.id === page.id}
                                              tabIndex={0}
                                              onClick={() => onOpen("page", page.id)}
                                              onKeyDown={rowKeyDown("page", page.id)}
                                            >
                                              <FileTextIcon width={14} height={14} className="ide-node-icon" />
                                              <span className="ide-node-label" title={`${page.title} (${page.slug})`}>
                                                {page.title}
                                              </span>
                                              <span
                                                className={`ide-status-dot status-${page.status}`}
                                                title={page.status === "published" ? "Publiée" : "Brouillon"}
                                              />
                                              <span className="ide-row-actions">
                                                {renderOrderButtons("page", chapter.id, pageIds, page.id)}
                                              </span>
                                              <RowActions
                                                kind="page"
                                                id={page.id}
                                                onCreate={onCreate}
                                                onRename={onRename}
                                                onMove={onMove}
                                                onDuplicate={onDuplicate}
                                                onDelete={onDelete}
                                                canMove
                                              />
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            </div>

            <div className="ide-tree-section-label">
              <span>Articles</span>
              <button
                type="button"
                className="ide-icon-button"
                title="Nouvel article"
                aria-label="Nouvel article"
                onClick={() => onCreate("article")}
              >
                <PlusIcon width={13} height={13} />
              </button>
            </div>
            {filtered.articles.length === 0 && (
              <p className="ide-explorer-message muted">
                {searching ? "Aucun article correspondant." : "Aucun article pour le moment."}
              </p>
            )}
            <div role="tree" aria-label="Articles">
            {filtered.articles.map((article) => (
              <div
                key={article.id}
                className={`ide-tree-row depth-0${selected?.kind === "article" && selected.id === article.id ? " is-selected" : ""}`}
                role="treeitem"
                aria-selected={selected?.kind === "article" && selected.id === article.id}
                tabIndex={0}
                onClick={() => onOpen("article", article.id)}
                onKeyDown={rowKeyDown("article", article.id)}
              >
                <FileTextIcon width={14} height={14} className="ide-node-icon" />
                <span className="ide-node-label" title={`${article.title} (${article.slug})`}>
                  {article.title}
                </span>
                <span
                  className={`ide-status-dot status-${article.status}`}
                  title={article.status === "published" ? "Publié" : "Brouillon"}
                />
                <RowActions
                  kind="article"
                  id={article.id}
                  onCreate={onCreate}
                  onRename={onRename}
                  onMove={onMove}
                  onDuplicate={onDuplicate}
                  onDelete={onDelete}
                  canMove={false}
                />
              </div>
            ))}
            </div>
          </>
        )}
        {tree && (
          <div className="ide-tree-section-label">
            <span>Ressources</span>
          </div>
        )}
        {tree && (
          <button type="button" className="ide-tree-row ide-tree-media-row depth-0" onClick={onOpenMedia}>
            <CodeIcon width={14} height={14} className="ide-node-icon" />
            <span className="ide-node-label">Médias</span>
            <span className="ide-count-badge" title="Médias au total">
              {tree.mediaCount}
            </span>
            {tree.mediaUnusedCount > 0 && (
              <span className="ide-count-badge ide-count-warning" title="Médias non utilisés">
                {tree.mediaUnusedCount} libres
              </span>
            )}
          </button>
        )}
      </div>
    </aside>
  );
}

export type { FlatIdeItem };
