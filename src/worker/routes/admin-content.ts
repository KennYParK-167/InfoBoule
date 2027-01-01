import { Hono, type Context } from "hono";
import type { Client } from "pg";
import { z } from "zod";
import { ACCESS_LEVELS, type AccessLevel } from "../../shared/constants";
import type { AppEnv } from "../types";
import { withTransaction } from "../db/client";
import { requireAdmin } from "../middleware";
import { audit, type AuditCategory } from "../lib/audit";
import { ApiError, notFound } from "../lib/errors";
import { detectImage } from "../lib/image";
import { extractMediaIds, renderMarkdown } from "../lib/markdown";
import { SLUG_PATTERN, slugify } from "../lib/slug";
import { storageDelete, storagePut } from "../lib/storage";
import { assertUuid, parseBody, pgError } from "../lib/validation";

export const adminContentRoutes = new Hono<AppEnv>();
adminContentRoutes.use("*", requireAdmin);

const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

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

function auditIp(c: Context<AppEnv>): Uint8Array | null {
  const ipHash = c.get("ipHash");
  return ipHash && ipHash.length > 0 ? ipHash : null;
}

async function logAudit(
  c: Context<AppEnv>,
  category: AuditCategory,
  action: string,
  targetType: string | null,
  targetId: string | null,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await audit(c.get("db"), {
    category,
    action,
    actorUserId: c.get("user")?.id ?? null,
    targetType,
    targetId,
    metadata,
    ipHash: auditIp(c),
  });
}

function handleUnique(error: unknown, mapping: Record<string, [string, string]>): never {
  const { code, constraint } = pgError(error);
  if (code === "23505" && constraint && mapping[constraint]) {
    const entry = mapping[constraint]!;
    throw new ApiError(409, entry[0], entry[1]);
  }
  throw error;
}

const slugField = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(SLUG_PATTERN, "Slug invalide (minuscules, chiffres et tirets).");

const accessLevelField = z.enum(ACCESS_LEVELS);
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Texte trop long (${max} caractères maximum).`)
    .nullable()
    .optional();

// --- Technologies ---------------------------------------------------------
adminContentRoutes.get("/technologies", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    sort_order: number;
    doc_count: number;
    page_count: number;
  }>(
    `SELECT t.id, t.name::text AS name, t.slug::text AS slug, t.description, t.sort_order,
            (SELECT count(*)::int FROM infoboule.documentations d WHERE d.technology_id = t.id) AS doc_count,
            (SELECT count(*)::int FROM infoboule.documentations d
               JOIN infoboule.chapters c ON c.documentation_id = d.id
               JOIN infoboule.pages p ON p.chapter_id = c.id
              WHERE d.technology_id = t.id) AS page_count
       FROM infoboule.technologies t
      ORDER BY t.sort_order, t.name`,
  );
  return c.json({
    technologies: rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      sortOrder: row.sort_order,
      docCount: row.doc_count,
      pageCount: row.page_count,
    })),
  });
});

const technologyCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: slugField.optional(),
  description: nullableText(500),
  sortOrder: z.number().int().min(-10000).max(10000).optional(),
});

adminContentRoutes.post("/technologies", async (c) => {
  const db = c.get("db");
  const body = await parseBody(c, technologyCreateSchema);
  const slug = body.slug ?? slugify(body.name);
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.technologies (name, slug, description, sort_order)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [body.name, slug, body.description ?? null, body.sortOrder ?? 0],
    );
    const id = rows[0]!.id;
    await logAudit(c, "content", "content.technology_created", "technology", id, { name: body.name });
    return c.json({ id, ok: true }, 201);
  } catch (error) {
    handleUnique(error, {
      technologies_name_key: ["name_taken", "Une technologie porte déjà ce nom."],
      technologies_slug_key: ["slug_taken", "Ce slug est déjà utilisé."],
    });
  }
});

adminContentRoutes.patch("/technologies/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(
    c,
    technologyCreateSchema.partial(),
  );
  const { rows } = await db.query<{
    name: string;
    slug: string;
    description: string | null;
    sort_order: number;
  }>(`SELECT name::text AS name, slug::text AS slug, description, sort_order FROM infoboule.technologies WHERE id = $1`, [
    id,
  ]);
  const existing = rows[0];
  if (!existing) throw notFound("Technologie introuvable.");
  const name = body.name ?? existing.name;
  const slug = body.slug ?? existing.slug;
  const description = body.description === undefined ? existing.description : body.description;
  const sortOrder = body.sortOrder ?? existing.sort_order;
  try {
    await db.query(
      `UPDATE infoboule.technologies SET name = $2, slug = $3, description = $4, sort_order = $5 WHERE id = $1`,
      [id, name, slug, description, sortOrder],
    );
  } catch (error) {
    handleUnique(error, {
      technologies_name_key: ["name_taken", "Une technologie porte déjà ce nom."],
      technologies_slug_key: ["slug_taken", "Ce slug est déjà utilisé."],
    });
  }
  await logAudit(c, "content", "content.technology_updated", "technology", id, { name });
  return c.json({ ok: true });
});

adminContentRoutes.delete("/technologies/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const result = await db.query(`DELETE FROM infoboule.technologies WHERE id = $1`, [id]);
  if ((result.rowCount ?? 0) === 0) throw notFound("Technologie introuvable.");
  await logAudit(c, "content", "content.technology_deleted", "technology", id);
  return c.json({ ok: true });
});

// --- Documentations -------------------------------------------------------
const documentationCreateSchema = z.object({
  technologyId: z.string(),
  title: z.string().trim().min(1).max(160),
  slug: slugField.optional(),
  description: nullableText(1000),
  accessLevel: accessLevelField.optional(),
  sortOrder: z.number().int().min(-10000).max(10000).optional(),
});

const documentationUpdateSchema = z.object({
  technologyId: z.string().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  slug: slugField.optional(),
  description: nullableText(1000),
  accessLevel: accessLevelField.optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
  sortOrder: z.number().int().min(-10000).max(10000).optional(),
});

adminContentRoutes.get("/documentations", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    technology_id: string;
    title: string;
    slug: string;
    description: string | null;
    access_level: AccessLevel;
    status: "draft" | "published" | "archived";
    published_at: Date | string | null;
    sort_order: number;
    tech_name: string;
    tech_slug: string;
    chapter_count: number;
    page_count: number;
    published_page_count: number;
  }>(
    `SELECT d.id, d.technology_id, d.title, d.slug::text AS slug, d.description, d.access_level,
            d.status, d.published_at, d.sort_order,
            t.name::text AS tech_name, t.slug::text AS tech_slug,
            (SELECT count(*)::int FROM infoboule.chapters c WHERE c.documentation_id = d.id) AS chapter_count,
            (SELECT count(*)::int FROM infoboule.chapters c JOIN infoboule.pages p ON p.chapter_id = c.id
              WHERE c.documentation_id = d.id) AS page_count,
            (SELECT count(*)::int FROM infoboule.chapters c JOIN infoboule.pages p ON p.chapter_id = c.id
              WHERE c.documentation_id = d.id AND p.status = 'published') AS published_page_count
       FROM infoboule.documentations d
       JOIN infoboule.technologies t ON t.id = d.technology_id
      ORDER BY t.sort_order, t.name, d.sort_order, d.title`,
  );
  return c.json({
    documentations: rows.map((row) => ({
      id: row.id,
      technologyId: row.technology_id,
      title: row.title,
      slug: row.slug,
      description: row.description,
      accessLevel: row.access_level,
      status: row.status,
      publishedAt: iso(row.published_at),
      sortOrder: row.sort_order,
      techName: row.tech_name,
      techSlug: row.tech_slug,
      chapterCount: row.chapter_count,
      pageCount: row.page_count,
      publishedPageCount: row.published_page_count,
    })),
  });
});

adminContentRoutes.get("/documentations/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const { rows } = await db.query<{
    id: string;
    technology_id: string;
    title: string;
    slug: string;
    description: string | null;
    access_level: AccessLevel;
    status: "draft" | "published" | "archived";
    published_at: Date | string | null;
    sort_order: number;
    tech_name: string;
    tech_slug: string;
  }>(
    `SELECT d.id, d.technology_id, d.title, d.slug::text AS slug, d.description, d.access_level,
            d.status, d.published_at, d.sort_order, t.name::text AS tech_name, t.slug::text AS tech_slug
       FROM infoboule.documentations d
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE d.id = $1`,
    [id],
  );
  const doc = rows[0];
  if (!doc) throw notFound("Documentation introuvable.");
  const chapters = await db.query<{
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
      updatedAt: string;
    }>;
  }>(
    `SELECT c.id, c.title, c.slug::text AS slug, c.sort_order,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', p.id, 'title', p.title, 'slug', p.slug::text, 'accessLevel', p.access_level,
                'status', p.status, 'sortOrder', p.sort_order, 'updatedAt', p.updated_at
              ) ORDER BY p.sort_order, p.title)
                FROM infoboule.pages p WHERE p.chapter_id = c.id
            ), '[]'::json) AS pages
       FROM infoboule.chapters c
      WHERE c.documentation_id = $1
      ORDER BY c.sort_order, c.title`,
    [id],
  );
  return c.json({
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
    chapters: chapters.rows.map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      slug: chapter.slug,
      sortOrder: chapter.sort_order,
      pages: Array.isArray(chapter.pages) ? chapter.pages : [],
    })),
  });
});

adminContentRoutes.post("/documentations", async (c) => {
  const db = c.get("db");
  const body = await parseBody(c, documentationCreateSchema);
  const technologyId = assertUuid(body.technologyId);
  const tech = await db.query(`SELECT 1 FROM infoboule.technologies WHERE id = $1`, [technologyId]);
  if ((tech.rowCount ?? 0) === 0) throw new ApiError(400, "unknown_technology", "Technologie inconnue.");
  const slug = body.slug ?? slugify(body.title);
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.documentations (technology_id, title, slug, description, access_level, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        technologyId,
        body.title,
        slug,
        body.description ?? null,
        body.accessLevel ?? "public",
        body.sortOrder ?? 0,
      ],
    );
    const id = rows[0]!.id;
    await logAudit(c, "content", "content.documentation_created", "documentation", id, {
      title: body.title,
    });
    return c.json({ id, ok: true }, 201);
  } catch (error) {
    handleUnique(error, {
      documentations_tech_slug_key: ["slug_taken", "Ce slug est déjà utilisé pour cette technologie."],
    });
  }
});

adminContentRoutes.patch("/documentations/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, documentationUpdateSchema);
  const { rows } = await db.query<{
    technology_id: string;
    title: string;
    slug: string;
    description: string | null;
    access_level: AccessLevel;
    status: "draft" | "published" | "archived";
    published_at: Date | null;
    sort_order: number;
  }>(
    `SELECT technology_id, title, slug::text AS slug, description, access_level, status, published_at, sort_order
       FROM infoboule.documentations WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Documentation introuvable.");
  const technologyId = body.technologyId ? assertUuid(body.technologyId) : existing.technology_id;
  if (technologyId !== existing.technology_id) {
    const tech = await db.query(`SELECT 1 FROM infoboule.technologies WHERE id = $1`, [technologyId]);
    if ((tech.rowCount ?? 0) === 0) throw new ApiError(400, "unknown_technology", "Technologie inconnue.");
  }
  const status = body.status ?? existing.status;
  const publishedAt = status === "published" ? existing.published_at ?? new Date() : null;
  try {
    await db.query(
      `UPDATE infoboule.documentations
          SET technology_id = $2, title = $3, slug = $4, description = $5,
              access_level = $6, status = $7, published_at = $8, sort_order = $9
        WHERE id = $1`,
      [
        id,
        technologyId,
        body.title ?? existing.title,
        body.slug ?? existing.slug,
        body.description === undefined ? existing.description : body.description,
        body.accessLevel ?? existing.access_level,
        status,
        publishedAt,
        body.sortOrder ?? existing.sort_order,
      ],
    );
  } catch (error) {
    handleUnique(error, {
      documentations_tech_slug_key: ["slug_taken", "Ce slug est déjà utilisé pour cette technologie."],
    });
  }
  await logAudit(c, "content", "content.documentation_updated", "documentation", id, { status });
  return c.json({ ok: true });
});

adminContentRoutes.delete("/documentations/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  await withTransaction(db, async () => {
    await db.query(
      `DELETE FROM infoboule.reading_progress rp
        USING infoboule.pages p, infoboule.chapters c
        WHERE rp.resource_type = 'page' AND rp.resource_id = p.id
          AND p.chapter_id = c.id AND c.documentation_id = $1`,
      [id],
    );
    const result = await db.query(`DELETE FROM infoboule.documentations WHERE id = $1`, [id]);
    if ((result.rowCount ?? 0) === 0) throw notFound("Documentation introuvable.");
    await logAudit(c, "content", "content.documentation_deleted", "documentation", id);
  });
  return c.json({ ok: true });
});

// --- Chapitres ------------------------------------------------------------
const chapterCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  slug: slugField.optional(),
  sortOrder: z.number().int().min(-10000).max(10000).optional(),
});

const chapterUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  slug: slugField.optional(),
  sortOrder: z.number().int().min(-10000).max(10000).optional(),
});

adminContentRoutes.post("/documentations/:id/chapters", async (c) => {
  const db = c.get("db");
  const docId = assertUuid(c.req.param("id"));
  const body = await parseBody(c, chapterCreateSchema);
  const doc = await db.query(`SELECT 1 FROM infoboule.documentations WHERE id = $1`, [docId]);
  if ((doc.rowCount ?? 0) === 0) throw notFound("Documentation introuvable.");
  let sortOrder = body.sortOrder;
  if (sortOrder === undefined) {
    const next = await db.query<{ next: number }>(
      `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM infoboule.chapters WHERE documentation_id = $1`,
      [docId],
    );
    sortOrder = next.rows[0]?.next ?? 1;
  }
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.chapters (documentation_id, title, slug, sort_order)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [docId, body.title, body.slug ?? slugify(body.title), sortOrder],
    );
    const id = rows[0]!.id;
    await logAudit(c, "content", "content.chapter_created", "chapter", id, { documentationId: docId });
    return c.json({ id, ok: true }, 201);
  } catch (error) {
    handleUnique(error, {
      chapters_doc_slug_key: ["slug_taken", "Ce slug est déjà utilisé dans cette documentation."],
    });
  }
});

adminContentRoutes.patch("/chapters/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, chapterUpdateSchema);
  const { rows } = await db.query<{ title: string; slug: string; sort_order: number }>(
    `SELECT title, slug::text AS slug, sort_order FROM infoboule.chapters WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Chapitre introuvable.");
  try {
    await db.query(
      `UPDATE infoboule.chapters SET title = $2, slug = $3, sort_order = $4 WHERE id = $1`,
      [id, body.title ?? existing.title, body.slug ?? existing.slug, body.sortOrder ?? existing.sort_order],
    );
  } catch (error) {
    handleUnique(error, {
      chapters_doc_slug_key: ["slug_taken", "Ce slug est déjà utilisé dans cette documentation."],
    });
  }
  await logAudit(c, "content", "content.chapter_updated", "chapter", id);
  return c.json({ ok: true });
});

adminContentRoutes.delete("/chapters/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  await withTransaction(db, async () => {
    await db.query(
      `DELETE FROM infoboule.reading_progress rp
        USING infoboule.pages p
        WHERE rp.resource_type = 'page' AND rp.resource_id = p.id AND p.chapter_id = $1`,
      [id],
    );
    const result = await db.query(`DELETE FROM infoboule.chapters WHERE id = $1`, [id]);
    if ((result.rowCount ?? 0) === 0) throw notFound("Chapitre introuvable.");
    await logAudit(c, "content", "content.chapter_deleted", "chapter", id);
  });
  return c.json({ ok: true });
});

// --- Pages ----------------------------------------------------------------
const pageCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  slug: slugField.optional(),
  contentMd: z.string().max(300000).optional(),
  accessLevel: accessLevelField.optional(),
  status: z.enum(["draft", "published"]).optional(),
  sortOrder: z.number().int().min(-10000).max(10000).optional(),
});

const pageUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  slug: slugField.optional(),
  contentMd: z.string().max(300000).optional(),
  accessLevel: accessLevelField.optional(),
  status: z.enum(["draft", "published"]).optional(),
  sortOrder: z.number().int().min(-10000).max(10000).optional(),
  chapterId: z.string().optional(),
});

async function syncMediaLinks(
  db: Client,
  target: { pageId?: string; articleId?: string },
  html: string,
): Promise<void> {
  if (target.pageId) {
    await db.query(`DELETE FROM infoboule.media_links WHERE page_id = $1`, [target.pageId]);
  }
  if (target.articleId) {
    await db.query(`DELETE FROM infoboule.media_links WHERE article_id = $1`, [target.articleId]);
  }
  for (const mediaId of extractMediaIds(html)) {
    await db.query(
      `INSERT INTO infoboule.media_links (media_id, page_id, article_id)
       SELECT m.id, $2::uuid, $3::uuid FROM infoboule.media m WHERE m.id = $1::uuid
       ON CONFLICT DO NOTHING`,
      [mediaId, target.pageId ?? null, target.articleId ?? null],
    );
  }
}

async function loadAdminPage(db: Client, id: string) {
  const { rows } = await db.query<{
    id: string;
    chapter_id: string;
    chapter_title: string;
    chapter_slug: string;
    documentation_id: string;
    documentation_title: string;
    doc_slug: string;
    technology_id: string;
    technology_name: string;
    tech_slug: string;
    title: string;
    slug: string;
    content_md: string;
    content_html: string;
    toc: unknown;
    access_level: AccessLevel;
    status: "draft" | "published";
    sort_order: number;
    published_at: Date | string | null;
    updated_at: Date | string;
  }>(
    `SELECT p.id, p.chapter_id, c.title AS chapter_title, c.slug::text AS chapter_slug,
            d.id AS documentation_id, d.title AS documentation_title, d.slug::text AS doc_slug,
            t.id AS technology_id, t.name::text AS technology_name, t.slug::text AS tech_slug,
            p.title, p.slug::text AS slug, p.content_md, p.content_html, p.toc, p.access_level,
            p.status, p.sort_order, p.published_at, p.updated_at
       FROM infoboule.pages p
       JOIN infoboule.chapters c ON c.id = p.chapter_id
       JOIN infoboule.documentations d ON d.id = c.documentation_id
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE p.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw notFound("Page introuvable.");
  const chapters = await db.query<{ id: string; title: string }>(
    `SELECT id, title FROM infoboule.chapters WHERE documentation_id = $1 ORDER BY sort_order, title`,
    [row.documentation_id],
  );
  return {
    id: row.id,
    chapterId: row.chapter_id,
    chapterTitle: row.chapter_title,
    chapterSlug: row.chapter_slug,
    documentationId: row.documentation_id,
    documentationTitle: row.documentation_title,
    docSlug: row.doc_slug,
    technologyId: row.technology_id,
    technologyName: row.technology_name,
    techSlug: row.tech_slug,
    title: row.title,
    slug: row.slug,
    contentMd: row.content_md,
    contentHtml: row.content_html,
    toc: asToc(row.toc),
    accessLevel: row.access_level,
    status: row.status,
    sortOrder: row.sort_order,
    publishedAt: iso(row.published_at),
    updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
    chapters: chapters.rows,
  };
}

adminContentRoutes.post("/chapters/:id/pages", async (c) => {
  const db = c.get("db");
  const chapterId = assertUuid(c.req.param("id"));
  const body = await parseBody(c, pageCreateSchema);
  const chapter = await db.query<{ access_level: AccessLevel }>(
    `SELECT d.access_level FROM infoboule.chapters c JOIN infoboule.documentations d ON d.id = c.documentation_id WHERE c.id = $1`,
    [chapterId],
  );
  const chapterRow = chapter.rows[0];
  if (!chapterRow) throw notFound("Chapitre introuvable.");
  const contentMd = body.contentMd ?? "";
  const rendered = renderMarkdown(contentMd);
  const status = body.status ?? "draft";
  let sortOrder = body.sortOrder;
  if (sortOrder === undefined) {
    const next = await db.query<{ next: number }>(
      `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM infoboule.pages WHERE chapter_id = $1`,
      [chapterId],
    );
    sortOrder = next.rows[0]?.next ?? 1;
  }
  let pageId = "";
  await withTransaction(db, async () => {
    try {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO infoboule.pages
           (chapter_id, title, slug, content_md, content_html, toc, access_level, status, published_at, sort_order, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, CASE WHEN $8 = 'published' THEN now() ELSE NULL END, $9, $10)
         RETURNING id`,
        [
          chapterId,
          body.title,
          body.slug ?? slugify(body.title),
          contentMd,
          rendered.html,
          JSON.stringify(rendered.toc),
          body.accessLevel ?? chapterRow.access_level,
          status,
          sortOrder,
          c.get("user")?.id ?? null,
        ],
      );
      pageId = rows[0]!.id;
    } catch (error) {
      handleUnique(error, {
        pages_chapter_slug_key: ["slug_taken", "Ce slug est déjà utilisé dans ce chapitre."],
      });
    }
    await syncMediaLinks(db, { pageId }, rendered.html);
    await logAudit(c, "content", "content.page_created", "page", pageId, { chapterId });
  });
  return c.json({ page: await loadAdminPage(db, pageId) }, 201);
});

adminContentRoutes.get("/pages/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  return c.json({ page: await loadAdminPage(db, id) });
});

adminContentRoutes.patch("/pages/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, pageUpdateSchema);
  const { rows } = await db.query<{
    chapter_id: string;
    title: string;
    slug: string;
    content_md: string;
    content_html: string;
    toc: unknown;
    access_level: AccessLevel;
    status: "draft" | "published";
    published_at: Date | null;
    sort_order: number;
  }>(
    `SELECT chapter_id, title, slug::text AS slug, content_md, content_html, toc, access_level, status, published_at, sort_order
       FROM infoboule.pages WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Page introuvable.");
  const chapterId = body.chapterId ? assertUuid(body.chapterId) : existing.chapter_id;
  if (chapterId !== existing.chapter_id) {
    const chapter = await db.query(`SELECT 1 FROM infoboule.chapters WHERE id = $1`, [chapterId]);
    if ((chapter.rowCount ?? 0) === 0) throw new ApiError(400, "unknown_chapter", "Chapitre inconnu.");
  }
  const contentMd = body.contentMd ?? existing.content_md;
  const rendered = body.contentMd !== undefined ? renderMarkdown(contentMd) : null;
  const status = body.status ?? existing.status;
  const publishedAt = status === "published" ? existing.published_at ?? new Date() : null;
  const contentHtml = rendered?.html ?? existing.content_html;
  const toc = rendered ? rendered.toc : existing.toc;
  await withTransaction(db, async () => {
    try {
      await db.query(
        `UPDATE infoboule.pages
            SET chapter_id = $2, title = $3, slug = $4, content_md = $5, content_html = $6,
                toc = $7::jsonb, access_level = $8, status = $9, published_at = $10,
                sort_order = $11, updated_by = $12
          WHERE id = $1`,
        [
          id,
          chapterId,
          body.title ?? existing.title,
          body.slug ?? existing.slug,
          contentMd,
          contentHtml,
          JSON.stringify(asToc(toc)),
          body.accessLevel ?? existing.access_level,
          status,
          publishedAt,
          body.sortOrder ?? existing.sort_order,
          c.get("user")?.id ?? null,
        ],
      );
    } catch (error) {
      handleUnique(error, {
        pages_chapter_slug_key: ["slug_taken", "Ce slug est déjà utilisé dans ce chapitre."],
      });
    }
    await syncMediaLinks(db, { pageId: id }, contentHtml);
    await logAudit(c, "content", "content.page_updated", "page", id, { status });
  });
  return c.json({ page: await loadAdminPage(db, id) });
});

adminContentRoutes.delete("/pages/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  await withTransaction(db, async () => {
    await db.query(
      `DELETE FROM infoboule.reading_progress WHERE resource_type = 'page' AND resource_id = $1`,
      [id],
    );
    const result = await db.query(`DELETE FROM infoboule.pages WHERE id = $1`, [id]);
    if ((result.rowCount ?? 0) === 0) throw notFound("Page introuvable.");
    await logAudit(c, "content", "content.page_deleted", "page", id);
  });
  return c.json({ ok: true });
});

// --- Articles -------------------------------------------------------------
interface AdminArticleRow {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  content_md: string;
  content_html: string;
  toc: unknown;
  access_level: AccessLevel;
  status: "draft" | "published";
  published_at: Date | string | null;
  updated_at: Date | string;
  category_ids: string[] | null;
  tag_ids: string[] | null;
}

const ARTICLE_ADMIN_COLUMNS = `
  a.id, a.title, a.slug::text AS slug, a.excerpt, a.content_md, a.content_html, a.toc,
  a.access_level, a.status, a.published_at, a.updated_at,
  (SELECT COALESCE(array_agg(ac.category_id), '{}') FROM infoboule.article_categories ac WHERE ac.article_id = a.id) AS category_ids,
  (SELECT COALESCE(array_agg(at.tag_id), '{}') FROM infoboule.article_tags at WHERE at.article_id = a.id) AS tag_ids
`;

function mapAdminArticle(row: AdminArticleRow) {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    excerpt: row.excerpt,
    contentMd: row.content_md,
    contentHtml: row.content_html,
    toc: asToc(row.toc),
    accessLevel: row.access_level,
    status: row.status,
    publishedAt: iso(row.published_at),
    updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
    categoryIds: row.category_ids ?? [],
    tagIds: row.tag_ids ?? [],
  };
}

async function loadAdminArticle(db: Client, id: string) {
  const { rows } = await db.query<AdminArticleRow>(
    `SELECT ${ARTICLE_ADMIN_COLUMNS} FROM infoboule.articles a WHERE a.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw notFound("Article introuvable.");
  return mapAdminArticle(row);
}

const articleCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  slug: slugField.optional(),
  excerpt: nullableText(500),
  contentMd: z.string().max(300000).optional(),
  accessLevel: accessLevelField.optional(),
  status: z.enum(["draft", "published"]).optional(),
  categoryIds: z.array(z.string()).max(50).optional(),
  tagIds: z.array(z.string()).max(50).optional(),
});

const articleUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  slug: slugField.optional(),
  excerpt: nullableText(500),
  contentMd: z.string().max(300000).optional(),
  accessLevel: accessLevelField.optional(),
  status: z.enum(["draft", "published"]).optional(),
  categoryIds: z.array(z.string()).max(50).optional(),
  tagIds: z.array(z.string()).max(50).optional(),
});

async function replaceArticleTerms(
  db: Client,
  table: "article_categories" | "article_tags",
  column: "category_id" | "tag_id",
  targetTable: "categories" | "tags",
  articleId: string,
  ids: string[],
): Promise<void> {
  await db.query(`DELETE FROM infoboule.${table} WHERE article_id = $1`, [articleId]);
  const validIds = ids.filter((value) => /^[0-9a-f-]{36}$/i.test(value));
  for (const termId of validIds) {
    await db.query(
      `INSERT INTO infoboule.${table} (article_id, ${column})
       SELECT $1::uuid, id FROM infoboule.${targetTable} WHERE id = $2::uuid
       ON CONFLICT DO NOTHING`,
      [articleId, termId],
    );
  }
}

adminContentRoutes.get("/articles", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    title: string;
    slug: string;
    excerpt: string | null;
    access_level: AccessLevel;
    status: "draft" | "published";
    published_at: Date | string | null;
    updated_at: Date | string;
    categories: Array<{ id: string; name: string; slug: string }>;
    tags: Array<{ id: string; name: string; slug: string }>;
  }>(
    `SELECT a.id, a.title, a.slug::text AS slug, a.excerpt, a.access_level, a.status,
            a.published_at, a.updated_at,
            COALESCE((SELECT json_agg(json_build_object('id', cat.id, 'name', cat.name::text, 'slug', cat.slug::text) ORDER BY cat.name)
              FROM infoboule.article_categories ac JOIN infoboule.categories cat ON cat.id = ac.category_id
              WHERE ac.article_id = a.id), '[]'::json) AS categories,
            COALESCE((SELECT json_agg(json_build_object('id', tg.id, 'name', tg.name::text, 'slug', tg.slug::text) ORDER BY tg.name)
              FROM infoboule.article_tags at JOIN infoboule.tags tg ON tg.id = at.tag_id
              WHERE at.article_id = a.id), '[]'::json) AS tags
       FROM infoboule.articles a
      ORDER BY a.updated_at DESC
      LIMIT 300`,
  );
  return c.json({
    articles: rows.map((row) => ({
      id: row.id,
      title: row.title,
      slug: row.slug,
      excerpt: row.excerpt,
      accessLevel: row.access_level,
      status: row.status,
      publishedAt: iso(row.published_at),
      updatedAt: iso(row.updated_at),
      categories: row.categories ?? [],
      tags: row.tags ?? [],
    })),
  });
});

adminContentRoutes.get("/articles/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  return c.json({ article: await loadAdminArticle(db, id) });
});

adminContentRoutes.post("/articles", async (c) => {
  const db = c.get("db");
  const body = await parseBody(c, articleCreateSchema);
  const contentMd = body.contentMd ?? "";
  const rendered = renderMarkdown(contentMd);
  const status = body.status ?? "draft";
  let articleId = "";
  await withTransaction(db, async () => {
    try {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO infoboule.articles
           (title, slug, excerpt, content_md, content_html, toc, access_level, status, published_at, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, CASE WHEN $8 = 'published' THEN now() ELSE NULL END, $9)
         RETURNING id`,
        [
          body.title,
          body.slug ?? slugify(body.title),
          body.excerpt ?? null,
          contentMd,
          rendered.html,
          JSON.stringify(rendered.toc),
          body.accessLevel ?? "public",
          status,
          c.get("user")?.id ?? null,
        ],
      );
      articleId = rows[0]!.id;
    } catch (error) {
      handleUnique(error, {
        articles_slug_key: ["slug_taken", "Ce slug est déjà utilisé pour un article."],
      });
    }
    await replaceArticleTerms(db, "article_categories", "category_id", "categories", articleId, body.categoryIds ?? []);
    await replaceArticleTerms(db, "article_tags", "tag_id", "tags", articleId, body.tagIds ?? []);
    await syncMediaLinks(db, { articleId }, rendered.html);
    await logAudit(c, "content", "content.article_created", "article", articleId, { title: body.title });
  });
  return c.json({ article: await loadAdminArticle(db, articleId) }, 201);
});

adminContentRoutes.patch("/articles/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, articleUpdateSchema);
  const { rows } = await db.query<{
    title: string;
    slug: string;
    excerpt: string | null;
    content_md: string;
    content_html: string;
    toc: unknown;
    access_level: AccessLevel;
    status: "draft" | "published";
    published_at: Date | null;
  }>(
    `SELECT title, slug::text AS slug, excerpt, content_md, content_html, toc, access_level, status, published_at
       FROM infoboule.articles WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Article introuvable.");
  const contentMd = body.contentMd ?? existing.content_md;
  const rendered = body.contentMd !== undefined ? renderMarkdown(contentMd) : null;
  const contentHtml = rendered?.html ?? existing.content_html;
  const toc = rendered ? rendered.toc : existing.toc;
  const status = body.status ?? existing.status;
  const publishedAt = status === "published" ? existing.published_at ?? new Date() : null;
  await withTransaction(db, async () => {
    try {
      await db.query(
        `UPDATE infoboule.articles
            SET title = $2, slug = $3, excerpt = $4, content_md = $5, content_html = $6,
                toc = $7::jsonb, access_level = $8, status = $9, published_at = $10, updated_by = $11
          WHERE id = $1`,
        [
          id,
          body.title ?? existing.title,
          body.slug ?? existing.slug,
          body.excerpt === undefined ? existing.excerpt : body.excerpt,
          contentMd,
          contentHtml,
          JSON.stringify(asToc(toc)),
          body.accessLevel ?? existing.access_level,
          status,
          publishedAt,
          c.get("user")?.id ?? null,
        ],
      );
    } catch (error) {
      handleUnique(error, {
        articles_slug_key: ["slug_taken", "Ce slug est déjà utilisé pour un article."],
      });
    }
    if (body.categoryIds !== undefined) {
      await replaceArticleTerms(db, "article_categories", "category_id", "categories", id, body.categoryIds);
    }
    if (body.tagIds !== undefined) {
      await replaceArticleTerms(db, "article_tags", "tag_id", "tags", id, body.tagIds);
    }
    await syncMediaLinks(db, { articleId: id }, contentHtml);
    await logAudit(c, "content", "content.article_updated", "article", id, { status });
  });
  return c.json({ article: await loadAdminArticle(db, id) });
});

adminContentRoutes.delete("/articles/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  await withTransaction(db, async () => {
    await db.query(
      `DELETE FROM infoboule.reading_progress WHERE resource_type = 'article' AND resource_id = $1`,
      [id],
    );
    const result = await db.query(`DELETE FROM infoboule.articles WHERE id = $1`, [id]);
    if ((result.rowCount ?? 0) === 0) throw notFound("Article introuvable.");
    await logAudit(c, "content", "content.article_deleted", "article", id);
  });
  return c.json({ ok: true });
});

// --- Aperçu Markdown ------------------------------------------------------
adminContentRoutes.post("/markdown/preview", async (c) => {
  const body = await parseBody(c, z.object({ markdown: z.string().max(300000) }));
  const rendered = renderMarkdown(body.markdown);
  return c.json({ html: rendered.html, toc: rendered.toc });
});

// --- Catégories et tags ---------------------------------------------------
const categoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  slug: slugField.optional(),
  description: nullableText(500),
});
const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  slug: slugField.optional(),
  description: nullableText(500),
});
const tagCreateSchema = z.object({
  name: z.string().trim().min(1).max(40),
  slug: slugField.optional(),
});
const tagUpdateSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  slug: slugField.optional(),
});

adminContentRoutes.get("/categories", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    article_count: number;
  }>(
    `SELECT cat.id, cat.name::text AS name, cat.slug::text AS slug, cat.description,
            (SELECT count(*)::int FROM infoboule.article_categories ac WHERE ac.category_id = cat.id) AS article_count
       FROM infoboule.categories cat ORDER BY cat.name`,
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

adminContentRoutes.post("/categories", async (c) => {
  const db = c.get("db");
  const body = await parseBody(c, categoryCreateSchema);
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.categories (name, slug, description) VALUES ($1, $2, $3) RETURNING id`,
      [body.name, body.slug ?? slugify(body.name), body.description ?? null],
    );
    await logAudit(c, "content", "content.category_created", "category", rows[0]!.id, { name: body.name });
    return c.json({ id: rows[0]!.id, ok: true }, 201);
  } catch (error) {
    handleUnique(error, {
      categories_name_key: ["name_taken", "Une catégorie porte déjà ce nom."],
      categories_slug_key: ["slug_taken", "Ce slug est déjà utilisé."],
    });
  }
});

adminContentRoutes.patch("/categories/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, categoryUpdateSchema);
  const { rows } = await db.query<{ name: string; slug: string; description: string | null }>(
    `SELECT name::text AS name, slug::text AS slug, description FROM infoboule.categories WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Catégorie introuvable.");
  try {
    await db.query(
      `UPDATE infoboule.categories SET name = $2, slug = $3, description = $4 WHERE id = $1`,
      [id, body.name ?? existing.name, body.slug ?? existing.slug, body.description === undefined ? existing.description : body.description],
    );
  } catch (error) {
    handleUnique(error, {
      categories_name_key: ["name_taken", "Une catégorie porte déjà ce nom."],
      categories_slug_key: ["slug_taken", "Ce slug est déjà utilisé."],
    });
  }
  await logAudit(c, "content", "content.category_updated", "category", id);
  return c.json({ ok: true });
});

adminContentRoutes.delete("/categories/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const result = await db.query(`DELETE FROM infoboule.categories WHERE id = $1`, [id]);
  if ((result.rowCount ?? 0) === 0) throw notFound("Catégorie introuvable.");
  await logAudit(c, "content", "content.category_deleted", "category", id);
  return c.json({ ok: true });
});

adminContentRoutes.get("/tags", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    name: string;
    slug: string;
    article_count: number;
  }>(
    `SELECT tg.id, tg.name::text AS name, tg.slug::text AS slug,
            (SELECT count(*)::int FROM infoboule.article_tags at WHERE at.tag_id = tg.id) AS article_count
       FROM infoboule.tags tg ORDER BY tg.name`,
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

adminContentRoutes.post("/tags", async (c) => {
  const db = c.get("db");
  const body = await parseBody(c, tagCreateSchema);
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.tags (name, slug) VALUES ($1, $2) RETURNING id`,
      [body.name, body.slug ?? slugify(body.name)],
    );
    await logAudit(c, "content", "content.tag_created", "tag", rows[0]!.id, { name: body.name });
    return c.json({ id: rows[0]!.id, ok: true }, 201);
  } catch (error) {
    handleUnique(error, {
      tags_name_key: ["name_taken", "Un tag porte déjà ce nom."],
      tags_slug_key: ["slug_taken", "Ce slug est déjà utilisé."],
    });
  }
});

adminContentRoutes.patch("/tags/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, tagUpdateSchema);
  const { rows } = await db.query<{ name: string; slug: string }>(
    `SELECT name::text AS name, slug::text AS slug FROM infoboule.tags WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Tag introuvable.");
  try {
    await db.query(`UPDATE infoboule.tags SET name = $2, slug = $3 WHERE id = $1`, [
      id,
      body.name ?? existing.name,
      body.slug ?? existing.slug,
    ]);
  } catch (error) {
    handleUnique(error, {
      tags_name_key: ["name_taken", "Un tag porte déjà ce nom."],
      tags_slug_key: ["slug_taken", "Ce slug est déjà utilisé."],
    });
  }
  await logAudit(c, "content", "content.tag_updated", "tag", id);
  return c.json({ ok: true });
});

adminContentRoutes.delete("/tags/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const result = await db.query(`DELETE FROM infoboule.tags WHERE id = $1`, [id]);
  if ((result.rowCount ?? 0) === 0) throw notFound("Tag introuvable.");
  await logAudit(c, "content", "content.tag_deleted", "tag", id);
  return c.json({ ok: true });
});

// --- Médias ---------------------------------------------------------------
interface MediaRow {
  id: string;
  storage_key: string;
  mime: string;
  width: number | null;
  height: number | null;
  size_bytes: number;
  alt_text: string | null;
  caption: string | null;
  created_at: Date | string;
  uploaded_by_username: string | null;
  usage_count: number;
}

function mapMedia(row: MediaRow) {
  return {
    id: row.id,
    storageKey: row.storage_key,
    mime: row.mime,
    width: row.width,
    height: row.height,
    sizeBytes: row.size_bytes,
    altText: row.alt_text,
    caption: row.caption,
    createdAt: iso(row.created_at),
    uploadedByUsername: row.uploaded_by_username,
    usageCount: Number(row.usage_count ?? 0),
    url: `/api/media/${row.id}`,
  };
}

const MEDIA_SELECT = `
  SELECT m.id, m.storage_key, m.mime, m.width, m.height, m.size_bytes, m.alt_text, m.caption,
         m.created_at, u.username::text AS uploaded_by_username,
         (SELECT count(*)::int FROM infoboule.media_links ml WHERE ml.media_id = m.id) AS usage_count
    FROM infoboule.media m
    LEFT JOIN infoboule.users u ON u.id = m.uploaded_by
`;

adminContentRoutes.get("/media", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<MediaRow>(`${MEDIA_SELECT} ORDER BY m.created_at DESC LIMIT 300`);
  return c.json({ media: rows.map(mapMedia) });
});

adminContentRoutes.post("/media", async (c) => {
  const db = c.get("db");
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new ApiError(400, "invalid_form", "Formulaire d'upload invalide.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new ApiError(400, "file_missing", "Aucun fichier fourni.");
  }
  if (file.size === 0) throw new ApiError(400, "file_empty", "Le fichier est vide.");
  if (file.size > MAX_MEDIA_BYTES) {
    throw new ApiError(413, "file_too_large", "Le fichier dépasse la taille maximale de 5 Mo.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectImage(bytes);
  if (!detected) {
    throw new ApiError(
      400,
      "invalid_image",
      "Format d'image non reconnu. Formats acceptés : JPEG, PNG, WebP (vérifiés à partir du contenu réel).",
    );
  }
  const altTextRaw = form.get("altText");
  const captionRaw = form.get("caption");
  const altText = typeof altTextRaw === "string" && altTextRaw.trim() ? altTextRaw.trim() : null;
  const caption = typeof captionRaw === "string" && captionRaw.trim() ? captionRaw.trim() : null;
  if (altText && altText.length > 300) throw new ApiError(400, "validation_error", "Texte alternatif trop long (300 caractères max).");
  if (caption && caption.length > 500) throw new ApiError(400, "validation_error", "Légende trop longue (500 caractères max).");

  const key = `${crypto.randomUUID()}.${detected.ext}`;
  await storagePut(c.env, "media", key, bytes, detected.mime);
  let mediaId: string;
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.media (storage_key, mime, width, height, size_bytes, alt_text, caption, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [key, detected.mime, detected.width, detected.height, bytes.length, altText, caption, c.get("user")?.id ?? null],
    );
    mediaId = rows[0]!.id;
  } catch (error) {
    await storageDelete(c.env, "media", key);
    throw error;
  }
  await logAudit(c, "content", "content.media_uploaded", "media", mediaId, { mime: detected.mime, size: bytes.length });
  const { rows } = await db.query<MediaRow>(`${MEDIA_SELECT} WHERE m.id = $1`, [mediaId]);
  return c.json({ media: mapMedia(rows[0]!) }, 201);
});

adminContentRoutes.patch("/media/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(
    c,
    z.object({ altText: nullableText(300), caption: nullableText(500) }),
  );
  const { rows } = await db.query<{ alt_text: string | null; caption: string | null }>(
    `SELECT alt_text, caption FROM infoboule.media WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Média introuvable.");
  await db.query(`UPDATE infoboule.media SET alt_text = $2, caption = $3 WHERE id = $1`, [
    id,
    body.altText === undefined ? existing.alt_text : body.altText,
    body.caption === undefined ? existing.caption : body.caption,
  ]);
  await logAudit(c, "content", "content.media_updated", "media", id);
  const { rows: updated } = await db.query<MediaRow>(`${MEDIA_SELECT} WHERE m.id = $1`, [id]);
  return c.json({ media: mapMedia(updated[0]!) });
});

adminContentRoutes.delete("/media/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const { rows } = await db.query<{ storage_key: string; usage_count: number }>(
    `SELECT m.storage_key,
            (SELECT count(*)::int FROM infoboule.media_links ml WHERE ml.media_id = m.id) AS usage_count
       FROM infoboule.media m WHERE m.id = $1`,
    [id],
  );
  const media = rows[0];
  if (!media) throw notFound("Média introuvable.");
  if (Number(media.usage_count) > 0) {
    throw new ApiError(
      409,
      "media_in_use",
      "Ce média est encore référencé dans un contenu. Retirez-le du contenu avant de le supprimer.",
    );
  }
  await db.query(`DELETE FROM infoboule.media WHERE id = $1`, [id]);
  await storageDelete(c.env, "media", media.storage_key);
  await logAudit(c, "content", "content.media_deleted", "media", id);
  return c.json({ ok: true });
});

// --- Réglages du site -----------------------------------------------------
async function loadSettings(db: Client) {
  const { rows } = await db.query<{ key: string; value: unknown }>(
    `SELECT key, value FROM infoboule.settings`,
  );
  const map = new Map(rows.map((row) => [row.key, row.value]));
  return {
    siteTitle: typeof map.get("site.title") === "string" ? (map.get("site.title") as string) : "Infoboule",
    siteDescription:
      typeof map.get("site.description") === "string"
        ? (map.get("site.description") as string)
        : "Documentation technique et articles pratiques pour développeurs.",
    registrationEnabled: map.get("registration.enabled") !== false,
    commentsEnabled: map.get("comments.enabled") !== false,
  };
}

adminContentRoutes.get("/settings", async (c) => {
  return c.json({ settings: await loadSettings(c.get("db")) });
});

adminContentRoutes.patch("/settings", async (c) => {
  const db = c.get("db");
  const body = await parseBody(
    c,
    z.object({
      siteTitle: z.string().trim().min(1).max(100).optional(),
      siteDescription: z.string().trim().min(1).max(300).optional(),
      registrationEnabled: z.boolean().optional(),
      commentsEnabled: z.boolean().optional(),
    }),
  );
  const entries: Array<[string, unknown]> = [];
  if (body.siteTitle !== undefined) entries.push(["site.title", body.siteTitle]);
  if (body.siteDescription !== undefined) entries.push(["site.description", body.siteDescription]);
  if (body.registrationEnabled !== undefined) entries.push(["registration.enabled", body.registrationEnabled]);
  if (body.commentsEnabled !== undefined) entries.push(["comments.enabled", body.commentsEnabled]);
  for (const [key, value] of entries) {
    await db.query(
      `INSERT INTO infoboule.settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), c.get("user")?.id ?? null],
    );
  }
  await logAudit(c, "admin", "admin.settings_updated", "settings", null, { keys: entries.map(([key]) => key) });
  return c.json({ settings: await loadSettings(db) });
});
