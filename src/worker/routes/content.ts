import { Hono } from "hono";
import { z } from "zod";
import type { AccessLevel } from "../../shared/constants";
import type { DocProgress } from "../../shared/types";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { allowedLevels, assertAccess, canAccess } from "../lib/access";
import { loadCommentTarget, touchReadingProgress } from "../lib/content";
import { touchReadingHistory } from "../lib/history";
import { getCompleted, getFavoriteId } from "../lib/personal";
import { getDocProgress } from "../lib/progress";
import { notFound } from "../lib/errors";
import { sanitizeHighlight } from "../lib/markdown";
import { storageGet } from "../lib/storage";
import { assertUuid, parseBody } from "../lib/validation";

export const contentRoutes = new Hono<AppEnv>();

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function asToc(value: unknown): Array<{ id: string; text: string; level: number }> {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is { id: string; text: string; level: number } =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as { id?: unknown }).id === "string" &&
      typeof (item as { text?: unknown }).text === "string" &&
      typeof (item as { level?: unknown }).level === "number",
  );
}

interface ArticleRow {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  content_html?: string;
  toc?: unknown;
  access_level: AccessLevel;
  status?: "draft" | "published";
  published_at: Date | string | null;
  updated_at?: Date | string;
  categories: Array<{ id: string; name: string; slug: string }>;
  tags: Array<{ id: string; name: string; slug: string }>;
}

function mapArticleSummary(row: ArticleRow) {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    excerpt: row.excerpt,
    accessLevel: row.access_level,
    status: row.status,
    publishedAt: iso(row.published_at),
    updatedAt: iso(row.updated_at) ?? undefined,
    categories: row.categories ?? [],
    tags: row.tags ?? [],
  };
}

const ARTICLE_COLUMNS = `
  a.id, a.title, a.slug::text AS slug, a.excerpt, a.access_level, a.status,
  a.published_at, a.updated_at,
  COALESCE((
    SELECT json_agg(json_build_object('id', cat.id, 'name', cat.name::text, 'slug', cat.slug::text) ORDER BY cat.name)
      FROM infoboule.article_categories ac JOIN infoboule.categories cat ON cat.id = ac.category_id
     WHERE ac.article_id = a.id
  ), '[]'::json) AS categories,
  COALESCE((
    SELECT json_agg(json_build_object('id', tg.id, 'name', tg.name::text, 'slug', tg.slug::text) ORDER BY tg.name)
      FROM infoboule.article_tags at JOIN infoboule.tags tg ON tg.id = at.tag_id
     WHERE at.article_id = a.id
  ), '[]'::json) AS tags
`;

// --- Accueil --------------------------------------------------------------
contentRoutes.get("/home", async (c) => {
  const db = c.get("db");
  const user = c.get("user");

  const technologiesQuery = db.query<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    sort_order: number;
    doc_count: number;
  }>(
    `SELECT t.id, t.name::text AS name, t.slug::text AS slug, t.description, t.sort_order,
            (SELECT count(*)::int
               FROM infoboule.documentations d
               JOIN infoboule.chapters c ON c.documentation_id = d.id
               JOIN infoboule.pages p ON p.chapter_id = c.id
              WHERE d.technology_id = t.id AND d.status = 'published' AND p.status = 'published') AS doc_count
       FROM infoboule.technologies t
      ORDER BY t.sort_order, t.name`,
  );

  const docsQuery = db.query<{
    id: string;
    title: string;
    slug: string;
    description: string | null;
    access_level: AccessLevel;
    status: string;
    published_at: Date | string | null;
    sort_order: number;
    tech_name: string;
    tech_slug: string;
    page_count: number;
  }>(
    `SELECT d.id, d.title, d.slug::text AS slug, d.description, d.access_level, d.status,
            d.published_at, d.sort_order, t.name::text AS tech_name, t.slug::text AS tech_slug,
            (SELECT count(*)::int FROM infoboule.chapters c JOIN infoboule.pages p ON p.chapter_id = c.id
              WHERE c.documentation_id = d.id AND p.status = 'published') AS page_count
       FROM infoboule.documentations d
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE d.status = 'published'
        AND EXISTS (SELECT 1 FROM infoboule.chapters c JOIN infoboule.pages p ON p.chapter_id = c.id
                     WHERE c.documentation_id = d.id AND p.status = 'published')
      ORDER BY d.published_at DESC NULLS LAST, d.title
      LIMIT 6`,
  );

  const articlesQuery = db.query<ArticleRow>(
    `SELECT ${ARTICLE_COLUMNS}
       FROM infoboule.articles a
      WHERE a.status = 'published'
      ORDER BY a.published_at DESC NULLS LAST
      LIMIT 6`,
  );

  const [technologies, docs, articles] = await Promise.all([
    technologiesQuery,
    docsQuery,
    articlesQuery,
  ]);

  let resume: Array<{
    resourceType: "page" | "article";
    resourceId: string;
    title: string;
    url: string;
    progress: number | null;
    lastReadAt: string;
  }> = [];
  if (user) {
    const { rows } = await db.query<{
      resource_type: "page" | "article";
      resource_id: string;
      progress: string | number | null;
      last_read_at: Date;
      page_title: string | null;
      page_access: AccessLevel | null;
      page_status: string | null;
      doc_status: string | null;
      tech_slug: string | null;
      doc_slug: string | null;
      chapter_slug: string | null;
      page_slug: string | null;
      article_title: string | null;
      article_access: AccessLevel | null;
      article_status: string | null;
      article_slug: string | null;
    }>(
      `SELECT rp.resource_type, rp.resource_id, rp.progress, rp.last_read_at,
              p.title AS page_title, p.access_level AS page_access, p.status AS page_status,
              d.status AS doc_status, t.slug::text AS tech_slug, d.slug::text AS doc_slug,
              c.slug::text AS chapter_slug, p.slug::text AS page_slug,
              a.title AS article_title, a.access_level AS article_access, a.status AS article_status,
              a.slug::text AS article_slug
         FROM infoboule.reading_progress rp
         LEFT JOIN infoboule.pages p ON rp.resource_type = 'page' AND p.id = rp.resource_id
         LEFT JOIN infoboule.chapters c ON c.id = p.chapter_id
         LEFT JOIN infoboule.documentations d ON d.id = c.documentation_id
         LEFT JOIN infoboule.technologies t ON t.id = d.technology_id
         LEFT JOIN infoboule.articles a ON rp.resource_type = 'article' AND a.id = rp.resource_id
        WHERE rp.user_id = $1
        ORDER BY rp.last_read_at DESC
        LIMIT 10`,
      [user.id],
    );
    resume = [];
    for (const row of rows) {
      if (resume.length >= 5) break;
      if (row.resource_type === "page") {
        if (
          !row.page_title ||
          row.page_status !== "published" ||
          row.doc_status !== "published" ||
          !row.tech_slug ||
          !row.doc_slug ||
          !row.chapter_slug ||
          !row.page_slug ||
          !canAccess(user, row.page_access ?? "premium")
        ) {
          continue;
        }
        resume.push({
          resourceType: "page",
          resourceId: row.resource_id,
          title: row.page_title,
          url: `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.page_slug}`,
          progress: row.progress === null ? null : Number(row.progress),
          lastReadAt: new Date(row.last_read_at).toISOString(),
        });
      } else {
        if (
          !row.article_title ||
          row.article_status !== "published" ||
          !row.article_slug ||
          !canAccess(user, row.article_access ?? "premium")
        ) {
          continue;
        }
        resume.push({
          resourceType: "article",
          resourceId: row.resource_id,
          title: row.article_title,
          url: `/articles/${row.article_slug}`,
          progress: row.progress === null ? null : Number(row.progress),
          lastReadAt: new Date(row.last_read_at).toISOString(),
        });
      }
    }
  }

  return c.json({
    technologies: technologies.rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      sortOrder: row.sort_order,
      docCount: row.doc_count,
      pageCount: row.doc_count,
    })),
    recentDocumentations: docs.rows.map((row) => ({
      id: row.id,
      title: row.title,
      slug: row.slug,
      description: row.description,
      accessLevel: row.access_level,
      status: row.status,
      publishedAt: iso(row.published_at),
      sortOrder: row.sort_order,
      pageCount: row.page_count,
      techName: row.tech_name,
      techSlug: row.tech_slug,
    })),
    recentArticles: articles.rows.map(mapArticleSummary),
    resume,
  });
});

// --- Technologies ---------------------------------------------------------
contentRoutes.get("/technologies", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    sort_order: number;
    documentations: Array<{
      title: string;
      slug: string;
      description: string | null;
      accessLevel: AccessLevel;
      pageCount: number;
    }>;
  }>(
    `SELECT t.id, t.name::text AS name, t.slug::text AS slug, t.description, t.sort_order,
            COALESCE((
              SELECT json_agg(json_build_object(
                'title', d.title, 'slug', d.slug::text, 'description', d.description,
                'accessLevel', d.access_level,
                'pageCount', (SELECT count(*)::int FROM infoboule.chapters c JOIN infoboule.pages p ON p.chapter_id = c.id
                               WHERE c.documentation_id = d.id AND p.status = 'published')
              ) ORDER BY d.sort_order, d.title)
                FROM infoboule.documentations d
               WHERE d.technology_id = t.id AND d.status = 'published'
                 AND EXISTS (SELECT 1 FROM infoboule.chapters c JOIN infoboule.pages p ON p.chapter_id = c.id
                              WHERE c.documentation_id = d.id AND p.status = 'published')
            ), '[]'::json) AS documentations
       FROM infoboule.technologies t
      ORDER BY t.sort_order, t.name`,
  );
  return c.json({
    technologies: rows.map((row) => {
      const docs = Array.isArray(row.documentations) ? row.documentations : [];
      const pageCount = docs.reduce((sum, doc) => sum + Number(doc.pageCount ?? 0), 0);
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description,
        sortOrder: row.sort_order,
        docCount: pageCount,
        pageCount,
        documentations: docs.map((doc) => ({
          title: doc.title,
          slug: doc.slug,
          description: doc.description,
          accessLevel: doc.accessLevel,
          pageCount: Number(doc.pageCount ?? 0),
        })),
      };
    }),
  });
});

// --- Documentation : arborescence ----------------------------------------
contentRoutes.get("/docs/:techSlug/:docSlug", async (c) => {
  const db = c.get("db");
  const user = c.get("user");
  const isAdmin = user?.role === "admin";
  const { techSlug, docSlug } = c.req.param();
  const { rows } = await db.query<{
    id: string;
    title: string;
    slug: string;
    description: string | null;
    access_level: AccessLevel;
    status: "draft" | "published" | "archived";
    published_at: Date | string | null;
    sort_order: number;
    technology_id: string;
    tech_name: string;
    tech_slug: string;
  }>(
    `SELECT d.id, d.title, d.slug::text AS slug, d.description, d.access_level, d.status,
            d.published_at, d.sort_order, d.technology_id,
            t.name::text AS tech_name, t.slug::text AS tech_slug
       FROM infoboule.documentations d
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE t.slug = $1 AND d.slug = $2`,
    [techSlug, docSlug],
  );
  const doc = rows[0];
  if (!doc || (doc.status !== "published" && !isAdmin)) {
    throw notFound("Documentation introuvable.");
  }
  const chaptersResult = await db.query<{
    id: string;
    title: string;
    slug: string;
    sort_order: number;
    pages: Array<{
      id: string;
      title: string;
      slug: string;
      accessLevel: AccessLevel;
      status: string;
      sortOrder: number;
    }>;
  }>(
    `SELECT c.id, c.title, c.slug::text AS slug, c.sort_order,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', p.id, 'title', p.title, 'slug', p.slug::text,
                'accessLevel', p.access_level, 'status', p.status, 'sortOrder', p.sort_order
              ) ORDER BY p.sort_order, p.title)
                FROM infoboule.pages p
               WHERE p.chapter_id = c.id AND (p.status = 'published' OR $2::boolean)
            ), '[]'::json) AS pages
       FROM infoboule.chapters c
      WHERE c.documentation_id = $1
      ORDER BY c.sort_order, c.title`,
    [doc.id, isAdmin],
  );
  let favoriteId: string | null = null;
  let myProgress: DocProgress | null = null;
  if (user) {
    try {
      favoriteId = await getFavoriteId(db, user.id, "documentation", doc.id);
      if (doc.status === "published") {
        await touchReadingHistory(db, user.id, "documentation", doc.id);
        myProgress = await getDocProgress(db, user, doc.id, doc.tech_slug, doc.slug);
      }
    } catch (error) {
      console.error("doc_personal_load_failed", error);
    }
  }
  return c.json({
    favoriteId,
    myProgress,
    documentation: {
      id: doc.id,
      technologyId: doc.technology_id,
      title: doc.title,
      slug: doc.slug,
      description: doc.description,
      accessLevel: doc.access_level,
      status: doc.status,
      publishedAt: iso(doc.published_at),
      sortOrder: doc.sort_order,
      techName: doc.tech_name,
      techSlug: doc.tech_slug,
    },
    chapters: chaptersResult.rows.map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      slug: chapter.slug,
      sortOrder: chapter.sort_order,
      pages: (Array.isArray(chapter.pages) ? chapter.pages : []).map((page) => ({
        ...page,
        accessible: page.status === "published" && canAccess(user, page.accessLevel),
      })),
    })),
  });
});

// --- Documentation : page -------------------------------------------------
contentRoutes.get("/docs/:techSlug/:docSlug/:chapterSlug/:pageSlug", async (c) => {
  const db = c.get("db");
  const user = c.get("user");
  const isAdmin = user?.role === "admin";
  const { techSlug, docSlug, chapterSlug, pageSlug } = c.req.param();
  const { rows } = await db.query<{
    id: string;
    title: string;
    page_slug: string;
    content_html: string;
    toc: unknown;
    access_level: AccessLevel;
    page_status: string;
    published_at: Date | string | null;
    updated_at: Date | string;
    chapter_title: string;
    chapter_slug: string;
    doc_title: string;
    doc_slug: string;
    doc_status: string;
    tech_name: string;
    tech_slug: string;
  }>(
    `SELECT p.id, p.title, p.slug::text AS page_slug, p.content_html, p.toc, p.access_level,
            p.status AS page_status, p.published_at, p.updated_at,
            c.title AS chapter_title, c.slug::text AS chapter_slug,
            d.title AS doc_title, d.slug::text AS doc_slug, d.status AS doc_status,
            t.name::text AS tech_name, t.slug::text AS tech_slug
       FROM infoboule.pages p
       JOIN infoboule.chapters c ON c.id = p.chapter_id
       JOIN infoboule.documentations d ON d.id = c.documentation_id
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE t.slug = $1 AND d.slug = $2 AND c.slug = $3 AND p.slug = $4`,
    [techSlug, docSlug, chapterSlug, pageSlug],
  );
  const page = rows[0];
  if (!page) throw notFound("Page introuvable.");
  const published = page.page_status === "published" && page.doc_status === "published";
  if (!published && !isAdmin) throw notFound("Page introuvable.");
  assertAccess(user, page.access_level);

  const siblings = await db.query<{
    id: string;
    title: string;
    page_slug: string;
    chapter_slug: string;
    access_level: AccessLevel;
  }>(
    `SELECT p.id, p.title, p.slug::text AS page_slug, c.slug::text AS chapter_slug, p.access_level
       FROM infoboule.pages p
       JOIN infoboule.chapters c ON c.id = p.chapter_id
       JOIN infoboule.documentations d ON d.id = c.documentation_id
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE t.slug = $1 AND d.slug = $2 AND p.status = 'published' AND d.status = 'published'
      ORDER BY c.sort_order, c.title, p.sort_order, p.title`,
    [techSlug, docSlug],
  );
  const index = siblings.rows.findIndex((item) => item.id === page.id);
  const previous = index > 0 ? siblings.rows[index - 1] : null;
  const following = index >= 0 && index < siblings.rows.length - 1 ? siblings.rows[index + 1] : null;
  const mapLink = (item: typeof previous) =>
    item
      ? {
          id: item.id,
          title: item.title,
          slug: item.page_slug,
          chapterSlug: item.chapter_slug,
          accessLevel: item.access_level,
          accessible: canAccess(user, item.access_level),
        }
      : null;

  let favoriteId: string | null = null;
  let completed = false;
  if (user) {
    try {
      await touchReadingProgress(db, user.id, "page", page.id);
      await touchReadingHistory(db, user.id, "page", page.id);
      favoriteId = await getFavoriteId(db, user.id, "page", page.id);
      completed = await getCompleted(db, user.id, "page", page.id);
    } catch (error) {
      console.error("progress_touch_failed", error);
    }
  }

  return c.json({
    favoriteId,
    completed,
    id: page.id,
    title: page.title,
    slug: page.page_slug,
    accessLevel: page.access_level,
    contentHtml: page.content_html,
    toc: asToc(page.toc),
    updatedAt: iso(page.updated_at),
    publishedAt: iso(page.published_at),
    breadcrumb: {
      tech: { name: page.tech_name, slug: page.tech_slug },
      doc: { title: page.doc_title, slug: page.doc_slug },
      chapter: { title: page.chapter_title, slug: page.chapter_slug },
    },
    prev: mapLink(previous),
    next: mapLink(following),
  });
});

// --- Articles -------------------------------------------------------------
contentRoutes.get("/articles", async (c) => {
  const db = c.get("db");
  const category = c.req.query("category") ?? "";
  const tag = c.req.query("tag") ?? "";
  const { rows } = await db.query<ArticleRow>(
    `SELECT ${ARTICLE_COLUMNS}
       FROM infoboule.articles a
      WHERE a.status = 'published'
        AND ($1::text = '' OR EXISTS (
          SELECT 1 FROM infoboule.article_categories ac JOIN infoboule.categories cat ON cat.id = ac.category_id
           WHERE ac.article_id = a.id AND cat.slug = $1))
        AND ($2::text = '' OR EXISTS (
          SELECT 1 FROM infoboule.article_tags at JOIN infoboule.tags tg ON tg.id = at.tag_id
           WHERE at.article_id = a.id AND tg.slug = $2))
      ORDER BY a.published_at DESC NULLS LAST, a.created_at DESC
      LIMIT 100`,
    [category, tag],
  );
  return c.json({ articles: rows.map(mapArticleSummary) });
});

contentRoutes.get("/articles/:slug", async (c) => {
  const db = c.get("db");
  const user = c.get("user");
  const slug = c.req.param("slug");
  const { rows } = await db.query<ArticleRow>(
    `SELECT ${ARTICLE_COLUMNS}, a.content_html, a.toc
       FROM infoboule.articles a
      WHERE a.slug = $1`,
    [slug],
  );
  const article = rows[0];
  if (!article || (article.status !== "published" && user?.role !== "admin")) {
    throw notFound("Article introuvable.");
  }
  assertAccess(user, article.access_level);
  let favoriteId: string | null = null;
  let completed = false;
  if (user) {
    try {
      await touchReadingProgress(db, user.id, "article", article.id);
      await touchReadingHistory(db, user.id, "article", article.id);
      favoriteId = await getFavoriteId(db, user.id, "article", article.id);
      completed = await getCompleted(db, user.id, "article", article.id);
    } catch (error) {
      console.error("progress_touch_failed", error);
    }
  }
  return c.json({
    favoriteId,
    completed,
    id: article.id,
    title: article.title,
    slug: article.slug,
    excerpt: article.excerpt,
    accessLevel: article.access_level,
    contentHtml: article.content_html ?? "",
    toc: asToc(article.toc),
    publishedAt: iso(article.published_at),
    updatedAt: iso(article.updated_at) ?? new Date().toISOString(),
    categories: article.categories ?? [],
    tags: article.tags ?? [],
  });
});

// --- Catégories et tags ---------------------------------------------------
contentRoutes.get("/categories", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    article_count: number;
  }>(
    `SELECT cat.id, cat.name::text AS name, cat.slug::text AS slug, cat.description,
            (SELECT count(*)::int FROM infoboule.article_categories ac
               JOIN infoboule.articles a ON a.id = ac.article_id
              WHERE ac.category_id = cat.id AND a.status = 'published') AS article_count
       FROM infoboule.categories cat
      ORDER BY cat.name`,
  );
  return c.json({
    categories: rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      articleCount: row.article_count,
    })),
  });
});

contentRoutes.get("/tags", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    name: string;
    slug: string;
    article_count: number;
  }>(
    `SELECT tg.id, tg.name::text AS name, tg.slug::text AS slug,
            (SELECT count(*)::int FROM infoboule.article_tags at
               JOIN infoboule.articles a ON a.id = at.article_id
              WHERE at.tag_id = tg.id AND a.status = 'published') AS article_count
       FROM infoboule.tags tg
      ORDER BY tg.name`,
  );
  return c.json({
    tags: rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      articleCount: row.article_count,
    })),
  });
});

// --- Recherche ------------------------------------------------------------
contentRoutes.get("/search", async (c) => {
  const db = c.get("db");
  const user = c.get("user");
  const rawQuery = (c.req.query("q") ?? "").trim().slice(0, 120);
  if (rawQuery.length < 2) return c.json({ results: [] });
  const levels = allowedLevels(user);

  const pagesQuery = db.query<{
    id: string;
    title: string;
    tech_slug: string;
    doc_slug: string;
    chapter_slug: string;
    item_slug: string;
    access_level: AccessLevel;
    context: string;
    snippet: string;
  }>(
    `WITH q AS (SELECT websearch_to_tsquery('french', infoboule.immutable_unaccent($1)) AS query)
     SELECT p.id, p.title, t.slug::text AS tech_slug, d.slug::text AS doc_slug,
            c.slug::text AS chapter_slug, p.slug::text AS item_slug, p.access_level,
            d.title AS context,
            ts_headline('french', coalesce(nullif(p.content_md, ''), p.title), q.query,
              'StartSel=<mark>,StopSel=</mark>,MaxWords=32,MinWords=10') AS snippet
       FROM infoboule.pages p
       JOIN infoboule.chapters c ON c.id = p.chapter_id
       JOIN infoboule.documentations d ON d.id = c.documentation_id
       JOIN infoboule.technologies t ON t.id = d.technology_id
       CROSS JOIN q
      WHERE p.status = 'published' AND d.status = 'published'
        AND p.access_level = ANY($2::text[])
        AND (
          p.search_vector @@ q.query
          OR infoboule.immutable_unaccent(p.title) ILIKE '%' || infoboule.immutable_unaccent($3) || '%'
        )
      ORDER BY (p.search_vector @@ q.query) DESC,
               ts_rank(p.search_vector, q.query) DESC,
               p.updated_at DESC
      LIMIT 8`,
    [rawQuery, levels, rawQuery],
  );

  const articlesQuery = db.query<{
    id: string;
    title: string;
    slug: string;
    access_level: AccessLevel;
    context: string;
    snippet: string;
  }>(
    `WITH q AS (SELECT websearch_to_tsquery('french', infoboule.immutable_unaccent($1)) AS query)
     SELECT a.id, a.title, a.slug::text AS slug, a.access_level,
            coalesce(a.excerpt, '') AS context,
            ts_headline('french', coalesce(nullif(a.content_md, ''), a.title), q.query,
              'StartSel=<mark>,StopSel=</mark>,MaxWords=32,MinWords=10') AS snippet
       FROM infoboule.articles a
       CROSS JOIN q
      WHERE a.status = 'published'
        AND a.access_level = ANY($2::text[])
        AND (
          a.search_vector @@ q.query
          OR infoboule.immutable_unaccent(a.title) ILIKE '%' || infoboule.immutable_unaccent($3) || '%'
        )
      ORDER BY (a.search_vector @@ q.query) DESC,
               ts_rank(a.search_vector, q.query) DESC,
               a.published_at DESC NULLS LAST
      LIMIT 8`,
    [rawQuery, levels, rawQuery],
  );

  const techQuery = db.query<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
  }>(
    `SELECT t.id, t.name::text AS name, t.slug::text AS slug, t.description
       FROM infoboule.technologies t
      WHERE infoboule.immutable_unaccent(t.name::text) ILIKE '%' || infoboule.immutable_unaccent($1) || '%'
         OR extensions.similarity(t.name::text, $1) > 0.3
      ORDER BY extensions.similarity(t.name::text, $1) DESC, t.name
      LIMIT 4`,
    [rawQuery],
  );

  const [pages, articles, techs] = await Promise.all([pagesQuery, articlesQuery, techQuery]);
  const results = [
    ...pages.rows.map((row) => ({
      type: "page" as const,
      title: row.title,
      url: `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.item_slug}`,
      snippet: sanitizeHighlight(row.snippet ?? ""),
      accessLevel: row.access_level,
      context: row.context,
    })),
    ...articles.rows.map((row) => ({
      type: "article" as const,
      title: row.title,
      url: `/articles/${row.slug}`,
      snippet: sanitizeHighlight(row.snippet ?? ""),
      accessLevel: row.access_level,
      context: row.context || null,
    })),
    ...techs.rows.map((row) => ({
      type: "technology" as const,
      title: row.name,
      url: `/technologies/${row.slug}`,
      snippet: sanitizeHighlight(row.description ?? ""),
      context: "Technologie",
    })),
  ];
  return c.json({ results });
});

// --- Médias privés (servis par le Worker après contrôle d'accès) ----------
contentRoutes.get("/media/:id", async (c) => {
  const db = c.get("db");
  const user = c.get("user");
  const id = assertUuid(c.req.param("id"));
  const { rows } = await db.query<{
    id: string;
    storage_key: string;
    thumb_key: string | null;
    mime: string;
    uploaded_by: string | null;
    accessible: boolean;
  }>(
    `SELECT m.id, m.storage_key, m.thumb_key, m.mime, m.uploaded_by,
            EXISTS (
              SELECT 1 FROM infoboule.media_links ml
              JOIN infoboule.pages p ON p.id = ml.page_id
              JOIN infoboule.chapters c ON c.id = p.chapter_id
              JOIN infoboule.documentations d ON d.id = c.documentation_id
              WHERE ml.media_id = m.id AND p.status = 'published' AND d.status = 'published'
                AND p.access_level = ANY($2::text[])
            ) OR EXISTS (
              SELECT 1 FROM infoboule.media_links ml
              JOIN infoboule.articles a ON a.id = ml.article_id
              WHERE ml.media_id = m.id AND a.status = 'published'
                AND a.access_level = ANY($2::text[])
            ) AS accessible
       FROM infoboule.media m
      WHERE m.id = $1`,
    [id, allowedLevels(user)],
  );
  const media = rows[0];
  if (!media) throw notFound("Média introuvable.");
  const allowed =
    user?.role === "admin" ||
    (user && media.uploaded_by === user.id) ||
    media.accessible;
  if (!allowed) throw notFound("Média introuvable.");

  const wantsThumb = c.req.query("variant") === "thumb" && Boolean(media.thumb_key);
  const key = wantsThumb ? media.thumb_key! : media.storage_key;
  const contentType = wantsThumb ? "image/jpeg" : media.mime;
  const object = await storageGet(c.env, "media", key);
  if (!object.ok || !object.body) throw notFound("Média introuvable.");
  return new Response(object.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

// --- Progression de lecture ----------------------------------------------
contentRoutes.post("/progress", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(
    c,
    z.object({
      resourceType: z.enum(["page", "article"]),
      resourceId: z.string(),
      progress: z.number().min(0).max(1).nullable().optional(),
    }),
  );
  const resourceId = assertUuid(body.resourceId);
  const target = await loadCommentTarget(db, user, body.resourceType, resourceId);
  await db.query(
    `INSERT INTO infoboule.reading_progress (user_id, resource_type, resource_id, progress, last_read_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id, resource_type, resource_id)
     DO UPDATE SET progress = COALESCE(EXCLUDED.progress, infoboule.reading_progress.progress), last_read_at = now()`,
    [user.id, body.resourceType, resourceId, body.progress ?? null],
  );
  try {
    await touchReadingHistory(db, user.id, body.resourceType, resourceId);
  } catch (error) {
    console.error("history_touch_failed", error);
  }
  return c.json({ ok: true, url: target.urlPath });
});
