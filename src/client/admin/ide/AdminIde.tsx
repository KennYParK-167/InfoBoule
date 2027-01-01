import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AdminArticleDetail,
  AdminPageDetail,
  CategoryItem,
  IdeTreePayload,
  TagItem,
} from "@shared/types";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, errorMessage } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { useToast } from "../../lib/toast";
import { AccessBadge, ErrorBox, Loading, StatusBadge } from "../../components/ui";
import {
  CheckIcon,
  ClockIcon,
  CodeIcon,
  FileTextIcon,
  ImageIcon,
  KeyboardIcon,
  LayersIcon,
  LayoutIcon,
  PlusIcon,
  SaveIcon,
  SearchIcon,
} from "../../components/icons";
import { IdeExplorer } from "./IdeExplorer";
import {
  IdeCreateDialog,
  IdeDeleteDialog,
  IdeMoveDialog,
  IdeQuickOpen,
  IdeRenameDialog,
  IdeShortcutsDialog,
} from "./IdeDialogs";
import { IdeMarkdownEditor } from "./IdeMarkdownEditor";
import { IdeProperties } from "./IdeProperties";
import { IdeHistoryPanel } from "./IdeHistoryPanel";
import { IdeMediaPanel } from "./IdeMediaPanel";
import {
  applyAutoPayload,
  articleDataFromDetail,
  autoBodyForCompare,
  buildAutoPayload,
  chapterDataFromNode,
  clearRecent,
  defaultDataForKind,
  descendantTabKeys,
  documentationDataFromNode,
  findArticle,
  findChapter,
  findDocumentation,
  findPage,
  findTechnology,
  flattenTree,
  isDirty,
  loadBackups,
  loadRecent,
  pageDataFromDetail,
  parseTabKey,
  pushRecent,
  removeBackup,
  saveBackup,
  snapshot,
  storageGet,
  storageSet,
  tabKey,
  technologyDataFromNode,
  toApiScheduledAt,
  SLUG_VALID,
  type IdeArticleData,
  type IdeChapterData,
  type IdeData,
  type IdeDocumentationData,
  type IdeKind,
  type IdePageData,
  type IdeRecentItem,
  type IdeTab,
  type LocalBackupEntry,
  type SavePayloadOptions,
  type IdeTechnologyData,
} from "./ideModel";

const KIND_LABELS: Record<IdeKind, string> = {
  technology: "Technologie",
  documentation: "Documentation",
  chapter: "Chapitre",
  page: "Page",
  article: "Article",
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function tabLabel(tab: IdeTab): string {
  if (tab.kind === "technology") {
    return ((tab.data as IdeTechnologyData).name || tab.title || "Technologie").trim();
  }
  return ((tab.data as { title?: string }).title || tab.title || "Document").trim();
}

function dataTitle(kind: IdeKind, data: unknown): string {
  if (kind === "technology") return (data as IdeTechnologyData).name;
  return (data as { title: string }).title;
}

function normalizeForSave(kind: IdeKind, data: unknown): IdeData {
  if (kind === "chapter") {
    const d = data as IdeChapterData;
    return { ...d, title: d.title.trim(), slug: d.slug.trim() };
  }
  if (kind === "documentation") {
    const d = data as IdeDocumentationData;
    return { ...d, title: d.title.trim(), slug: d.slug.trim(), description: d.description.trim() };
  }
  if (kind === "technology") {
    const d = data as IdeTechnologyData;
    return {
      ...d,
      name: d.name.trim(),
      slug: d.slug.trim(),
      description: d.description.trim(),
    };
  }
  return data as IdeData;
}

function buildSavePayload(
  kind: IdeKind,
  data: unknown,
  options?: SavePayloadOptions,
): Record<string, unknown> | string {
  if (kind === "page") {
    const d = data as IdePageData;
    if (!d.title.trim()) return "Le titre est obligatoire.";
    if (!SLUG_VALID.test(d.slug.trim())) return "Slug invalide (minuscules, chiffres et tirets).";
    return {
      title: d.title.trim(),
      slug: d.slug.trim(),
      contentMd: d.contentMd,
      accessLevel: d.accessLevel,
      status: d.status,
      sortOrder: d.sortOrder,
      chapterId: d.chapterId,
      scheduledAt: toApiScheduledAt(d.scheduledAt),
      ...(!options?.force && d.updatedAt ? { expectedUpdatedAt: d.updatedAt } : {}),
    };
  }
  if (kind === "article") {
    const d = data as IdeArticleData;
    if (!d.title.trim()) return "Le titre est obligatoire.";
    if (!SLUG_VALID.test(d.slug.trim())) return "Slug invalide (minuscules, chiffres et tirets).";
    if (d.excerpt.trim().length > 500) return "Extrait trop long (500 caractères max).";
    return {
      title: d.title.trim(),
      slug: d.slug.trim(),
      excerpt: d.excerpt.trim() || null,
      contentMd: d.contentMd,
      accessLevel: d.accessLevel,
      status: d.status,
      categoryIds: d.categoryIds,
      tagIds: d.tagIds,
      scheduledAt: toApiScheduledAt(d.scheduledAt),
      ...(!options?.force && d.updatedAt ? { expectedUpdatedAt: d.updatedAt } : {}),
    };
  }
  if (kind === "chapter") {
    const d = data as IdeChapterData;
    if (!d.title.trim()) return "Le titre est obligatoire.";
    if (!SLUG_VALID.test(d.slug.trim())) return "Slug invalide (minuscules, chiffres et tirets).";
    return {
      title: d.title.trim(),
      slug: d.slug.trim(),
      sortOrder: d.sortOrder,
      documentationId: d.documentationId,
    };
  }
  if (kind === "documentation") {
    const d = data as IdeDocumentationData;
    if (!d.title.trim()) return "Le titre est obligatoire.";
    if (!SLUG_VALID.test(d.slug.trim())) return "Slug invalide (minuscules, chiffres et tirets).";
    if (d.description.trim().length > 1000) return "Description trop longue (1000 caractères max).";
    return {
      technologyId: d.technologyId,
      title: d.title.trim(),
      slug: d.slug.trim(),
      description: d.description.trim() || null,
      accessLevel: d.accessLevel,
      status: d.status,
      sortOrder: d.sortOrder,
    };
  }
  const d = data as IdeTechnologyData;
  if (!d.name.trim()) return "Le nom est obligatoire.";
  if (!SLUG_VALID.test(d.slug.trim())) return "Slug invalide (minuscules, chiffres et tirets).";
  if (d.description.trim().length > 500) return "Description trop longue (500 caractères max).";
  return {
    name: d.name.trim(),
    slug: d.slug.trim(),
    description: d.description.trim() || null,
    sortOrder: d.sortOrder,
  };
}

export function AdminIde() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const tabsRef = useRef<IdeTab[]>([]);
  const hydratingRef = useRef<Set<string>>(new Set());
  const saveQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const retryTimersRef = useRef<Map<string, number>>(new Map());

  const treeQuery = useQuery({
    queryKey: ["ide-tree"],
    queryFn: () => apiGet<IdeTreePayload>("/admin/ide/tree"),
  });
  const getTree = () => queryClient.getQueryData<IdeTreePayload>(["ide-tree"]);

  const [tabs, setTabs] = useState<IdeTab[]>([]);
  tabsRef.current = tabs;
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const restoredRef = useRef(false);

  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const stored = storageGet<string[]>("expanded", []);
    return new Set(Array.isArray(stored) ? stored : []);
  });
  const [explorerQuery, setExplorerQuery] = useState("");
  const [selected, setSelected] = useState<{ kind: IdeKind; id: string } | null>(null);

  const [leftVisible, setLeftVisible] = useState(() => storageGet<boolean>("panel.leftVisible", true));
  const [rightVisible, setRightVisible] = useState(() => storageGet<boolean>("panel.rightVisible", true));
  const [leftWidth, setLeftWidth] = useState(() => clamp(storageGet<number>("panel.leftWidth", 290), 180, 520));
  const [rightWidth, setRightWidth] = useState(() => clamp(storageGet<number>("panel.rightWidth", 340), 240, 640));
  const [rightPanel, setRightPanel] = useState<"properties" | "media" | "history" | "recent">("properties");

  const [recent, setRecent] = useState<IdeRecentItem[]>(() => loadRecent());
  const [backups, setBackups] = useState<Record<string, LocalBackupEntry>>(() => loadBackups());
  const [quickOpen, setQuickOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [createState, setCreateState] = useState<{ open: boolean; kind: IdeKind | null; parentId?: string }>({
    open: false,
    kind: null,
  });
  const [renameState, setRenameState] = useState<{
    kind: IdeKind;
    id: string;
    title: string;
    slug: string;
  } | null>(null);
  const [renamePending, setRenamePending] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [moveState, setMoveState] = useState<{
    kind: IdeKind;
    id: string;
    parentId: string;
  } | null>(null);
  const [movePending, setMovePending] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [deleteState, setDeleteState] = useState<{ kind: IdeKind; id: string; title: string } | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const activeTab = tabs.find((tab) => tab.key === activeKey) ?? null;
  const activeIsDoc = activeTab?.kind === "page" || activeTab?.kind === "article";

  const categoriesQuery = useQuery({
    queryKey: ["admin-categories"],
    queryFn: () => apiGet<{ categories: CategoryItem[] }>("/admin/categories"),
    enabled: activeTab?.kind === "article",
  });
  const tagsQuery = useQuery({
    queryKey: ["admin-tags"],
    queryFn: () => apiGet<{ tags: TagItem[] }>("/admin/tags"),
    enabled: activeTab?.kind === "article",
  });

  const flatItems = useMemo(
    () => (treeQuery.data ? flattenTree(treeQuery.data) : []),
    [treeQuery.data],
  );

  // --- Persistance des panneaux ------------------------------------------
  useEffect(() => {
    storageSet("expanded", [...expanded]);
  }, [expanded]);
  useEffect(() => {
    storageSet("panel.leftVisible", leftVisible);
  }, [leftVisible]);
  useEffect(() => {
    storageSet("panel.rightVisible", rightVisible);
  }, [rightVisible]);
  useEffect(() => {
    if (!restored) return;
    storageSet("openTabs", tabs.map((tab) => tab.key));
    storageSet("activeKey", activeKey);
  }, [restored, tabs, activeKey]);

  // --- Aides arborescence ------------------------------------------------
  const nodeData = (kind: IdeKind, id: string, tree: IdeTreePayload): { title: string; data: import("./ideModel").IdeData } | null => {
    if (kind === "technology") {
      const tech = findTechnology(tree, id);
      return tech ? { title: tech.name, data: technologyDataFromNode(tech) } : null;
    }
    if (kind === "documentation") {
      const found = findDocumentation(tree, id);
      return found ? { title: found.doc.title, data: documentationDataFromNode(found.doc) } : null;
    }
    if (kind === "chapter") {
      const found = findChapter(tree, id);
      return found ? { title: found.chapter.title, data: chapterDataFromNode(found.chapter) } : null;
    }
    if (kind === "page") {
      const found = findPage(tree, id);
      return found ? { title: found.page.title, data: defaultDataForKind("page") } : null;
    }
    const article = findArticle(tree, id);
    return article ? { title: article.title, data: defaultDataForKind("article") } : null;
  };

  const revealInTree = (kind: IdeKind, id: string, tree: IdeTreePayload | undefined) => {
    if (!tree) return;
    const keys: string[] = [];
    if (kind === "page") {
      const found = findPage(tree, id);
      if (found) {
        keys.push(tabKey("technology", found.tech.id), tabKey("documentation", found.doc.id), tabKey("chapter", found.chapter.id));
      }
    } else if (kind === "chapter") {
      const found = findChapter(tree, id);
      if (found) keys.push(tabKey("technology", found.tech.id), tabKey("documentation", found.doc.id));
    } else if (kind === "documentation") {
      const found = findDocumentation(tree, id);
      if (found) keys.push(tabKey("technology", found.tech.id));
    }
    if (keys.length > 0) {
      setExpanded((prev) => {
        const next = new Set(prev);
        for (const key of keys) next.add(key);
        return next;
      });
    }
  };

  const refreshBackups = () => setBackups(loadBackups());

  const clearRetryTimer = (key: string) => {
    const timer = retryTimersRef.current.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      retryTimersRef.current.delete(key);
    }
  };

  const setRecentAndPersist = (updater: (current: IdeRecentItem[]) => IdeRecentItem[]) => {
    setRecent((current) => {
      const next = updater(current);
      storageSet("recent", next);
      return next;
    });
  };

  const updateRecentTitle = (key: string, title: string) => {
    if (!title) return;
    setRecentAndPersist((current) =>
      current.map((item) => (item.key === key ? { ...item, title } : item)),
    );
  };

  // --- Sauvegarde locale (récupération après interruption) --------------
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const tab of tabs) {
        if (tab.loading || tab.error) continue;
        // Une sauvegarde locale proposée à la récupération ne doit pas être
        // écrasée ni supprimée tant que l'utilisateur n'a pas tranché.
        if (tab.recovery) continue;
        if (isDirty(tab)) saveBackup(tab.key, tab.data);
        else removeBackup(tab.key);
      }
      refreshBackups();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [tabs]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      const dirtyTabs = tabsRef.current.filter((tab) => !tab.loading && !tab.error && isDirty(tab));
      if (dirtyTabs.length === 0) return;
      for (const tab of dirtyTabs) saveBackup(tab.key, tab.data);
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, []);

  useEffect(() => {
    const timers = retryTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  // Quitte l'IDE par navigation interne : conserve les modifications en cours
  // dans localStorage avant que le composant ne soit démonté.
  useEffect(() => {
    return () => {
      for (const tab of tabsRef.current) {
        if (tab.loading || tab.error || tab.recovery) continue;
        if (isDirty(tab)) saveBackup(tab.key, tab.data);
      }
    };
  }, []);

  // --- Onglets -----------------------------------------------------------
  const patchTab = (key: string, updater: (tab: IdeTab) => IdeTab) => {
    setTabs((prev) => prev.map((tab) => (tab.key === key ? updater(tab) : tab)));
  };

  const makeTab = (
    kind: IdeKind,
    id: string,
    data: import("./ideModel").IdeData,
    options: { loading?: boolean; error?: string | null; title?: string } = {},
  ): IdeTab => ({
    key: tabKey(kind, id),
    kind,
    id,
    title: options.title ?? dataTitle(kind, data) ?? "Document",
    data,
    saved: data,
    loading: options.loading ?? false,
    error: options.error ?? null,
    saveState: "idle",
    saveError: null,
    saveErrorCode: null,
    conflict: null,
    savedAt: null,
    recovery: null,
  });

  const applyRecoveryIfAny = (key: string, kind: IdeKind, data: import("./ideModel").IdeData) => {
    const backup = loadBackups()[key];
    if (!backup) return;
    if (snapshot(kind, backup.data) === snapshot(kind, data)) {
      removeBackup(key);
      refreshBackups();
      return;
    }
    patchTab(key, (tab) => ({
      ...tab,
      recovery: { data: backup.data, backupAt: backup.savedAt },
    }));
  };

  const hydrateTab = async (kind: IdeKind, id: string) => {
    const key = tabKey(kind, id);
    if (hydratingRef.current.has(key)) return;
    hydratingRef.current.add(key);
    patchTab(key, (tab) => ({ ...tab, loading: true, error: null }));
    try {
      let data: import("./ideModel").IdeData;
      let title: string;
      if (kind === "page") {
        const response = await apiGet<{ page: AdminPageDetail }>(`/admin/pages/${id}`);
        data = pageDataFromDetail(response.page);
        title = response.page.title;
      } else if (kind === "article") {
        const response = await apiGet<{ article: AdminArticleDetail }>(`/admin/articles/${id}`);
        data = articleDataFromDetail(response.article);
        title = response.article.title;
      } else {
        const tree = getTree();
        const node = tree ? nodeData(kind, id, tree) : null;
        if (!node) throw new Error("Document introuvable dans l'arborescence.");
        data = node.data;
        title = node.title;
      }
      const backup = loadBackups()[key];
      let recovery: IdeTab["recovery"] = null;
      if (backup) {
        if (snapshot(kind, backup.data) !== snapshot(kind, data)) {
          recovery = { data: backup.data, backupAt: backup.savedAt };
        } else {
          removeBackup(key);
          refreshBackups();
        }
      }
      patchTab(key, (tab) => ({
        ...tab,
        title: title || tab.title,
        data,
        saved: data,
        loading: false,
        error: null,
        recovery,
        saveState: "idle",
        saveError: null,
        saveErrorCode: null,
        conflict: null,
      }));
      updateRecentTitle(key, title);
      if (kind !== "page" && kind !== "article") revealInTree(kind, id, getTree());
    } catch (err) {
      patchTab(key, (tab) => ({
        ...tab,
        loading: false,
        error: errorMessage(err),
      }));
    } finally {
      hydratingRef.current.delete(key);
    }
  };

  const openTab = (kind: IdeKind, id: string) => {
    const key = tabKey(kind, id);
    const tree = getTree();
    const existing = tabsRef.current.find((tab) => tab.key === key);
    setSelected({ kind, id });
    setActiveKey(key);
    revealInTree(kind, id, tree);
    const node = tree ? nodeData(kind, id, tree) : null;
    setRecent(pushRecent({ key, kind, id, title: node?.title ?? existing?.title ?? KIND_LABELS[kind] }));
    if (existing) return;
    const needsFetch = kind === "page" || kind === "article";
    const initialData = node ? node.data : defaultDataForKind(kind);
    const tab = makeTab(kind, id, initialData, {
      loading: needsFetch || !node,
      title: node?.title ?? KIND_LABELS[kind],
    });
    setTabs((prev) => (prev.some((item) => item.key === key) ? prev : [...prev, tab]));
    if (needsFetch || !node) {
      void hydrateTab(kind, id);
    } else {
      applyRecoveryIfAny(key, kind, initialData);
    }
  };

  const activateTab = (tab: IdeTab) => {
    setActiveKey(tab.key);
    setSelected({ kind: tab.kind, id: tab.id });
    revealInTree(tab.kind, tab.id, getTree());
  };

  const openAdjacentTab = (fromKey: string, offset: number) => {
    const list = tabsRef.current;
    const index = list.findIndex((tab) => tab.key === fromKey);
    if (index < 0) return;
    const next = list[Math.min(list.length - 1, Math.max(0, index + offset))];
    if (next) activateTab(next);
  };

  const closeTab = (key: string) => {
    const list = tabsRef.current;
    const tab = list.find((item) => item.key === key);
    if (!tab) return;
    const dirty = !tab.loading && !tab.error && isDirty(tab);
    if (dirty) {
      if (
        !window.confirm(
          `Fermer « ${tabLabel(tab)} » sans enregistrer les modifications ? Une sauvegarde locale sera conservée et pourra être récupérée à la réouverture.`,
        )
      ) {
        return;
      }
      // La sauvegarde locale est volontairement conservée pour éviter toute perte.
      saveBackup(key, tab.data);
    } else if (!tab.recovery) {
      removeBackup(key);
    }
    refreshBackups();
    clearRetryTimer(key);
    const index = list.findIndex((item) => item.key === key);
    const next = list.filter((item) => item.key !== key);
    setTabs(next);
    if (activeKey === key) {
      const replacement = next[Math.min(index, next.length - 1)] ?? null;
      setActiveKey(replacement?.key ?? null);
      if (replacement) setSelected({ kind: replacement.kind, id: replacement.id });
    }
  };

  // Restauration des onglets ouverts après rechargement.
  useEffect(() => {
    if (restoredRef.current) return;
    if (!treeQuery.data && !treeQuery.isError) return;
    restoredRef.current = true;
    const storedKeys = storageGet<string[]>("openTabs", []);
    const savedActive = storageGet<string | null>("activeKey", null);
    const keys = Array.isArray(storedKeys) ? storedKeys.filter((key) => typeof key === "string") : [];
    const validKeys: string[] = [];
    for (const key of keys) {
      const parsed = parseTabKey(key);
      if (!parsed) continue;
      validKeys.push(key);
      openTab(parsed.kind, parsed.id);
    }
    if (validKeys.length > 0) {
      setActiveKey(savedActive && validKeys.includes(savedActive) ? savedActive : validKeys[0]!);
      const parsedActive = savedActive ? parseTabKey(savedActive) : null;
      if (parsedActive) setSelected(parsedActive);
    }
    setRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeQuery.data, treeQuery.isError]);

  // --- Cache d'arborescence ---------------------------------------------
  const updateTreeCache = (kind: IdeKind, id: string, data: import("./ideModel").IdeData) => {
    const tree = getTree();
    if (!tree) return;
    const next: IdeTreePayload = {
      ...tree,
      technologies: tree.technologies.map((tech) => {
        const techMatches = kind === "technology" && tech.id === id;
        const techData = data as IdeTechnologyData;
        return {
          ...tech,
          ...(techMatches
            ? {
                name: techData.name,
                slug: techData.slug,
                description: techData.description || null,
                sortOrder: techData.sortOrder,
              }
            : {}),
          documentations: tech.documentations.map((doc) => {
            const docMatches = kind === "documentation" && doc.id === id;
            const docData = data as IdeDocumentationData;
            return {
              ...doc,
              ...(docMatches
                ? {
                    title: docData.title,
                    slug: docData.slug,
                    description: docData.description || null,
                    accessLevel: docData.accessLevel,
                    status: docData.status,
                    sortOrder: docData.sortOrder,
                  }
                : {}),
              chapters: doc.chapters.map((chapter) => {
                const chapterMatches = kind === "chapter" && chapter.id === id;
                const chapterData = data as IdeChapterData;
                return {
                  ...chapter,
                  ...(chapterMatches
                    ? {
                        title: chapterData.title,
                        slug: chapterData.slug,
                        sortOrder: chapterData.sortOrder,
                      }
                    : {}),
                  pages: chapter.pages.map((page) => {
                    if (kind !== "page" || page.id !== id) return page;
                    const pageData = data as IdePageData;
                    return {
                      ...page,
                      title: pageData.title,
                      slug: pageData.slug,
                      accessLevel: pageData.accessLevel,
                      status: pageData.status,
                      sortOrder: pageData.sortOrder,
                      scheduledAt: toApiScheduledAt(pageData.scheduledAt),
                      updatedAt: pageData.updatedAt,
                    };
                  }),
                };
              }),
            };
          }),
        };
      }),
      articles: tree.articles.map((article) => {
        if (kind !== "article" || article.id !== id) return article;
        const articleData = data as IdeArticleData;
        return {
          ...article,
          title: articleData.title,
          slug: articleData.slug,
          excerpt: articleData.excerpt.trim() || null,
          accessLevel: articleData.accessLevel,
          status: articleData.status,
          publishedAt: articleData.publishedAt,
          scheduledAt: toApiScheduledAt(articleData.scheduledAt),
          updatedAt: articleData.updatedAt,
          categoryIds: articleData.categoryIds,
          tagIds: articleData.tagIds,
        };
      }),
    };
    queryClient.setQueryData(["ide-tree"], next);
  };

  const invalidateTree = () => {
    void queryClient.invalidateQueries({ queryKey: ["ide-tree"] });
  };

  const patchTabApi = async (kind: IdeKind, id: string, body: Record<string, unknown>) => {
    if (kind === "page") {
      return (await apiPatch<{ page: AdminPageDetail }>(`/admin/pages/${id}`, body)) as unknown as Record<string, unknown>;
    }
    if (kind === "article") {
      return (await apiPatch<{ article: AdminArticleDetail }>(`/admin/articles/${id}`, body)) as unknown as Record<string, unknown>;
    }
    if (kind === "chapter") {
      return (await apiPatch<Record<string, unknown>>(`/admin/chapters/${id}`, body)) as Record<string, unknown>;
    }
    if (kind === "documentation") {
      return (await apiPatch<Record<string, unknown>>(`/admin/documentations/${id}`, body)) as Record<string, unknown>;
    }
    return (await apiPatch<Record<string, unknown>>(`/admin/technologies/${id}`, body)) as Record<string, unknown>;
  };

  // --- Sauvegarde automatique et explicite ------------------------------
  const performSave = async (
    key: string,
    mode: "auto" | "manual",
    options?: SavePayloadOptions,
  ): Promise<void> => {
    const tab = tabsRef.current.find((item) => item.key === key);
    if (!tab || tab.loading || tab.error) return;
    if (mode === "auto") {
      if (tab.saveState === "conflict" && !options?.force) return;
      if (!isDirty(tab) && !options?.force) return;
    }
    let body: Record<string, unknown>;
    if (mode === "auto") {
      const built = buildAutoPayload(tab.kind, tab.data, options);
      if (!built.valid) return;
      body = built.body;
    } else {
      const payload = buildSavePayload(tab.kind, tab.data, options);
      if (typeof payload === "string") {
        patchTab(key, (current) => ({ ...current, saveState: "error", saveError: payload }));
        notify(payload, "error");
        return;
      }
      body = payload;
    }
    clearRetryTimer(key);
    patchTab(key, (current) => ({
      ...current,
      saveState: "saving",
      saveError: null,
      saveErrorCode: null,
    }));
    try {
      const response = await patchTabApi(tab.kind, tab.id, body);
      if (mode === "auto") {
        let newSaved: import("./ideModel").IdeData;
        if (tab.kind === "page" && response.page) {
          newSaved = pageDataFromDetail(response.page as AdminPageDetail);
        } else if (tab.kind === "article" && response.article) {
          newSaved = articleDataFromDetail(response.article as AdminArticleDetail);
        } else {
          const current = tabsRef.current.find((item) => item.key === key) ?? tab;
          newSaved = applyAutoPayload(tab.kind, current.saved, body);
        }
        patchTab(key, (current) => {
          const unchanged = snapshot(current.kind, current.data) === snapshot(tab.kind, tab.data);
          let nextData = current.data;
          if (unchanged) {
            nextData = newSaved;
          } else if (current.kind === "page" || current.kind === "article") {
            const updatedAt = (newSaved as { updatedAt?: string }).updatedAt;
            if (updatedAt) {
              nextData = { ...current.data, updatedAt } as import("./ideModel").IdeData;
            }
          }
          return {
            ...current,
            data: nextData,
            saved: newSaved,
            saveState: "saved",
            saveError: null,
            saveErrorCode: null,
            conflict: null,
            savedAt: Date.now(),
          };
        });
        updateTreeCache(tab.kind, tab.id, newSaved);
        updateRecentTitle(key, dataTitle(tab.kind, newSaved));
        if (tab.kind === "page" || tab.kind === "article") {
          void queryClient.invalidateQueries({ queryKey: ["ide-revisions", tab.kind, tab.id] });
        }
        return;
      }
      let updated: import("./ideModel").IdeData;
      if (tab.kind === "page" && response.page) {
        updated = pageDataFromDetail(response.page as AdminPageDetail);
      } else if (tab.kind === "article" && response.article) {
        updated = articleDataFromDetail(response.article as AdminArticleDetail);
      } else {
        updated = normalizeForSave(tab.kind, tab.data);
      }
      clearRetryTimer(key);
      removeBackup(key);
      refreshBackups();
      patchTab(key, (current) => {
        const unchanged = snapshot(current.kind, current.data) === snapshot(tab.kind, tab.data);
        let nextData = updated;
        if (!unchanged) {
          if (current.kind === "page" || current.kind === "article") {
            const updatedAt = (updated as { updatedAt?: string }).updatedAt;
            nextData = updatedAt
              ? ({ ...current.data, updatedAt } as import("./ideModel").IdeData)
              : current.data;
          } else {
            nextData = current.data;
          }
        }
        return {
          ...current,
          title:
            dataTitle(current.kind, unchanged ? updated : current.data) || current.title,
          data: nextData,
          saved: updated,
          recovery: null,
          saveState: "saved",
          saveError: null,
          saveErrorCode: null,
          conflict: null,
          savedAt: Date.now(),
        };
      });
      updateTreeCache(tab.kind, tab.id, updated);
      updateRecentTitle(key, dataTitle(tab.kind, updated));
      invalidateTree();
      if (tab.kind === "page" || tab.kind === "article") {
        void queryClient.invalidateQueries({ queryKey: ["ide-revisions", tab.kind, tab.id] });
      }
      const published =
        (tab.kind === "page" || tab.kind === "article") &&
        (updated as IdePageData | IdeArticleData).status === "published";
      notify(published ? "Contenu enregistré et publié." : "Contenu enregistré.", "success");
    } catch (err) {
      if (err instanceof ApiError && err.code === "edit_conflict") {
        const details = err.details as { currentUpdatedAt?: string | null } | null | undefined;
        patchTab(key, (current) => ({
          ...current,
          saveState: "conflict",
          saveError: errorMessage(err),
          saveErrorCode: err.code,
          conflict: { serverUpdatedAt: details?.currentUpdatedAt ?? null },
        }));
        notify(
          "Conflit de modification : ce contenu a changé sur le serveur. Choisissez de recharger la version serveur ou d'écraser avec vos modifications.",
          "error",
        );
        return;
      }
      const message = errorMessage(err);
      const retryable =
        err instanceof ApiError && (err.code === "network_error" || err.status >= 500);
      const finalMessage = retryable
        ? `${message} Nouvelle tentative automatique dans quelques secondes.`
        : message;
      patchTab(key, (current) => ({
        ...current,
        saveState: "error",
        saveError: finalMessage,
        saveErrorCode: err instanceof ApiError ? err.code : null,
      }));
      if (retryable) {
        clearRetryTimer(key);
        const timer = window.setTimeout(() => {
          retryTimersRef.current.delete(key);
          void queueSave(key, mode, options);
        }, 5000);
        retryTimersRef.current.set(key, timer);
      }
      if (mode === "manual") notify(message, "error");
    }
  };

  const queueSave = (
    key: string,
    mode: "auto" | "manual",
    options?: SavePayloadOptions,
  ): Promise<void> => {
    const previous = saveQueuesRef.current.get(key) ?? Promise.resolve();
    const task = previous
      .catch(() => undefined)
      .then(() => performSave(key, mode, options));
    saveQueuesRef.current.set(key, task);
    void task
      .finally(() => {
        if (saveQueuesRef.current.get(key) === task) saveQueuesRef.current.delete(key);
      })
      .catch(() => undefined);
    return task;
  };

  useEffect(() => {
    const keys: string[] = [];
    for (const tab of tabs) {
      if (tab.loading || tab.error) continue;
      if (
        tab.saveState === "saving" ||
        tab.saveState === "error" ||
        tab.saveState === "conflict"
      ) {
        continue;
      }
      const payload = buildAutoPayload(tab.kind, tab.data);
      if (!payload.valid) continue;
      const savedPayload = buildAutoPayload(tab.kind, tab.saved);
      if (!savedPayload.valid) continue;
      if (autoBodyForCompare(payload.body) === autoBodyForCompare(savedPayload.body)) continue;
      keys.push(tab.key);
    }
    if (keys.length === 0) return;
    const timer = window.setTimeout(() => {
      for (const key of keys) void queueSave(key, "auto");
    }, 1400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs]);

  const saveTab = (key: string, options?: SavePayloadOptions) =>
    queueSave(key, "manual", options);

  // --- Édition du document actif ----------------------------------------
  const updateTabData = (key: string, updater: (data: import("./ideModel").IdeData) => import("./ideModel").IdeData) => {
    patchTab(key, (tab) => ({
      ...tab,
      data: updater(tab.data),
      saveState:
        tab.saveState === "saving" || tab.saveState === "conflict" ? tab.saveState : "idle",
      saveError: tab.saveState === "conflict" ? tab.saveError : null,
    }));
  };

  const updateActiveData = (updater: (data: import("./ideModel").IdeData) => import("./ideModel").IdeData) => {
    if (!activeKey) return;
    updateTabData(activeKey, updater);
  };

  const insertIntoActive = (markdown: string) => {
    if (!activeKey) return;
    const key = activeKey;
    const textarea = textareaRef.current;
    let cursorPosition = 0;
    patchTab(key, (tab) => {
      if (tab.kind !== "page" && tab.kind !== "article") return tab;
      const data = tab.data as IdePageData | IdeArticleData;
      const content = data.contentMd;
      const start = textarea?.selectionStart ?? content.length;
      const end = textarea?.selectionEnd ?? content.length;
      const nextContent = `${content.slice(0, start)}${markdown}${content.slice(end)}`;
      cursorPosition = start + markdown.length;
      return {
        ...tab,
        data: { ...data, contentMd: nextContent },
        saveState:
          tab.saveState === "saving" || tab.saveState === "conflict" ? tab.saveState : "idle",
        saveError: tab.saveState === "conflict" ? tab.saveError : null,
      };
    });
    window.requestAnimationFrame(() => {
      const textareaNow = textareaRef.current;
      if (!textareaNow) return;
      textareaNow.focus();
      textareaNow.setSelectionRange(cursorPosition, cursorPosition);
    });
  };

  const recoverTab = (key: string) => {
    const tab = tabsRef.current.find((item) => item.key === key);
    if (!tab?.recovery) return;
    const data = tab.recovery.data;
    patchTab(key, (current) => ({
      ...current,
      title: dataTitle(current.kind, data) || current.title,
      data,
      recovery: null,
      saveState: "idle",
      saveError: null,
      saveErrorCode: null,
      conflict: null,
    }));
    saveBackup(key, data);
    refreshBackups();
    notify("Modifications locales récupérées. Elles seront enregistrées automatiquement.", "success");
  };

  const ignoreRecovery = (key: string) => {
    removeBackup(key);
    refreshBackups();
    patchTab(key, (current) => ({ ...current, recovery: null }));
  };

  const reloadTabFromServer = async (key: string) => {
    const tab = tabsRef.current.find((item) => item.key === key);
    if (!tab) return;
    if (
      !window.confirm(
        `Recharger « ${tabLabel(tab)} » depuis le serveur ? Les modifications locales non enregistrées de cet onglet seront abandonnées.`,
      )
    ) {
      return;
    }
    clearRetryTimer(key);
    removeBackup(key);
    refreshBackups();
    if (tab.kind === "page" || tab.kind === "article") {
      await hydrateTab(tab.kind, tab.id);
      return;
    }
    const tree = getTree();
    const node = tree ? nodeData(tab.kind, tab.id, tree) : null;
    if (!node) {
      notify("Document introuvable dans l'arborescence.", "error");
      return;
    }
    patchTab(key, (current) => ({
      ...current,
      title: node.title,
      data: node.data,
      saved: node.data,
      loading: false,
      error: null,
      recovery: null,
      saveState: "idle",
      saveError: null,
      saveErrorCode: null,
      conflict: null,
    }));
  };

  // --- Actions explorateur ----------------------------------------------
  const openCreate = (kind: IdeKind, parentId?: string) => {
    setCreateState({ open: true, kind, parentId });
  };

  const handleCreated = async (kind: IdeKind, id: string) => {
    setCreateState({ open: false, kind: null });
    if (kind === "page" || kind === "article") {
      invalidateTree();
      openTab(kind, id);
    } else {
      await queryClient.refetchQueries({ queryKey: ["ide-tree"] });
      revealInTree(kind, id, getTree());
      openTab(kind, id);
    }
  };

  const openRename = (kind: IdeKind, id: string) => {
    const tree = getTree();
    let title = "";
    let slug = "";
    if (tree) {
      if (kind === "technology") {
        const node = findTechnology(tree, id);
        if (node) {
          title = node.name;
          slug = node.slug;
        }
      } else if (kind === "documentation") {
        const found = findDocumentation(tree, id);
        if (found) {
          title = found.doc.title;
          slug = found.doc.slug;
        }
      } else if (kind === "chapter") {
        const found = findChapter(tree, id);
        if (found) {
          title = found.chapter.title;
          slug = found.chapter.slug;
        }
      } else if (kind === "page") {
        const found = findPage(tree, id);
        if (found) {
          title = found.page.title;
          slug = found.page.slug;
        }
      } else {
        const node = findArticle(tree, id);
        if (node) {
          title = node.title;
          slug = node.slug;
        }
      }
    }
    if (!title) {
      const tab = tabsRef.current.find((item) => item.key === tabKey(kind, id));
      if (tab) {
        title = dataTitle(kind, tab.data);
        slug = tab.data.slug;
      }
    }
    setRenameError(null);
    setRenameState({ kind, id, title, slug });
  };

  const submitRename = async (title: string, slug: string) => {
    if (!renameState) return;
    if (!title.trim()) {
      setRenameError("Le titre est obligatoire.");
      return;
    }
    if (!SLUG_VALID.test(slug.trim())) {
      setRenameError("Slug invalide (minuscules, chiffres et tirets).");
      return;
    }
    setRenamePending(true);
    setRenameError(null);
    try {
      const { kind, id } = renameState;
      const payload = kind === "technology" ? { name: title.trim(), slug: slug.trim() } : { title: title.trim(), slug: slug.trim() };
      let serverUpdatedAt: string | undefined;
      if (kind === "technology") {
        await apiPatch(`/admin/technologies/${id}`, payload);
      } else if (kind === "documentation") {
        await apiPatch(`/admin/documentations/${id}`, payload);
      } else if (kind === "chapter") {
        await apiPatch(`/admin/chapters/${id}`, payload);
      } else if (kind === "page") {
        const response = await apiPatch<{ page: AdminPageDetail }>(`/admin/pages/${id}`, payload);
        serverUpdatedAt = response.page.updatedAt;
      } else {
        const response = await apiPatch<{ article: AdminArticleDetail }>(`/admin/articles/${id}`, payload);
        serverUpdatedAt = response.article.updatedAt;
      }
      const key = tabKey(kind, id);
      patchTab(key, (tab) => {
        if (tab.kind === "technology") {
          const data = { ...(tab.data as IdeTechnologyData), name: title.trim(), slug: slug.trim() };
          const saved = { ...(tab.saved as IdeTechnologyData), name: title.trim(), slug: slug.trim() };
          return { ...tab, title: title.trim(), data, saved };
        }
        const data = {
          ...(tab.data as IdeData & { title: string; slug: string }),
          title: title.trim(),
          slug: slug.trim(),
          ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
        };
        const saved = {
          ...(tab.saved as IdeData & { title: string; slug: string }),
          title: title.trim(),
          slug: slug.trim(),
          ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
        };
        return { ...tab, title: title.trim(), data, saved };
      });
      setRenameState(null);
      notify(`${KIND_LABELS[kind]} renommé${kind === "page" || kind === "article" ? "e" : ""}.`, "success");
      invalidateTree();
    } catch (err) {
      setRenameError(errorMessage(err));
    } finally {
      setRenamePending(false);
    }
  };

  const openMove = (kind: IdeKind, id: string) => {
    if (kind === "technology" || kind === "article") return;
    const tree = getTree();
    let parentId = "";
    if (tree) {
      if (kind === "page") parentId = findPage(tree, id)?.chapter.id ?? "";
      else if (kind === "chapter") parentId = findChapter(tree, id)?.doc.id ?? "";
      else parentId = findDocumentation(tree, id)?.tech.id ?? "";
    }
    setMoveError(null);
    setMoveState({ kind, id, parentId });
  };

  const submitMove = async (parentId: string) => {
    if (!moveState) return;
    setMovePending(true);
    setMoveError(null);
    try {
      const { kind, id } = moveState;
      let serverUpdatedAt: string | undefined;
      if (kind === "page") {
        const response = await apiPatch<{ page: AdminPageDetail }>(`/admin/pages/${id}`, {
          chapterId: parentId,
        });
        serverUpdatedAt = response.page.updatedAt;
      } else if (kind === "chapter") {
        await apiPatch(`/admin/chapters/${id}`, { documentationId: parentId });
      } else {
        await apiPatch(`/admin/documentations/${id}`, { technologyId: parentId });
      }
      const key = tabKey(kind, id);
      const tree = getTree();
      patchTab(key, (tab) => {
        if (kind === "page") {
          const found = tree ? findChapter(tree, parentId) : null;
          const applyMove = (current: IdePageData): IdePageData => ({
            ...current,
            chapterId: parentId,
            ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
            ...(found
              ? {
                  documentationId: found.doc.id,
                  documentationTitle: found.doc.title,
                  technologyName: found.tech.name,
                  techSlug: found.tech.slug,
                  docSlug: found.doc.slug,
                  chapterSlug: found.chapter.slug,
                  chapters: found.doc.chapters.map((chapter) => ({ id: chapter.id, title: chapter.title })),
                }
              : {}),
          });
          return { ...tab, data: applyMove(tab.data as IdePageData), saved: applyMove(tab.saved as IdePageData) };
        }
        if (kind === "chapter") {
          return {
            ...tab,
            data: { ...(tab.data as IdeChapterData), documentationId: parentId },
            saved: { ...(tab.saved as IdeChapterData), documentationId: parentId },
          };
        }
        return {
          ...tab,
          data: { ...(tab.data as IdeDocumentationData), technologyId: parentId },
          saved: { ...(tab.saved as IdeDocumentationData), technologyId: parentId },
        };
      });
      setMoveState(null);
      notify(`${KIND_LABELS[kind]} déplacé${kind === "documentation" ? "e" : ""}.`, "success");
      invalidateTree();
    } catch (err) {
      setMoveError(errorMessage(err));
    } finally {
      setMovePending(false);
    }
  };

  const duplicateItem = async (kind: IdeKind, id: string) => {
    try {
      const response = await apiPost<{ id: string; type: IdeKind }>("/admin/ide/duplicate", {
        type: kind,
        id,
      });
      notify("Copie créée (brouillon).", "success");
      if (response.type === "page" || response.type === "article") {
        invalidateTree();
        openTab(response.type, response.id);
      } else {
        await queryClient.refetchQueries({ queryKey: ["ide-tree"] });
        openTab(response.type, response.id);
      }
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  };

  const openDelete = (kind: IdeKind, id: string) => {
    const tree = getTree();
    let title = "";
    if (tree) {
      if (kind === "technology") title = findTechnology(tree, id)?.name ?? "";
      else if (kind === "documentation") title = findDocumentation(tree, id)?.doc.title ?? "";
      else if (kind === "chapter") title = findChapter(tree, id)?.chapter.title ?? "";
      else if (kind === "page") title = findPage(tree, id)?.page.title ?? "";
      else title = findArticle(tree, id)?.title ?? "";
    }
    if (!title) {
      const tab = tabsRef.current.find((item) => item.key === tabKey(kind, id));
      if (tab) title = dataTitle(kind, tab.data);
    }
    setDeleteError(null);
    setDeleteState({ kind, id, title });
  };

  const confirmDelete = async () => {
    if (!deleteState) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      const { kind, id } = deleteState;
      if (kind === "technology") await apiDelete(`/admin/technologies/${id}`);
      else if (kind === "documentation") await apiDelete(`/admin/documentations/${id}`);
      else if (kind === "chapter") await apiDelete(`/admin/chapters/${id}`);
      else if (kind === "page") await apiDelete(`/admin/pages/${id}`);
      else await apiDelete(`/admin/articles/${id}`);
      const tree = getTree();
      const keysToClose = tree ? descendantTabKeys(tree, kind, id) : [tabKey(kind, id)];
      for (const key of keysToClose) {
        clearRetryTimer(key);
        removeBackup(key);
      }
      refreshBackups();
      const remaining = tabsRef.current.filter((tab) => !keysToClose.includes(tab.key));
      setTabs(remaining);
      if (activeKey && keysToClose.includes(activeKey)) {
        setActiveKey(remaining[0]?.key ?? null);
        if (remaining[0]) setSelected({ kind: remaining[0].kind, id: remaining[0].id });
      }
      if (
        selected &&
        (keysToClose.includes(tabKey(selected.kind, selected.id)) ||
          (selected.kind === kind && selected.id === id))
      ) {
        setSelected(null);
      }
      setDeleteState(null);
      notify(`${KIND_LABELS[kind]} supprimé${kind === "page" || kind === "technology" ? "e" : ""}.`, "success");
      invalidateTree();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeletePending(false);
    }
  };

  const reorderTree = (
    tree: IdeTreePayload,
    type: "technology" | "documentation" | "chapter" | "page",
    parentId: string | null,
    ids: string[],
  ): IdeTreePayload => {
    const order = new Map(ids.map((id, index) => [id, index]));
    const sortNodes = <T extends { id: string; sortOrder: number }>(nodes: T[]): T[] =>
      nodes
        .map((node) => ({ node, rank: order.get(node.id) }))
        .sort((a, b) => {
          if (a.rank === undefined && b.rank === undefined) return a.node.sortOrder - b.node.sortOrder;
          if (a.rank === undefined) return 1;
          if (b.rank === undefined) return -1;
          return a.rank - b.rank;
        })
        .map(({ node }) => {
          const rank = order.get(node.id);
          return rank === undefined ? node : { ...node, sortOrder: rank + 1 };
        });
    if (type === "technology") {
      return { ...tree, technologies: sortNodes(tree.technologies) };
    }
    if (type === "documentation") {
      return {
        ...tree,
        technologies: tree.technologies.map((tech) =>
          tech.id === parentId ? { ...tech, documentations: sortNodes(tech.documentations) } : tech,
        ),
      };
    }
    if (type === "chapter") {
      return {
        ...tree,
        technologies: tree.technologies.map((tech) => ({
          ...tech,
          documentations: tech.documentations.map((doc) =>
            doc.id === parentId ? { ...doc, chapters: sortNodes(doc.chapters) } : doc,
          ),
        })),
      };
    }
    return {
      ...tree,
      technologies: tree.technologies.map((tech) => ({
        ...tech,
        documentations: tech.documentations.map((doc) => ({
          ...doc,
          chapters: doc.chapters.map((chapter) =>
            chapter.id === parentId ? { ...chapter, pages: sortNodes(chapter.pages) } : chapter,
          ),
        })),
      })),
    };
  };

  const reorderItems = async (
    type: "technology" | "documentation" | "chapter" | "page",
    parentId: string | null,
    ids: string[],
  ) => {
    const tree = getTree();
    if (tree) {
      queryClient.setQueryData(["ide-tree"], reorderTree(tree, type, parentId, ids));
    }
    try {
      await apiPost("/admin/ide/reorder", { type, parentId, ids });
    } catch (err) {
      notify(errorMessage(err), "error");
      invalidateTree();
    }
  };

  const expandAll = () => {
    const tree = treeQuery.data;
    if (!tree) return;
    const next = new Set<string>();
    for (const tech of tree.technologies) {
      next.add(tabKey("technology", tech.id));
      for (const doc of tech.documentations) {
        next.add(tabKey("documentation", doc.id));
        for (const chapter of doc.chapters) next.add(tabKey("chapter", chapter.id));
      }
    }
    setExpanded(next);
  };

  const collapseAll = () => setExpanded(new Set());

  const toggleExpanded = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleRestored = (
    type: "page" | "article",
    detail: AdminPageDetail | AdminArticleDetail,
  ) => {
    const updated = type === "page" ? pageDataFromDetail(detail as AdminPageDetail) : articleDataFromDetail(detail as AdminArticleDetail);
    const key = tabKey(type, detail.id);
    clearRetryTimer(key);
    removeBackup(key);
    refreshBackups();
    patchTab(key, (tab) => ({
      ...tab,
      title: dataTitle(type, updated),
      data: updated,
      saved: updated,
      loading: false,
      error: null,
      recovery: null,
      saveState: "saved",
      saveError: null,
      saveErrorCode: null,
      conflict: null,
      savedAt: Date.now(),
    }));
    updateTreeCache(type, detail.id, updated);
    updateRecentTitle(key, dataTitle(type, updated));
    invalidateTree();
  };

  // --- Raccourcis clavier ------------------------------------------------
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const target = event.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (mod && key === "s") {
        event.preventDefault();
        if (activeKey) void saveTab(activeKey);
        return;
      }
      if (mod && key === "p") {
        event.preventDefault();
        setQuickOpen(true);
        return;
      }
      if (mod && key === "w") {
        event.preventDefault();
        if (activeKey) closeTab(activeKey);
        return;
      }
      if (mod && key === "b") {
        if (inField && target?.closest(".ide-editor")) return;
        event.preventDefault();
        setLeftVisible((value) => !value);
        return;
      }
      if (mod && key === "j") {
        event.preventDefault();
        setRightVisible((value) => !value);
        return;
      }
      if (event.key === "F2" && !inField && selected) {
        event.preventDefault();
        openRename(selected.kind, selected.id);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, selected, tabs]);

  // --- Redimensionnement des panneaux ------------------------------------
  const startResize = (side: "left" | "right") => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = side === "left" ? leftWidth : rightWidth;
    let lastWidth = startWidth;
    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      const nextWidth =
        side === "left"
          ? clamp(startWidth + delta, 180, 520)
          : clamp(startWidth - delta, 240, 640);
      lastWidth = nextWidth;
      if (side === "left") setLeftWidth(nextWidth);
      else setRightWidth(nextWidth);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      storageSet(side === "left" ? "panel.leftWidth" : "panel.rightWidth", lastWidth);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const resizePanelBy = (side: "left" | "right", delta: number) => {
    if (side === "left") {
      setLeftWidth((current) => {
        const next = clamp(current + delta, 180, 520);
        storageSet("panel.leftWidth", next);
        return next;
      });
    } else {
      setRightWidth((current) => {
        const next = clamp(current - delta, 240, 640);
        storageSet("panel.rightWidth", next);
        return next;
      });
    }
  };

  const onResizerKeyDown = (side: "left" | "right") => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      resizePanelBy(side, -16);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      resizePanelBy(side, 16);
    } else if (event.key === "Home") {
      event.preventDefault();
      if (side === "left") {
        setLeftWidth(180);
        storageSet("panel.leftWidth", 180);
      } else {
        setRightWidth(640);
        storageSet("panel.rightWidth", 640);
      }
    } else if (event.key === "End") {
      event.preventDefault();
      if (side === "left") {
        setLeftWidth(520);
        storageSet("panel.leftWidth", 520);
      } else {
        setRightWidth(240);
        storageSet("panel.rightWidth", 240);
      }
    }
  };

  const onPanelTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const tabsList: Array<"properties" | "media" | "history" | "recent"> = [
      "properties",
      "media",
      "history",
      "recent",
    ];
    const current = tabsList.indexOf(rightPanel);
    let next = current;
    if (event.key === "ArrowRight") next = (current + 1) % tabsList.length;
    else if (event.key === "ArrowLeft") next = (current - 1 + tabsList.length) % tabsList.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabsList.length - 1;
    else return;
    event.preventDefault();
    const nextPanel = tabsList[next]!;
    setRightPanel(nextPanel);
    const parent = event.currentTarget.parentElement;
    const buttons = parent?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[next]?.focus();
  };

  const resetPanelWidth = (side: "left" | "right") => () => {
    if (side === "left") {
      setLeftWidth(290);
      storageSet("panel.leftWidth", 290);
    } else {
      setRightWidth(340);
      storageSet("panel.rightWidth", 340);
    }
  };

  // --- Rendu -------------------------------------------------------------
  const activeDirty = activeTab ? !activeTab.loading && !activeTab.error && isDirty(activeTab) : false;
  const activeAuto = activeTab ? buildAutoPayload(activeTab.kind, activeTab.data) : null;
  const activeAutoBlocked = activeDirty && activeAuto !== null && !activeAuto.valid;

  const docPath = (() => {
    const tree = treeQuery.data;
    if (!activeTab || !tree) return "";
    if (activeTab.kind === "page") {
      const found = findPage(tree, activeTab.id);
      return found ? `${found.tech.name} › ${found.doc.title} › ${found.chapter.title}` : "Page";
    }
    if (activeTab.kind === "article") return "Article";
    if (activeTab.kind === "chapter") {
      const found = findChapter(tree, activeTab.id);
      return found ? `${found.tech.name} › ${found.doc.title}` : "Chapitre";
    }
    if (activeTab.kind === "documentation") {
      const found = findDocumentation(tree, activeTab.id);
      return found ? found.tech.name : "Documentation";
    }
    return "Technologie";
  })();

  const deleteUnsavedCount =
    deleteState && treeQuery.data
      ? descendantTabKeys(treeQuery.data, deleteState.kind, deleteState.id).filter((key) => {
          const tab = tabs.find((item) => item.key === key);
          return Boolean(tab && !tab.loading && !tab.error && isDirty(tab));
        }).length
      : 0;

  return (
    <div className="ide-root">
      <header className="ide-topbar">
        <div className="ide-brand">
          <CodeIcon width={18} height={18} />
          <span className="ide-brand-name">Infoboule</span>
          <span className="ide-brand-dev">Developer</span>
          <span className="ide-brand-sub">IDE rédactionnel</span>
        </div>
        <div className="ide-topbar-actions">
          <button
            type="button"
            className={`ide-top-button${leftVisible ? " is-active" : ""}`}
            title="Afficher/masquer l'explorateur (Ctrl/Cmd+B)"
            onClick={() => setLeftVisible((value) => !value)}
          >
            <LayersIcon width={14} height={14} /> Explorateur
          </button>
          <button
            type="button"
            className="ide-top-button"
            title="Ouverture rapide (Ctrl/Cmd+P)"
            onClick={() => setQuickOpen(true)}
          >
            <SearchIcon width={14} height={14} /> Ouvrir
          </button>
          <button
            type="button"
            className="ide-top-button"
            title="Raccourcis clavier"
            onClick={() => setShortcutsOpen(true)}
          >
            <KeyboardIcon width={14} height={14} />
          </button>
          <button
            type="button"
            className="ide-top-button ide-top-save"
            disabled={!activeTab || activeTab.loading || Boolean(activeTab.error)}
            title="Enregistrer le document actif (Ctrl/Cmd+S)"
            onClick={() => activeTab && void saveTab(activeTab.key)}
          >
            <SaveIcon width={14} height={14} />
            {activeTab?.saveState === "saving" ? "Enregistrement…" : "Enregistrer"}
          </button>
          <button
            type="button"
            className={`ide-top-button${rightVisible ? " is-active" : ""}`}
            title="Afficher/masquer le panneau contextuel (Ctrl/Cmd+J)"
            onClick={() => setRightVisible((value) => !value)}
          >
            <LayoutIcon width={14} height={14} /> Panneau
          </button>
        </div>
      </header>

      <div className="ide-body">
        {leftVisible && (
          <>
            <div className="ide-left" style={{ width: leftWidth }}>
              <IdeExplorer
                tree={treeQuery.data}
                loading={treeQuery.isLoading && !treeQuery.data}
                error={treeQuery.isError && !treeQuery.data ? errorMessage(treeQuery.error) : null}
                query={explorerQuery}
                onQueryChange={setExplorerQuery}
                expanded={expanded}
                onToggleExpanded={toggleExpanded}
                onExpandAll={expandAll}
                onCollapseAll={collapseAll}
                selected={selected}
                onOpen={(kind, id) => openTab(kind, id)}
                onCreate={openCreate}
                onRename={openRename}
                onMove={openMove}
                onDuplicate={(kind, id) => void duplicateItem(kind, id)}
                onDelete={openDelete}
                onReorder={(kind, parentId, ids) => void reorderItems(kind, parentId, ids)}
                onRetry={() => void treeQuery.refetch()}
                onOpenMedia={() => {
                  setRightPanel("media");
                  setRightVisible(true);
                }}
                onQuickOpen={() => setQuickOpen(true)}
              />
            </div>
            <div
              className="ide-resizer"
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="Redimensionner l'explorateur"
              aria-valuemin={180}
              aria-valuemax={520}
              aria-valuenow={Math.round(leftWidth)}
              title="Glisser ou utiliser les flèches pour redimensionner ; double-clic pour réinitialiser"
              onPointerDown={startResize("left")}
              onKeyDown={onResizerKeyDown("left")}
              onDoubleClick={resetPanelWidth("left")}
            />
          </>
        )}

        <section className="ide-center" aria-label="Zone d'édition">
          <div className="ide-tabs" role="tablist" aria-label="Documents ouverts">
            {tabs.length === 0 && <span className="ide-tabs-empty small muted">Aucun document ouvert</span>}
            {tabs.map((tab, tabIndex) => {
              const label = tabLabel(tab);
              const dirty = !tab.loading && !tab.error && isDirty(tab);
              return (
                <div
                  key={tab.key}
                  id={`ide-tab-${tabIndex}`}
                  role="tab"
                  aria-selected={tab.key === activeKey}
                  aria-controls="ide-document-panel"
                  tabIndex={tab.key === activeKey ? 0 : -1}
                  className={`ide-tab${tab.key === activeKey ? " is-active" : ""}`}
                  title={label}
                  onClick={() => activateTab(tab)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      activateTab(tab);
                    } else if (event.key === "ArrowRight") {
                      event.preventDefault();
                      openAdjacentTab(tab.key, 1);
                    } else if (event.key === "ArrowLeft") {
                      event.preventDefault();
                      openAdjacentTab(tab.key, -1);
                    } else if (event.key === "Home") {
                      event.preventDefault();
                      const first = tabsRef.current[0];
                      if (first) activateTab(first);
                    } else if (event.key === "End") {
                      event.preventDefault();
                      const last = tabsRef.current[tabsRef.current.length - 1];
                      if (last) activateTab(last);
                    }
                  }}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      closeTab(tab.key);
                    }
                  }}
                >
                  {tab.kind === "article" ? (
                    <FileTextIcon width={13} height={13} />
                  ) : tab.kind === "technology" ? (
                    <CodeIcon width={13} height={13} />
                  ) : tab.kind === "documentation" ? (
                    <LayersIcon width={13} height={13} />
                  ) : tab.kind === "chapter" ? (
                    <LayersIcon width={13} height={13} />
                  ) : (
                    <FileTextIcon width={13} height={13} />
                  )}
                  <span className="ide-tab-label">{label || KIND_LABELS[tab.kind]}</span>
                  {tab.loading && <span className="ide-tab-state" title="Chargement…">…</span>}
                  {tab.error && <span className="ide-tab-state ide-tab-error" title="Erreur de chargement">!</span>}
                  {tab.saveState === "saving" && <span className="ide-tab-state" title="Enregistrement…">↻</span>}
                  {dirty && tab.saveState !== "saving" && (
                    <span className="ide-tab-dirty" title="Modifications non enregistrées" />
                  )}
                  {!dirty && tab.saveState === "saved" && !tab.loading && (
                    <CheckIcon width={12} height={12} className="ide-tab-saved" />
                  )}
                  <button
                    type="button"
                    className="ide-tab-close"
                    aria-label={`Fermer ${label}`}
                    title="Fermer l'onglet (Ctrl/Cmd+W)"
                    onClick={(event) => {
                      event.stopPropagation();
                      closeTab(tab.key);
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>

          <div
            className="ide-center-body"
            id="ide-document-panel"
            role="tabpanel"
            aria-label={activeTab ? tabLabel(activeTab) : "Document"}
          >
            {!activeTab && (
              <div className="ide-welcome">
                <div className="ide-welcome-mark">
                  <CodeIcon width={28} height={28} />
                </div>
                <p className="eyebrow">Infoboule Developer</p>
                <h1>IDE rédactionnel</h1>
                <p className="lead">
                  Rédigez technologies, documentations, chapitres, pages et articles dans un espace
                  à onglets, avec médiathèque intégrée, historique des versions et publication
                  programmée.
                </p>
                <div className="ide-welcome-actions">
                  <button
                    type="button"
                    className="button button-primary"
                    onClick={() => openCreate("page")}
                  >
                    <PlusIcon width={15} height={15} /> Nouvelle page
                  </button>
                  <button type="button" className="button" onClick={() => openCreate("article")}>
                    <PlusIcon width={15} height={15} /> Nouvel article
                  </button>
                  <button type="button" className="button" onClick={() => setQuickOpen(true)}>
                    <SearchIcon width={15} height={15} /> Ouvrir rapidement
                  </button>
                  <button
                    type="button"
                    className="button button-ghost"
                    onClick={() => {
                      setRightPanel("media");
                      setRightVisible(true);
                    }}
                  >
                    <ImageIcon width={15} height={15} /> Médiathèque
                  </button>
                </div>
                <div className="ide-welcome-columns">
                  <div>
                    <p className="ide-panel-subtitle">Documents récents</p>
                    {recent.length === 0 ? (
                      <p className="small muted">
                        Ouvrez un document depuis l'explorateur ou l'ouverture rapide (Ctrl/Cmd+P).
                      </p>
                    ) : (
                      <ul className="ide-welcome-recent">
                        {recent.slice(0, 8).map((item) => (
                          <li key={item.key}>
                            <button type="button" onClick={() => openTab(item.kind, item.id)}>
                              <span className="badge badge-muted">{KIND_LABELS[item.kind]}</span>{" "}
                              {item.title}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <p className="ide-panel-subtitle">Raccourcis</p>
                    <ul className="ide-welcome-shortcuts">
                      <li>
                        <kbd>Ctrl/Cmd+S</kbd> enregistrer l'onglet actif
                      </li>
                      <li>
                        <kbd>Ctrl/Cmd+P</kbd> ouverture rapide
                      </li>
                      <li>
                        <kbd>Ctrl/Cmd+W</kbd> fermer l'onglet actif
                      </li>
                      <li>
                        <kbd>F2</kbd> renommer l'élément sélectionné
                      </li>
                      <li>
                        Tous les onglets modifiés sont sauvegardés automatiquement après 1,4 s
                        d'inactivité.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {activeTab && (
              <>
                <div className="ide-document-header">
                  <div className="ide-document-meta">
                    {docPath && <span className="ide-doc-path">{docPath}</span>}
                    <span className="ide-doc-kind">{KIND_LABELS[activeTab.kind]}</span>
                    {activeTab.kind === "page" || activeTab.kind === "article" ? (
                      <>
                        <StatusBadge status={(activeTab.data as IdePageData | IdeArticleData).status} />
                        <AccessBadge level={(activeTab.data as IdePageData | IdeArticleData).accessLevel} />
                        {(activeTab.data as IdePageData | IdeArticleData).scheduledAt && (
                          <span className="badge badge-warning" title="Publication programmée">
                            <ClockIcon width={11} height={11} /> Programmée
                          </span>
                        )}
                      </>
                    ) : activeTab.kind === "documentation" ? (
                      <StatusBadge status={(activeTab.data as IdeDocumentationData).status} />
                    ) : null}
                  </div>
                  <div className="ide-document-title-row">
                    <input
                      className="ide-doc-title-input"
                      type="text"
                      value={
                        activeTab.loading
                          ? ""
                          : activeTab.kind === "technology"
                            ? (activeTab.data as IdeTechnologyData).name
                            : (activeTab.data as { title: string }).title
                      }
                      onChange={(event) =>
                        updateActiveData((data) =>
                          activeTab.kind === "technology"
                            ? ({ ...(data as IdeTechnologyData), name: event.target.value } as import("./ideModel").IdeData)
                            : ({ ...(data as { title: string }), title: event.target.value } as import("./ideModel").IdeData),
                        )
                      }
                      maxLength={activeTab.kind === "technology" ? 80 : 160}
                      disabled={activeTab.loading || Boolean(activeTab.error)}
                      aria-label="Titre du document"
                      placeholder={KIND_LABELS[activeTab.kind]}
                    />
                    <div className="ide-save-state">
                      {activeTab.loading && <span className="small muted">Chargement…</span>}
                      {!activeTab.loading && activeTab.error && <span className="form-error">Erreur</span>}
                      {!activeTab.loading && !activeTab.error && activeTab.saveState === "saving" && (
                        <span className="small muted">Enregistrement…</span>
                      )}
                      {!activeTab.loading && !activeTab.error && activeTab.saveState === "conflict" && (
                        <span className="form-error">Conflit de modification</span>
                      )}
                      {!activeTab.loading && !activeTab.error && activeTab.saveState === "error" && (
                        <span className="form-error" title={activeTab.saveError ?? undefined}>
                          Échec de l'enregistrement
                        </span>
                      )}
                      {!activeTab.loading && !activeTab.error && activeDirty && activeTab.saveState !== "saving" && activeTab.saveState !== "conflict" && (
                        <span className="ide-unsaved-flag">● Non enregistré</span>
                      )}
                      {!activeTab.loading && !activeTab.error && !activeDirty && activeTab.saveState === "saved" && activeTab.savedAt && (
                        <span className="small muted">
                          Enregistré à{" "}
                          {new Date(activeTab.savedAt).toLocaleTimeString("fr-FR", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="button button-primary button-sm"
                      disabled={activeTab.loading || Boolean(activeTab.error) || activeTab.saveState === "saving"}
                      onClick={() => void saveTab(activeTab.key)}
                      title="Ctrl/Cmd + S"
                    >
                      <SaveIcon width={13} height={13} />
                      {activeTab.saveState === "saving" ? "Enregistrement…" : "Enregistrer"}
                    </button>
                  </div>
                  {activeTab.saveError && activeTab.saveState === "error" && (
                    <div className="ide-save-error-banner" role="alert">
                      <span>{activeTab.saveError}</span>
                      <button
                        type="button"
                        className="button button-sm"
                        onClick={() => void saveTab(activeTab.key)}
                      >
                        Réessayer maintenant
                      </button>
                    </div>
                  )}
                  {activeTab.conflict && (
                    <div className="ide-conflict-banner" role="alert">
                      <div>
                        <strong>Conflit de modification</strong>
                        <p className="small muted">
                          Ce contenu a été modifié sur le serveur
                          {activeTab.conflict.serverUpdatedAt
                            ? ` le ${formatDateTime(activeTab.conflict.serverUpdatedAt)}`
                            : ""}
                          . Rechargez la version serveur ou écrasez-la avec vos modifications locales.
                        </p>
                      </div>
                      <div className="button-row">
                        <button
                          type="button"
                          className="button button-sm"
                          onClick={() => void reloadTabFromServer(activeTab.key)}
                        >
                          Recharger le serveur
                        </button>
                        <button
                          type="button"
                          className="button button-danger button-sm"
                          disabled={activeTab.saveState === "saving"}
                          onClick={() => void saveTab(activeTab.key, { force: true })}
                        >
                          Écraser avec mes modifications
                        </button>
                      </div>
                    </div>
                  )}
                  {activeAutoBlocked && (
                    <p className="ide-autosave-warning">
                      Titre ou slug invalide : la sauvegarde automatique est en pause. Corrigez les
                      métadonnées ou enregistrez manuellement.
                    </p>
                  )}
                </div>

                {activeTab.loading && <Loading label="Chargement du document…" />}
                {activeTab.error && (
                  <ErrorBox
                    error={new Error(activeTab.error)}
                    onRetry={() => void hydrateTab(activeTab.kind, activeTab.id)}
                  />
                )}

                {!activeTab.loading && !activeTab.error && (
                  <div className="ide-document-content">
                    {activeTab.recovery && (
                      <div className="ide-recovery-banner" role="status">
                        <div>
                          <strong>Modifications locales récupérables</strong>
                          <p className="small muted">
                            Une sauvegarde locale non enregistrée a été trouvée (
                            {formatDateTime(new Date(activeTab.recovery.backupAt).toISOString())}).
                            Récupérez-la pour reprendre après une interruption.
                          </p>
                        </div>
                        <div className="button-row">
                          <button
                            type="button"
                            className="button button-primary button-sm"
                            onClick={() => recoverTab(activeTab.key)}
                          >
                            Récupérer
                          </button>
                          <button
                            type="button"
                            className="button button-ghost button-sm"
                            onClick={() => ignoreRecovery(activeTab.key)}
                          >
                            Ignorer
                          </button>
                        </div>
                      </div>
                    )}

                    {activeTab.kind === "page" || activeTab.kind === "article" ? (
                      <IdeMarkdownEditor
                        key={activeTab.key}
                        id={`ide-editor-${activeTab.key}`}
                        value={(activeTab.data as IdePageData | IdeArticleData).contentMd}
                        onChange={(value) =>
                          updateActiveData(
                            (data) =>
                              ({ ...(data as IdePageData | IdeArticleData), contentMd: value }) as import("./ideModel").IdeData,
                          )
                        }
                        textareaRef={textareaRef}
                        onInsertRequest={() => {
                          setRightPanel("media");
                          setRightVisible(true);
                        }}
                      />
                    ) : (
                      <div className="ide-structured-doc">
                        <div className="ide-structured-card">
                          <p className="eyebrow">{KIND_LABELS[activeTab.kind]}</p>
                          <h2>
                            {activeTab.kind === "technology"
                              ? (activeTab.data as IdeTechnologyData).name
                              : (activeTab.data as { title: string }).title}
                          </h2>
                          {(activeTab.kind === "documentation" || activeTab.kind === "technology") && (
                            <p className="muted">
                              {(activeTab.data as IdeDocumentationData | IdeTechnologyData).description ||
                                "Aucune description."}
                            </p>
                          )}
                          <p className="small muted">
                            Les métadonnées, le slug, le parent, le statut de publication et l'ordre
                            d'affichage se modifient dans le panneau <strong>Propriétés</strong>.
                          </p>
                          <div className="button-row">
                            <button
                              type="button"
                              className="button button-sm"
                              onClick={() => {
                                setRightPanel("properties");
                                setRightVisible(true);
                              }}
                            >
                              Ouvrir les propriétés
                            </button>
                            {activeTab.kind === "technology" && (
                              <button
                                type="button"
                                className="button button-sm"
                                onClick={() => openCreate("documentation", activeTab.id)}
                              >
                                <PlusIcon width={13} height={13} /> Nouvelle documentation
                              </button>
                            )}
                            {activeTab.kind === "documentation" && (
                              <button
                                type="button"
                                className="button button-sm"
                                onClick={() => openCreate("chapter", activeTab.id)}
                              >
                                <PlusIcon width={13} height={13} /> Nouveau chapitre
                              </button>
                            )}
                            {activeTab.kind === "chapter" && (
                              <button
                                type="button"
                                className="button button-sm"
                                onClick={() => openCreate("page", activeTab.id)}
                              >
                                <PlusIcon width={13} height={13} /> Nouvelle page
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {rightVisible && (
          <>
            <div
              className="ide-resizer"
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="Redimensionner le panneau contextuel"
              aria-valuemin={240}
              aria-valuemax={640}
              aria-valuenow={Math.round(rightWidth)}
              title="Glisser ou utiliser les flèches pour redimensionner ; double-clic pour réinitialiser"
              onPointerDown={startResize("right")}
              onKeyDown={onResizerKeyDown("right")}
              onDoubleClick={resetPanelWidth("right")}
            />
            <aside className="ide-right" style={{ width: rightWidth }} aria-label="Panneau contextuel">
              <div className="ide-right-tabs" role="tablist" aria-label="Panneaux contextuels">
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightPanel === "properties"}
                  tabIndex={rightPanel === "properties" ? 0 : -1}
                  className={`ide-right-tab${rightPanel === "properties" ? " is-active" : ""}`}
                  onClick={() => setRightPanel("properties")}
                  onKeyDown={onPanelTabKeyDown}
                >
                  Propriétés
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightPanel === "media"}
                  tabIndex={rightPanel === "media" ? 0 : -1}
                  className={`ide-right-tab${rightPanel === "media" ? " is-active" : ""}`}
                  onClick={() => setRightPanel("media")}
                  onKeyDown={onPanelTabKeyDown}
                >
                  Médias
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightPanel === "history"}
                  tabIndex={rightPanel === "history" ? 0 : -1}
                  className={`ide-right-tab${rightPanel === "history" ? " is-active" : ""}`}
                  onClick={() => setRightPanel("history")}
                  onKeyDown={onPanelTabKeyDown}
                >
                  Historique
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightPanel === "recent"}
                  tabIndex={rightPanel === "recent" ? 0 : -1}
                  className={`ide-right-tab${rightPanel === "recent" ? " is-active" : ""}`}
                  onClick={() => setRightPanel("recent")}
                  onKeyDown={onPanelTabKeyDown}
                >
                  Récents
                </button>
              </div>
              <div className="ide-right-body">
                {rightPanel === "properties" && (
                  activeTab && !activeTab.loading && !activeTab.error ? (
                    <IdeProperties
                      tab={activeTab}
                      tree={treeQuery.data}
                      categories={categoriesQuery.data?.categories}
                      tags={tagsQuery.data?.tags}
                      categoriesLoading={
                        activeTab.kind === "article" &&
                        (categoriesQuery.isLoading || tagsQuery.isLoading)
                      }
                      onChange={(updater) => updateActiveData(updater)}
                      onSave={() => void saveTab(activeTab.key)}
                      saving={activeTab.saveState === "saving"}
                      dirty={activeDirty}
                    />
                  ) : (
                    <div className="ide-panel-empty">
                      <FileTextIcon width={22} height={22} />
                      <p>Ouvrez un document pour modifier ses propriétés.</p>
                    </div>
                  )
                )}

                {rightPanel === "media" && (
                  <IdeMediaPanel
                    canInsert={Boolean(activeTab && activeIsDoc && !activeTab.loading && !activeTab.error)}
                    onInsert={insertIntoActive}
                    onChanged={() => undefined}
                  />
                )}

                {rightPanel === "history" && (
                  <IdeHistoryPanel
                    key={activeTab?.key ?? "none"}
                    resourceType={
                      activeTab && (activeTab.kind === "page" || activeTab.kind === "article")
                        ? activeTab.kind
                        : null
                    }
                    resourceId={activeTab ? activeTab.id : null}
                    onRestored={handleRestored}
                  />
                )}

                {rightPanel === "recent" && (
                  <div className="ide-recent-panel">
                    <div className="ide-history-header">
                      <span className="small muted">Documents récemment ouverts</span>
                      {recent.length > 0 && (
                        <button
                          type="button"
                          className="button button-ghost button-sm"
                          onClick={() => {
                            clearRecent();
                            setRecent([]);
                          }}
                        >
                          Effacer
                        </button>
                      )}
                    </div>
                    {recent.length === 0 ? (
                      <p className="ide-explorer-message muted">Aucun document récent.</p>
                    ) : (
                      <ul className="ide-history-list">
                        {recent.map((item) => (
                          <li key={item.key} className="ide-history-item">
                            <button
                              type="button"
                              className="ide-recent-item"
                              onClick={() => openTab(item.kind, item.id)}
                            >
                              <span className="badge badge-muted">{KIND_LABELS[item.kind]}</span>
                              <span>{item.title}</span>
                              <span className="small muted">
                                {formatDateTime(new Date(item.openedAt).toISOString())}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {Object.keys(backups).length > 0 && (
                      <>
                        <p className="ide-panel-subtitle">Sauvegardes locales en attente</p>
                        <ul className="ide-history-list">
                          {Object.entries(backups).map(([key, entry]) => {
                            const parsed = parseTabKey(key);
                            if (!parsed) return null;
                            return (
                              <li key={key} className="ide-history-item">
                                <button
                                  type="button"
                                  className="ide-recent-item"
                                  onClick={() => openTab(parsed.kind, parsed.id)}
                                >
                                  <span className="badge badge-warning">Locale</span>
                                  <span>{dataTitle(parsed.kind, entry.data) || key}</span>
                                  <span className="small muted">
                                    {formatDateTime(new Date(entry.savedAt).toISOString())}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>

      <IdeCreateDialog
        open={createState.open}
        kind={createState.kind}
        tree={treeQuery.data}
        defaultParentId={createState.parentId}
        onClose={() => setCreateState({ open: false, kind: null })}
        onCreated={(kind, id) => void handleCreated(kind, id)}
        onTreeDirty={invalidateTree}
      />
      <IdeRenameDialog
        open={Boolean(renameState)}
        kind={renameState?.kind ?? null}
        initialTitle={renameState?.title ?? ""}
        initialSlug={renameState?.slug ?? ""}
        pending={renamePending}
        error={renameError}
        onClose={() => setRenameState(null)}
        onSubmit={(title, slug) => void submitRename(title, slug)}
      />
      <IdeMoveDialog
        open={Boolean(moveState)}
        kind={moveState?.kind ?? null}
        tree={treeQuery.data}
        currentParentId={moveState?.parentId ?? ""}
        pending={movePending}
        error={moveError}
        onClose={() => setMoveState(null)}
        onSubmit={(parentId) => void submitMove(parentId)}
      />
      <IdeDeleteDialog
        open={Boolean(deleteState)}
        kind={deleteState?.kind ?? null}
        title={deleteState?.title ?? ""}
        tree={treeQuery.data}
        id={deleteState?.id ?? ""}
        unsavedCount={deleteUnsavedCount}
        pending={deletePending}
        error={deleteError}
        onClose={() => setDeleteState(null)}
        onConfirm={() => void confirmDelete()}
      />
      <IdeQuickOpen
        open={quickOpen}
        items={flatItems}
        onClose={() => setQuickOpen(false)}
        onSelect={(kind, id) => {
          setQuickOpen(false);
          openTab(kind, id);
        }}
      />
      <IdeShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
