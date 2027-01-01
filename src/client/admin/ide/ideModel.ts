import type {
  AdminArticleDetail,
  AdminPageDetail,
  IdeArticleNode,
  IdeChapterNode,
  IdeDocumentationNode,
  IdePageNode,
  IdeTechnologyNode,
  IdeTreePayload,
} from "@shared/types";
import type { AccessLevel as AccessLevelType } from "@shared/constants";

export type IdeKind = "page" | "article" | "chapter" | "documentation" | "technology";

export interface IdePageData {
  kind: "page";
  title: string;
  slug: string;
  chapterId: string;
  contentMd: string;
  accessLevel: AccessLevelType;
  status: "draft" | "published";
  sortOrder: number;
  scheduledAt: string;
  documentationId: string;
  documentationTitle: string;
  technologyName: string;
  techSlug: string;
  docSlug: string;
  chapterSlug: string;
  chapters: Array<{ id: string; title: string }>;
  publishedAt: string | null;
  updatedAt: string;
}

export interface IdeArticleData {
  kind: "article";
  title: string;
  slug: string;
  excerpt: string;
  contentMd: string;
  accessLevel: AccessLevelType;
  status: "draft" | "published";
  scheduledAt: string;
  categoryIds: string[];
  tagIds: string[];
  publishedAt: string | null;
  updatedAt: string;
}

export interface IdeChapterData {
  kind: "chapter";
  title: string;
  slug: string;
  sortOrder: number;
  documentationId: string;
}

export interface IdeDocumentationData {
  kind: "documentation";
  technologyId: string;
  title: string;
  slug: string;
  description: string;
  accessLevel: AccessLevelType;
  status: "draft" | "published" | "archived";
  sortOrder: number;
  publishedAt: string | null;
}

export interface IdeTechnologyData {
  kind: "technology";
  name: string;
  slug: string;
  description: string;
  sortOrder: number;
  updatedAt?: string;
}

export type IdeData =
  | IdePageData
  | IdeArticleData
  | IdeChapterData
  | IdeDocumentationData
  | IdeTechnologyData;

export interface IdeRecovery {
  data: IdeData;
  backupAt: number;
}

export interface IdeConflict {
  serverUpdatedAt: string | null;
}

export interface IdeTab {
  key: string;
  kind: IdeKind;
  id: string;
  title: string;
  data: IdeData;
  saved: IdeData;
  loading: boolean;
  error: string | null;
  saveState: "idle" | "saving" | "saved" | "error" | "conflict";
  saveError: string | null;
  saveErrorCode?: string | null;
  conflict?: IdeConflict | null;
  savedAt: number | null;
  recovery: IdeRecovery | null;
}

export interface FlatIdeItem {
  kind: IdeKind;
  id: string;
  title: string;
  path: string;
  search: string;
  status?: string;
  url?: string;
}

export interface IdeRecentItem {
  key: string;
  kind: IdeKind;
  id: string;
  title: string;
  openedAt: number;
}

export const SLUG_VALID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function tabKey(kind: IdeKind, id: string): string {
  return `${kind}:${id}`;
}

export function parseTabKey(key: string): { kind: IdeKind; id: string } | null {
  const index = key.indexOf(":");
  if (index <= 0) return null;
  const kind = key.slice(0, index);
  const id = key.slice(index + 1);
  if (
    !["page", "article", "chapter", "documentation", "technology"].includes(kind) ||
    !/^[0-9a-f-]{36}$/i.test(id)
  ) {
    return null;
  }
  return { kind: kind as IdeKind, id };
}

export function pageDataFromDetail(page: AdminPageDetail): IdePageData {
  return {
    kind: "page",
    title: page.title,
    slug: page.slug,
    chapterId: page.chapterId,
    contentMd: page.contentMd,
    accessLevel: page.accessLevel,
    status: page.status,
    sortOrder: page.sortOrder,
    scheduledAt: page.scheduledAt ?? "",
    documentationId: page.documentationId,
    documentationTitle: page.documentationTitle,
    technologyName: page.technologyName,
    techSlug: page.techSlug,
    docSlug: page.docSlug,
    chapterSlug: page.chapterSlug,
    chapters:
      (page as AdminPageDetail & { chapters?: Array<{ id: string; title: string }> }).chapters ?? [],
    publishedAt: page.publishedAt,
    updatedAt: page.updatedAt,
  };
}

export function articleDataFromDetail(article: AdminArticleDetail): IdeArticleData {
  return {
    kind: "article",
    title: article.title,
    slug: article.slug,
    excerpt: article.excerpt ?? "",
    contentMd: article.contentMd,
    accessLevel: article.accessLevel,
    status: article.status,
    scheduledAt: article.scheduledAt ?? "",
    categoryIds: article.categoryIds ?? [],
    tagIds: article.tagIds ?? [],
    publishedAt: article.publishedAt,
    updatedAt: article.updatedAt,
  };
}

export function chapterDataFromNode(node: IdeChapterNode): IdeChapterData {
  return {
    kind: "chapter",
    title: node.title,
    slug: node.slug,
    sortOrder: node.sortOrder,
    documentationId: node.documentationId,
  };
}

export function documentationDataFromNode(node: IdeDocumentationNode): IdeDocumentationData {
  return {
    kind: "documentation",
    technologyId: node.technologyId,
    title: node.title,
    slug: node.slug,
    description: node.description ?? "",
    accessLevel: node.accessLevel,
    status: node.status,
    sortOrder: node.sortOrder,
    publishedAt: node.publishedAt,
  };
}

export function technologyDataFromNode(node: IdeTechnologyNode): IdeTechnologyData {
  return {
    kind: "technology",
    name: node.name,
    slug: node.slug,
    description: node.description ?? "",
    sortOrder: node.sortOrder,
  };
}

/** Empreinte textuelle d'un onglet pour détecter les modifications non enregistrées. */
export function snapshot(kind: IdeKind, data: IdeData): string {
  switch (kind) {
    case "page": {
      const d = data as IdePageData;
      return JSON.stringify([
        d.title,
        d.slug,
        d.chapterId,
        d.contentMd,
        d.accessLevel,
        d.status,
        d.sortOrder,
        d.scheduledAt,
      ]);
    }
    case "article": {
      const d = data as IdeArticleData;
      return JSON.stringify([
        d.title,
        d.slug,
        d.excerpt,
        d.contentMd,
        d.accessLevel,
        d.status,
        d.scheduledAt,
        [...d.categoryIds].sort(),
        [...d.tagIds].sort(),
      ]);
    }
    case "chapter": {
      const d = data as IdeChapterData;
      return JSON.stringify([d.title, d.slug, d.sortOrder, d.documentationId]);
    }
    case "documentation": {
      const d = data as IdeDocumentationData;
      return JSON.stringify([
        d.technologyId,
        d.title,
        d.slug,
        d.description,
        d.accessLevel,
        d.status,
        d.sortOrder,
      ]);
    }
    case "technology": {
      const d = data as IdeTechnologyData;
      return JSON.stringify([d.name, d.slug, d.description, d.sortOrder]);
    }
  }
}

export function isDirty(tab: IdeTab): boolean {
  if (tab.loading) return false;
  return snapshot(tab.kind, tab.data) !== snapshot(tab.kind, tab.saved);
}

export interface AutoPayload {
  valid: boolean;
  body: Record<string, unknown>;
}

interface AutoFieldSpec {
  field: string;
  api: string;
}

const AUTO_FIELDS: Record<IdeKind, AutoFieldSpec[]> = {
  page: [
    { field: "title", api: "title" },
    { field: "slug", api: "slug" },
    { field: "contentMd", api: "contentMd" },
  ],
  article: [
    { field: "title", api: "title" },
    { field: "slug", api: "slug" },
    { field: "excerpt", api: "excerpt" },
    { field: "contentMd", api: "contentMd" },
  ],
  chapter: [
    { field: "title", api: "title" },
    { field: "slug", api: "slug" },
  ],
  documentation: [
    { field: "title", api: "title" },
    { field: "slug", api: "slug" },
    { field: "description", api: "description" },
  ],
  technology: [
    { field: "name", api: "name" },
    { field: "slug", api: "slug" },
    { field: "description", api: "description" },
  ],
};

export interface SavePayloadOptions {
  /** Ignore le contrôle de version serveur (résolution explicite d'un conflit). */
  force?: boolean;
}

/** Champs enregistrés automatiquement (sans changement de statut ni de métadonnées sensibles). */
export function buildAutoPayload(
  kind: IdeKind,
  data: IdeData,
  options?: SavePayloadOptions,
): AutoPayload {
  if (kind === "page" || kind === "article" || kind === "chapter" || kind === "documentation") {
    const d = data as { title: string; slug: string };
    if (!d.title.trim() || d.title.trim().length > 160) return { valid: false, body: {} };
    if (!SLUG_VALID.test(d.slug.trim()) || d.slug.trim().length > 100) {
      return { valid: false, body: {} };
    }
  }
  if (kind === "technology") {
    const d = data as IdeTechnologyData;
    if (!d.name.trim() || d.name.trim().length > 80) return { valid: false, body: {} };
    if (!SLUG_VALID.test(d.slug.trim()) || d.slug.trim().length > 100) {
      return { valid: false, body: {} };
    }
    if (d.description.trim().length > 500) return { valid: false, body: {} };
  }
  if (kind === "documentation" && (data as IdeDocumentationData).description.trim().length > 1000) {
    return { valid: false, body: {} };
  }
  if (kind === "article" && (data as IdeArticleData).excerpt.trim().length > 500) {
    return { valid: false, body: {} };
  }
  const body: Record<string, unknown> = {};
  for (const spec of AUTO_FIELDS[kind]) {
    const raw = (data as unknown as Record<string, unknown>)[spec.field];
    if (typeof raw === "string") {
      body[spec.api] =
        spec.field === "contentMd"
          ? raw
          : spec.field === "description" || spec.field === "excerpt"
            ? raw.trim() || null
            : raw.trim();
    }
  }
  if (kind === "page" || kind === "article") {
    body.autosave = true;
    const updatedAt = (data as { updatedAt?: string }).updatedAt;
    if (!options?.force && updatedAt) body.expectedUpdatedAt = updatedAt;
  }
  return { valid: true, body };
}

/** Applique les champs auto-enregistrés à l'instantané de référence après un autosave. */
export function applyAutoPayload(kind: IdeKind, saved: IdeData, body: Record<string, unknown>): IdeData {
  const next = { ...saved } as unknown as Record<string, unknown>;
  const d = saved as unknown as Record<string, unknown>;
  for (const spec of AUTO_FIELDS[kind]) {
    const value = body[spec.api];
    if (value !== undefined) {
      if (value === null) next[spec.field] = "";
      else next[spec.field] = value;
    }
  }
  if (kind === "page" || kind === "article") {
    // `updatedAt` est fourni par la réponse serveur si disponible.
    void d;
  }
  return next as unknown as IdeData;
}

export function autoBodyForCompare(body: Record<string, unknown>): string {
  const copy = { ...body };
  delete copy.autosave;
  delete copy.expectedUpdatedAt;
  return JSON.stringify(copy);
}

export function formatDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDateTimeLocal(value: string): string | null {
  if (!value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function toApiScheduledAt(value: string): string | null {
  if (!value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

// --- Arborescence ---------------------------------------------------------

export function findTechnology(tree: IdeTreePayload, id: string): IdeTechnologyNode | null {
  return tree.technologies.find((tech) => tech.id === id) ?? null;
}

export function findDocumentation(
  tree: IdeTreePayload,
  id: string,
): { tech: IdeTechnologyNode; doc: IdeDocumentationNode } | null {
  for (const tech of tree.technologies) {
    const doc = tech.documentations.find((item) => item.id === id);
    if (doc) return { tech, doc };
  }
  return null;
}

export function findChapter(
  tree: IdeTreePayload,
  id: string,
): { tech: IdeTechnologyNode; doc: IdeDocumentationNode; chapter: IdeChapterNode } | null {
  for (const tech of tree.technologies) {
    for (const doc of tech.documentations) {
      const chapter = doc.chapters.find((item) => item.id === id);
      if (chapter) return { tech, doc, chapter };
    }
  }
  return null;
}

export function findPage(
  tree: IdeTreePayload,
  id: string,
): { tech: IdeTechnologyNode; doc: IdeDocumentationNode; chapter: IdeChapterNode; page: IdePageNode } | null {
  for (const tech of tree.technologies) {
    for (const doc of tech.documentations) {
      for (const chapter of doc.chapters) {
        const page = chapter.pages.find((item) => item.id === id);
        if (page) return { tech, doc, chapter, page };
      }
    }
  }
  return null;
}

export function findArticle(tree: IdeTreePayload, id: string): IdeArticleNode | null {
  return tree.articles.find((item) => item.id === id) ?? null;
}

export function flattenTree(tree: IdeTreePayload): FlatIdeItem[] {
  const items: FlatIdeItem[] = [];
  for (const tech of tree.technologies) {
    const techPath = tech.name;
    items.push({
      kind: "technology",
      id: tech.id,
      title: tech.name,
      path: "Technologie",
      search: `${tech.name} ${tech.slug}`.toLowerCase(),
    });
    for (const doc of tech.documentations) {
      const docPath = `${techPath} / ${doc.title}`;
      items.push({
        kind: "documentation",
        id: doc.id,
        title: doc.title,
        path: techPath,
        status: doc.status,
        search: `${doc.title} ${doc.slug} ${tech.name}`.toLowerCase(),
      });
      for (const chapter of doc.chapters) {
        const chapterPath = `${docPath} / ${chapter.title}`;
        items.push({
          kind: "chapter",
          id: chapter.id,
          title: chapter.title,
          path: docPath,
          search: `${chapter.title} ${chapter.slug} ${doc.title} ${tech.name}`.toLowerCase(),
        });
        for (const page of chapter.pages) {
          items.push({
            kind: "page",
            id: page.id,
            title: page.title,
            path: chapterPath,
            status: page.status,
            search: `${page.title} ${page.slug} ${chapter.title} ${doc.title} ${tech.name}`.toLowerCase(),
          });
        }
      }
    }
  }
  for (const article of tree.articles) {
    items.push({
      kind: "article",
      id: article.id,
      title: article.title,
      path: "Article",
      status: article.status,
      search: `${article.title} ${article.slug} article`.toLowerCase(),
    });
  }
  return items;
}

export interface FilteredTree {
  technologies: Array<
    IdeTechnologyNode & {
      documentations: Array<
        IdeDocumentationNode & {
          chapters: Array<IdeChapterNode & { pages: IdePageNode[] }>;
        }
      >;
    }
  >;
  articles: IdeArticleNode[];
}

/** Filtre l'arborescence côté client (titre, slug, chemin) en conservant les parents. */
export function filterTree(tree: IdeTreePayload, query: string): FilteredTree {
  const q = query.trim().toLowerCase();
  if (!q) {
    return { technologies: tree.technologies, articles: tree.articles };
  }
  const matches = (title: string, slug: string, extra = ""): boolean =>
    `${title} ${slug} ${extra}`.toLowerCase().includes(q);
  const technologies: FilteredTree["technologies"] = [];
  for (const tech of tree.technologies) {
    const techMatches = matches(tech.name, tech.slug);
    const docs: FilteredTree["technologies"][number]["documentations"] = [];
    for (const doc of tech.documentations) {
      const docMatches = techMatches || matches(doc.title, doc.slug, tech.name);
      const chapters: FilteredTree["technologies"][number]["documentations"][number]["chapters"] = [];
      for (const chapter of doc.chapters) {
        const chapterMatches =
          docMatches || matches(chapter.title, chapter.slug, `${doc.title} ${tech.name}`);
        const pages = chapter.pages.filter(
          (page) =>
            chapterMatches ||
            matches(page.title, page.slug, `${chapter.title} ${doc.title} ${tech.name}`),
        );
        if (chapterMatches || pages.length > 0) {
          chapters.push({ ...chapter, pages: chapterMatches ? chapter.pages : pages });
        }
      }
      if (docMatches || chapters.length > 0) {
        docs.push({ ...doc, chapters: docMatches && chapters.length === 0 ? doc.chapters : chapters });
      }
    }
    if (techMatches || docs.length > 0) {
      technologies.push({ ...tech, documentations: techMatches && docs.length === 0 ? tech.documentations : docs });
    }
  }
  const articles = tree.articles.filter((article) => matches(article.title, article.slug, "article"));
  return { technologies, articles };
}

/** Clés d'onglets à fermer lorsqu'un élément de l'arborescence est supprimé. */
export function descendantTabKeys(tree: IdeTreePayload, kind: IdeKind, id: string): string[] {
  const keys = [tabKey(kind, id)];
  if (kind === "technology") {
    const tech = findTechnology(tree, id);
    if (tech) {
      for (const doc of tech.documentations) {
        keys.push(tabKey("documentation", doc.id));
        for (const chapter of doc.chapters) {
          keys.push(tabKey("chapter", chapter.id));
          for (const page of chapter.pages) keys.push(tabKey("page", page.id));
        }
      }
    }
  } else if (kind === "documentation") {
    const found = findDocumentation(tree, id);
    if (found) {
      for (const chapter of found.doc.chapters) {
        keys.push(tabKey("chapter", chapter.id));
        for (const page of chapter.pages) keys.push(tabKey("page", page.id));
      }
    }
  } else if (kind === "chapter") {
    const found = findChapter(tree, id);
    if (found) {
      for (const page of found.chapter.pages) keys.push(tabKey("page", page.id));
    }
  }
  return keys;
}

/** Calcule le nouvel ordre d'identifiants après un déplacement d'un cran. */
export function reorderedIds(ids: string[], id: string, direction: -1 | 1): string[] | null {
  const index = ids.indexOf(id);
  if (index === -1) return null;
  const target = index + direction;
  if (target < 0 || target >= ids.length) return null;
  const next = [...ids];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

export function chapterOptions(tree: IdeTreePayload): Array<{ id: string; label: string }> {
  const options: Array<{ id: string; label: string }> = [];
  for (const tech of tree.technologies) {
    for (const doc of tech.documentations) {
      for (const chapter of doc.chapters) {
        options.push({ id: chapter.id, label: `${tech.name} › ${doc.title} › ${chapter.title}` });
      }
    }
  }
  return options;
}

export function documentationOptions(tree: IdeTreePayload): Array<{ id: string; label: string }> {
  const options: Array<{ id: string; label: string }> = [];
  for (const tech of tree.technologies) {
    for (const doc of tech.documentations) {
      options.push({ id: doc.id, label: `${tech.name} › ${doc.title}` });
    }
  }
  return options;
}

export function technologyOptions(tree: IdeTreePayload): Array<{ id: string; label: string }> {
  return tree.technologies.map((tech) => ({ id: tech.id, label: tech.name }));
}

export function defaultDataForKind(kind: IdeKind): IdeData {
  switch (kind) {
    case "page":
      return {
        kind: "page",
        title: "",
        slug: "",
        chapterId: "",
        contentMd: "",
        accessLevel: "public",
        status: "draft",
        sortOrder: 0,
        scheduledAt: "",
        documentationId: "",
        documentationTitle: "",
        technologyName: "",
        techSlug: "",
        docSlug: "",
        chapterSlug: "",
        chapters: [],
        publishedAt: null,
        updatedAt: new Date().toISOString(),
      };
    case "article":
      return {
        kind: "article",
        title: "",
        slug: "",
        excerpt: "",
        contentMd: "",
        accessLevel: "public",
        status: "draft",
        scheduledAt: "",
        categoryIds: [],
        tagIds: [],
        publishedAt: null,
        updatedAt: new Date().toISOString(),
      };
    case "chapter":
      return { kind: "chapter", title: "", slug: "", sortOrder: 0, documentationId: "" };
    case "documentation":
      return {
        kind: "documentation",
        technologyId: "",
        title: "",
        slug: "",
        description: "",
        accessLevel: "public",
        status: "draft",
        sortOrder: 0,
        publishedAt: null,
      };
    case "technology":
      return { kind: "technology", name: "", slug: "", description: "", sortOrder: 0 };
  }
}

// --- Stockage local (récupération, onglets, préférences de panneaux) ------

const STORAGE_PREFIX = "infoboule.ide.v1.";

export function storageGet<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function storageSet(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    // Stockage local indisponible ou plein : l'édition reste fonctionnelle.
  }
}

export function storageRemove(key: string): void {
  try {
    window.localStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    // Ignoré.
  }
}

export interface LocalBackupEntry {
  data: IdeData;
  savedAt: number;
}

export function loadBackups(): Record<string, LocalBackupEntry> {
  return storageGet<Record<string, LocalBackupEntry>>("backups", {});
}

export function saveBackup(key: string, data: IdeData): void {
  const backups = loadBackups();
  backups[key] = { data, savedAt: Date.now() };
  const keys = Object.keys(backups);
  if (keys.length > 40) {
    keys
      .sort((a, b) => (backups[a]?.savedAt ?? 0) - (backups[b]?.savedAt ?? 0))
      .slice(0, keys.length - 40)
      .forEach((oldKey) => delete backups[oldKey]);
  }
  storageSet("backups", backups);
}

export function removeBackup(key: string): void {
  const backups = loadBackups();
  if (!(key in backups)) return;
  delete backups[key];
  storageSet("backups", backups);
}

export function loadRecent(): IdeRecentItem[] {
  return storageGet<IdeRecentItem[]>("recent", []);
}

export function pushRecent(item: Omit<IdeRecentItem, "openedAt">): IdeRecentItem[] {
  const list = loadRecent().filter((entry) => entry.key !== item.key);
  const next = [{ ...item, openedAt: Date.now() }, ...list].slice(0, 15);
  storageSet("recent", next);
  return next;
}

export function clearRecent(): void {
  storageSet("recent", []);
}

export function getAccessLevelOf(data: IdeData): AccessLevelType {
  return (data as { accessLevel?: AccessLevelType }).accessLevel ?? "public";
}
