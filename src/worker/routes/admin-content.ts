import { Hono, type Context } from "hono";
import type { Client } from "pg";
import { z } from "zod";
import { ACCESS_LEVELS, type AccessLevel } from "../../shared/constants";
import { MEDIA_MAX_BYTES } from "../../shared/media";
import type { AppEnv } from "../types";
import { withTransaction } from "../db/client";
import { requireAdmin } from "../middleware";
import { audit, type AuditCategory } from "../lib/audit";
import { toBytea } from "../lib/bytea";
import { bytesToHex, sha256 } from "../lib/crypto";
import { ApiError, notFound } from "../lib/errors";
import { detectImage } from "../lib/image";
import { prepareMedia } from "../lib/media";
import { extractMediaIds, renderMarkdown } from "../lib/markdown";
import {
  notifyAllActiveMembers,
  notifyFavoriters,
  notifyFavoritersOfMany,
} from "../lib/notifications";
import { deleteContentReferences } from "../lib/personal";
import {
  deleteRevisions,
  getRevision,
  listRevisions,
  snapshotArticleRevision,
  snapshotPageRevision,
} from "../lib/revisions";
import { SLUG_PATTERN, slugify } from "../lib/slug";
import { storageDelete, storagePut } from "../lib/storage";
import { assertUuid, parseBody, pgError } from "../lib/validation";

export const adminContentRoutes = new Hono<AppEnv>();
adminContentRoutes.use("*", requireAdmin);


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

function excerptText(text: string, max = 180): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}

function handleUnique(error: unknown, mapping: Record<string, [string, string]>): never {
  const { code, constraint } = pgError(error);
  if (code === "23505" && constraint && mapping[constraint]) {
    const entry = mapping[constraint]!;
    throw new ApiError(409, entry[0], entry[1]);
  }
  throw error;
}

function timestampMs(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

function editConflictError(currentUpdatedAt: Date | string | null | undefined): ApiError {
  return new ApiError(
    409,
    "edit_conflict",
    "Ce contenu a été modifié ailleurs depuis son ouverture. Rechargez la version serveur ou forcez l'enregistrement de vos modifications.",
    { currentUpdatedAt: iso(currentUpdatedAt) },
  );
}

/** Rejette une écriture fondée sur une version serveur dépassée (conflit d'édition). */
function assertNoEditConflict(
  existingUpdatedAt: Date | string | null | undefined,
  expectedUpdatedAt: string | undefined,
): void {
  if (!expectedUpdatedAt) return;
  const expected = timestampMs(expectedUpdatedAt);
  const current = timestampMs(existingUpdatedAt);
  if (expected === null) {
    throw new ApiError(400, "validation_error", "Date de dernière modification attendue invalide.");
  }
  if (current !== null && expected !== current) {
    throw editConflictError(existingUpdatedAt);
  }
}

function expectedAsDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const expectedUpdatedAtField = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(new Date(value).getTime()), "Date de dernière modification attendue invalide.")
  .optional();

const slugField = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(SLUG_PATTERN, "Slug invalide (minuscules, chiffres et tirets).");

const accessLevelField = z.enum(ACCESS_LEVELS);
const scheduledAtField = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(new Date(value).getTime()), "Date de programmation invalide.")
  .nullable()
  .optional();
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
  await withTransaction(db, async () => {
    const pages = await db.query<{ id: string }>(
      `SELECT p.id FROM infoboule.pages p
         JOIN infoboule.chapters c ON c.id = p.chapter_id
         JOIN infoboule.documentations d ON d.id = c.documentation_id
        WHERE d.technology_id = $1`,
      [id],
    );
    const docs = await db.query<{ id: string }>(
      `SELECT id FROM infoboule.documentations WHERE technology_id = $1`,
      [id],
    );
    await deleteRevisions(
      db,
      "page",
      pages.rows.map((row) => row.id),
    );
    await deleteContentReferences(db, [
      ...docs.rows.map((row) => ({ type: "documentation" as const, id: row.id })),
      ...pages.rows.map((row) => ({ type: "page" as const, id: row.id })),
    ]);
    await db.query(
      `DELETE FROM infoboule.reading_progress rp
        USING infoboule.pages p, infoboule.chapters c, infoboule.documentations d
        WHERE rp.resource_type = 'page' AND rp.resource_id = p.id
          AND p.chapter_id = c.id AND c.documentation_id = d.id AND d.technology_id = $1`,
      [id],
    );
    const result = await db.query(`DELETE FROM infoboule.technologies WHERE id = $1`, [id]);
    if ((result.rowCount ?? 0) === 0) throw notFound("Technologie introuvable.");
    await logAudit(c, "content", "content.technology_deleted", "technology", id);
  });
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
  const newTitle = body.title ?? existing.title;
  const newSlug = body.slug ?? existing.slug;
  const newDescription = body.description === undefined ? existing.description : body.description;
  const newAccessLevel = body.accessLevel ?? existing.access_level;
  try {
    await db.query(
      `UPDATE infoboule.documentations
          SET technology_id = $2, title = $3, slug = $4, description = $5,
              access_level = $6, status = $7, published_at = $8, sort_order = $9
        WHERE id = $1`,
      [
        id,
        technologyId,
        newTitle,
        newSlug,
        newDescription,
        newAccessLevel,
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
  try {
    const actorId = c.get("user")?.id ?? null;
    const techSlugResult = await db.query<{ slug: string }>(
      `SELECT slug::text AS slug FROM infoboule.technologies WHERE id = $1`,
      [technologyId],
    );
    const docUrl = `/docs/${techSlugResult.rows[0]?.slug ?? ""}/${newSlug}`;
    const becamePublished = existing.status !== "published" && status === "published";
    const wasPublished = existing.status === "published" && status === "published";
    const changed =
      existing.title !== newTitle ||
      existing.slug !== newSlug ||
      existing.description !== newDescription ||
      existing.access_level !== newAccessLevel;
    if (becamePublished) {
      await notifyAllActiveMembers(db, {
        type: "content_published",
        actorUserId: actorId,
        resourceType: "documentation",
        resourceId: id,
        url: docUrl,
        title: `Nouvelle documentation : ${newTitle}`,
        body: newDescription ? excerptText(newDescription) : null,
      });
    } else if (wasPublished && changed) {
      await notifyFavoritersOfMany(
        db,
        [{ type: "documentation", id }],
        {
          type: "content_updated",
          actorUserId: actorId,
          resourceType: "documentation",
          resourceId: id,
          url: docUrl,
          title: `Documentation mise à jour : ${newTitle}`,
          body: "Une documentation que vous suivez a été mise à jour.",
          dedupeHours: 24,
        },
      );
    }
  } catch (error) {
    console.error("documentation_notification_failed", error);
  }
  return c.json({ ok: true });
});

adminContentRoutes.delete("/documentations/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  await withTransaction(db, async () => {
    const pages = await db.query<{ id: string }>(
      `SELECT p.id FROM infoboule.pages p JOIN infoboule.chapters c ON c.id = p.chapter_id
        WHERE c.documentation_id = $1`,
      [id],
    );
    await deleteRevisions(
      db,
      "page",
      pages.rows.map((row) => row.id),
    );
    await deleteContentReferences(db, [
      { type: "documentation", id },
      ...pages.rows.map((row) => ({ type: "page" as const, id: row.id })),
    ]);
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
  documentationId: z.string().optional(),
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
  const { rows } = await db.query<{
    title: string;
    slug: string;
    sort_order: number;
    documentation_id: string;
  }>(
    `SELECT title, slug::text AS slug, sort_order, documentation_id FROM infoboule.chapters WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Chapitre introuvable.");
  const documentationId = body.documentationId ? assertUuid(body.documentationId) : existing.documentation_id;
  if (documentationId !== existing.documentation_id) {
    const doc = await db.query(`SELECT 1 FROM infoboule.documentations WHERE id = $1`, [documentationId]);
    if ((doc.rowCount ?? 0) === 0) throw new ApiError(400, "unknown_documentation", "Documentation inconnue.");
  }
  try {
    await db.query(
      `UPDATE infoboule.chapters SET title = $2, slug = $3, sort_order = $4, documentation_id = $5 WHERE id = $1`,
      [
        id,
        body.title ?? existing.title,
        body.slug ?? existing.slug,
        body.sortOrder ?? existing.sort_order,
        documentationId,
      ],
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
    const pages = await db.query<{ id: string }>(
      `SELECT p.id FROM infoboule.pages p WHERE p.chapter_id = $1`,
      [id],
    );
    const result = await db.query(`DELETE FROM infoboule.chapters WHERE id = $1`, [id]);
    if ((result.rowCount ?? 0) === 0) throw notFound("Chapitre introuvable.");
    await deleteRevisions(
      db,
      "page",
      pages.rows.map((row) => row.id),
    );
    await deleteContentReferences(
      db,
      pages.rows.map((row) => ({ type: "page" as const, id: row.id })),
    );
    await db.query(
      `DELETE FROM infoboule.reading_progress rp
        USING infoboule.pages p
        WHERE rp.resource_type = 'page' AND rp.resource_id = p.id AND p.chapter_id = $1`,
      [id],
    );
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
  scheduledAt: scheduledAtField,
});

const pageUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  slug: slugField.optional(),
  contentMd: z.string().max(300000).optional(),
  accessLevel: accessLevelField.optional(),
  status: z.enum(["draft", "published"]).optional(),
  sortOrder: z.number().int().min(-10000).max(10000).optional(),
  chapterId: z.string().optional(),
  scheduledAt: scheduledAtField,
  autosave: z.boolean().optional(),
  expectedUpdatedAt: expectedUpdatedAtField,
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
  const mediaIds = extractMediaIds(html);
  if (mediaIds.length === 0) return;
  await db.query(
    `INSERT INTO infoboule.media_links (media_id, page_id, article_id)
     SELECT m.id, $2::uuid, $3::uuid FROM infoboule.media m WHERE m.id = ANY($1::uuid[])
     ON CONFLICT DO NOTHING`,
    [mediaIds, target.pageId ?? null, target.articleId ?? null],
  );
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
    scheduled_at: Date | string | null;
    updated_at: Date | string;
  }>(
    `SELECT p.id, p.chapter_id, c.title AS chapter_title, c.slug::text AS chapter_slug,
            d.id AS documentation_id, d.title AS documentation_title, d.slug::text AS doc_slug,
            t.id AS technology_id, t.name::text AS technology_name, t.slug::text AS tech_slug,
            p.title, p.slug::text AS slug, p.content_md, p.content_html, p.toc, p.access_level,
            p.status, p.sort_order, p.published_at, p.scheduled_at, p.updated_at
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
    scheduledAt: iso(row.scheduled_at),
    updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
    chapters: chapters.rows,
  };
}

adminContentRoutes.post("/chapters/:id/pages", async (c) => {
  const db = c.get("db");
  const chapterId = assertUuid(c.req.param("id"));
  const body = await parseBody(c, pageCreateSchema);
  const chapter = await db.query<{
    access_level: AccessLevel;
    chapter_slug: string;
    doc_id: string;
    doc_status: string;
    doc_title: string;
    doc_slug: string;
    tech_slug: string;
  }>(
    `SELECT d.access_level, c.slug::text AS chapter_slug, d.id AS doc_id, d.status AS doc_status,
            d.title AS doc_title, d.slug::text AS doc_slug, t.slug::text AS tech_slug
       FROM infoboule.chapters c
       JOIN infoboule.documentations d ON d.id = c.documentation_id
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE c.id = $1`,
    [chapterId],
  );
  const chapterRow = chapter.rows[0];
  if (!chapterRow) throw notFound("Chapitre introuvable.");
  const contentMd = body.contentMd ?? "";
  const rendered = renderMarkdown(contentMd);
  const status = body.status ?? "draft";
  const pageSlug = body.slug ?? slugify(body.title);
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
           (chapter_id, title, slug, content_md, content_html, toc, access_level, status, published_at,
            scheduled_at, sort_order, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, CASE WHEN $8 = 'published' THEN now() ELSE NULL END,
                 $9, $10, $11)
         RETURNING id`,
        [
          chapterId,
          body.title,
          pageSlug,
          contentMd,
          rendered.html,
          JSON.stringify(rendered.toc),
          body.accessLevel ?? chapterRow.access_level,
          status,
          status === "published" ? null : body.scheduledAt ? new Date(body.scheduledAt) : null,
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
    await snapshotPageRevision(db, pageId, c.get("user")?.id ?? null, "new");
    await logAudit(c, "content", "content.page_created", "page", pageId, { chapterId });
    if (status === "published" && chapterRow.doc_status === "published") {
      try {
        await notifyAllActiveMembers(db, {
          type: "content_published",
          actorUserId: c.get("user")?.id ?? null,
          resourceType: "page",
          resourceId: pageId,
          url: `/docs/${chapterRow.tech_slug}/${chapterRow.doc_slug}/${chapterRow.chapter_slug}/${pageSlug}`,
          title: `Nouvelle page : ${body.title}`,
          body: `Dans ${chapterRow.doc_title}`,
        });
      } catch (error) {
        console.error("page_notification_failed", error);
      }
    }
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
    scheduled_at: Date | null;
    sort_order: number;
    updated_at: Date;
  }>(
    `SELECT chapter_id, title, slug::text AS slug, content_md, content_html, toc, access_level, status,
            published_at, scheduled_at, sort_order, updated_at
       FROM infoboule.pages WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Page introuvable.");
  assertNoEditConflict(existing.updated_at, body.expectedUpdatedAt);
  const chapterId = body.chapterId ? assertUuid(body.chapterId) : existing.chapter_id;
  if (chapterId !== existing.chapter_id) {
    const chapter = await db.query(`SELECT 1 FROM infoboule.chapters WHERE id = $1`, [chapterId]);
    if ((chapter.rowCount ?? 0) === 0) throw new ApiError(400, "unknown_chapter", "Chapitre inconnu.");
  }
  const contentMd = body.contentMd ?? existing.content_md;
  const rendered = body.contentMd !== undefined ? renderMarkdown(contentMd) : null;
  const status = body.status ?? existing.status;
  const publishedAt = status === "published" ? existing.published_at ?? new Date() : null;
  const scheduledAt =
    status === "published"
      ? null
      : body.scheduledAt !== undefined
        ? body.scheduledAt
          ? new Date(body.scheduledAt)
          : null
        : existing.scheduled_at;
  const contentHtml = rendered?.html ?? existing.content_html;
  const toc = rendered ? rendered.toc : existing.toc;
  const expectedDate = expectedAsDate(body.expectedUpdatedAt);
  await withTransaction(db, async () => {
    try {
      const result = await db.query(
        `UPDATE infoboule.pages
            SET chapter_id = $2, title = $3, slug = $4, content_md = $5, content_html = $6,
                toc = $7::jsonb, access_level = $8, status = $9, published_at = $10,
                sort_order = $11, updated_by = $12, scheduled_at = $13
          WHERE id = $1 AND ($14::timestamptz IS NULL OR date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $14::timestamptz))`,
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
          scheduledAt,
          expectedDate,
        ],
      );
      if ((result.rowCount ?? 0) === 0) {
        const current = await db.query<{ updated_at: Date }>(
          `SELECT updated_at FROM infoboule.pages WHERE id = $1`,
          [id],
        );
        if (!current.rows[0]) throw notFound("Page introuvable.");
        throw editConflictError(current.rows[0].updated_at);
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      handleUnique(error, {
        pages_chapter_slug_key: ["slug_taken", "Ce slug est déjà utilisé dans ce chapitre."],
      });
    }
    await syncMediaLinks(db, { pageId: id }, contentHtml);
    await snapshotPageRevision(db, id, c.get("user")?.id ?? null, body.autosave ? "coalesce" : "new");
    if (!body.autosave) {
      await logAudit(c, "content", "content.page_updated", "page", id, { status });
    }
    if (body.autosave) return;
    try {
      const actorId = c.get("user")?.id ?? null;
      const ctxResult = await db.query<{
        title: string;
        page_slug: string;
        chapter_slug: string;
        doc_id: string;
        doc_status: string;
        doc_title: string;
        doc_slug: string;
        tech_slug: string;
      }>(
        `SELECT p.title, p.slug::text AS page_slug, c.slug::text AS chapter_slug,
                d.id AS doc_id, d.status AS doc_status, d.title AS doc_title,
                d.slug::text AS doc_slug, t.slug::text AS tech_slug
           FROM infoboule.pages p
           JOIN infoboule.chapters c ON c.id = p.chapter_id
           JOIN infoboule.documentations d ON d.id = c.documentation_id
           JOIN infoboule.technologies t ON t.id = d.technology_id
          WHERE p.id = $1`,
        [id],
      );
      const ctx = ctxResult.rows[0];
      if (ctx && ctx.doc_status === "published") {
        const pageUrl = `/docs/${ctx.tech_slug}/${ctx.doc_slug}/${ctx.chapter_slug}/${ctx.page_slug}`;
        const becamePublished = existing.status !== "published" && status === "published";
        const wasPublished = existing.status === "published" && status === "published";
        const changed =
          body.title !== undefined ||
          body.slug !== undefined ||
          body.contentMd !== undefined ||
          body.accessLevel !== undefined ||
          body.chapterId !== undefined;
        if (becamePublished) {
          await notifyAllActiveMembers(db, {
            type: "content_published",
            actorUserId: actorId,
            resourceType: "page",
            resourceId: id,
            url: pageUrl,
            title: `Nouvelle page : ${ctx.title}`,
            body: `Dans ${ctx.doc_title}`,
          });
        } else if (wasPublished && changed) {
          await notifyFavoritersOfMany(
            db,
            [
              { type: "page", id },
              { type: "documentation", id: ctx.doc_id },
            ],
            {
              type: "content_updated",
              actorUserId: actorId,
              resourceType: "page",
              resourceId: id,
              url: pageUrl,
              title: `Page mise à jour : ${ctx.title}`,
              body: `Dans ${ctx.doc_title}`,
              dedupeHours: 24,
              metadata: { documentationId: ctx.doc_id },
            },
          );
        }
      }
    } catch (error) {
      console.error("page_notification_failed", error);
    }
  });
  return c.json({ page: await loadAdminPage(db, id) });
});

adminContentRoutes.delete("/pages/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  await withTransaction(db, async () => {
    await deleteContentReferences(db, [{ type: "page", id }]);
    await db.query(
      `DELETE FROM infoboule.reading_progress WHERE resource_type = 'page' AND resource_id = $1`,
      [id],
    );
    const result = await db.query(`DELETE FROM infoboule.pages WHERE id = $1`, [id]);
    if ((result.rowCount ?? 0) === 0) throw notFound("Page introuvable.");
    await deleteRevisions(db, "page", [id]);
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
  scheduled_at: Date | string | null;
  updated_at: Date | string;
  category_ids: string[] | null;
  tag_ids: string[] | null;
}

const ARTICLE_ADMIN_COLUMNS = `
  a.id, a.title, a.slug::text AS slug, a.excerpt, a.content_md, a.content_html, a.toc,
  a.access_level, a.status, a.published_at, a.scheduled_at, a.updated_at,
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
    scheduledAt: iso(row.scheduled_at),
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
  scheduledAt: scheduledAtField,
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
  scheduledAt: scheduledAtField,
  autosave: z.boolean().optional(),
  expectedUpdatedAt: expectedUpdatedAtField,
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
  const articleSlug = body.slug ?? slugify(body.title);
  let articleId = "";
  await withTransaction(db, async () => {
    try {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO infoboule.articles
           (title, slug, excerpt, content_md, content_html, toc, access_level, status, published_at,
            scheduled_at, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, CASE WHEN $8 = 'published' THEN now() ELSE NULL END,
                 $9, $10)
         RETURNING id`,
        [
          body.title,
          articleSlug,
          body.excerpt ?? null,
          contentMd,
          rendered.html,
          JSON.stringify(rendered.toc),
          body.accessLevel ?? "public",
          status,
          status === "published" ? null : body.scheduledAt ? new Date(body.scheduledAt) : null,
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
    await snapshotArticleRevision(db, articleId, c.get("user")?.id ?? null, "new");
    await logAudit(c, "content", "content.article_created", "article", articleId, { title: body.title });
    if (status === "published") {
      try {
        await notifyAllActiveMembers(db, {
          type: "content_published",
          actorUserId: c.get("user")?.id ?? null,
          resourceType: "article",
          resourceId: articleId,
          url: `/articles/${articleSlug}`,
          title: `Nouvel article : ${body.title}`,
          body: body.excerpt ? excerptText(body.excerpt) : null,
        });
      } catch (error) {
        console.error("article_notification_failed", error);
      }
    }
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
    scheduled_at: Date | null;
    updated_at: Date;
  }>(
    `SELECT title, slug::text AS slug, excerpt, content_md, content_html, toc, access_level, status,
            published_at, scheduled_at, updated_at
       FROM infoboule.articles WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Article introuvable.");
  assertNoEditConflict(existing.updated_at, body.expectedUpdatedAt);
  const contentMd = body.contentMd ?? existing.content_md;
  const rendered = body.contentMd !== undefined ? renderMarkdown(contentMd) : null;
  const contentHtml = rendered?.html ?? existing.content_html;
  const toc = rendered ? rendered.toc : existing.toc;
  const status = body.status ?? existing.status;
  const publishedAt = status === "published" ? existing.published_at ?? new Date() : null;
  const scheduledAt =
    status === "published"
      ? null
      : body.scheduledAt !== undefined
        ? body.scheduledAt
          ? new Date(body.scheduledAt)
          : null
        : existing.scheduled_at;
  const newTitle = body.title ?? existing.title;
  const newSlug = body.slug ?? existing.slug;
  const newExcerpt = body.excerpt === undefined ? existing.excerpt : body.excerpt;
  const newAccessLevel = body.accessLevel ?? existing.access_level;
  const expectedDate = expectedAsDate(body.expectedUpdatedAt);
  await withTransaction(db, async () => {
    try {
      const result = await db.query(
        `UPDATE infoboule.articles
            SET title = $2, slug = $3, excerpt = $4, content_md = $5, content_html = $6,
                toc = $7::jsonb, access_level = $8, status = $9, published_at = $10, updated_by = $11,
                scheduled_at = $12
          WHERE id = $1 AND ($13::timestamptz IS NULL OR date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $13::timestamptz))`,
        [
          id,
          newTitle,
          newSlug,
          newExcerpt,
          contentMd,
          contentHtml,
          JSON.stringify(asToc(toc)),
          newAccessLevel,
          status,
          publishedAt,
          c.get("user")?.id ?? null,
          scheduledAt,
          expectedDate,
        ],
      );
      if ((result.rowCount ?? 0) === 0) {
        const current = await db.query<{ updated_at: Date }>(
          `SELECT updated_at FROM infoboule.articles WHERE id = $1`,
          [id],
        );
        if (!current.rows[0]) throw notFound("Article introuvable.");
        throw editConflictError(current.rows[0].updated_at);
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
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
    await snapshotArticleRevision(db, id, c.get("user")?.id ?? null, body.autosave ? "coalesce" : "new");
    if (!body.autosave) {
      await logAudit(c, "content", "content.article_updated", "article", id, { status });
    }
    if (body.autosave) return;
    try {
      const actorId = c.get("user")?.id ?? null;
      const articleUrl = `/articles/${newSlug}`;
      const becamePublished = existing.status !== "published" && status === "published";
      const wasPublished = existing.status === "published" && status === "published";
      const changed =
        body.title !== undefined ||
        body.slug !== undefined ||
        body.contentMd !== undefined ||
        body.excerpt !== undefined ||
        body.accessLevel !== undefined ||
        body.categoryIds !== undefined ||
        body.tagIds !== undefined;
      if (becamePublished) {
        await notifyAllActiveMembers(db, {
          type: "content_published",
          actorUserId: actorId,
          resourceType: "article",
          resourceId: id,
          url: articleUrl,
          title: `Nouvel article : ${newTitle}`,
          body: newExcerpt ? excerptText(newExcerpt) : null,
        });
      } else if (wasPublished && changed) {
        await notifyFavoriters(db, {
          favoriteType: "article",
          type: "content_updated",
          actorUserId: actorId,
          resourceType: "article",
          resourceId: id,
          url: articleUrl,
          title: `Article mis à jour : ${newTitle}`,
          body: newExcerpt ? excerptText(newExcerpt) : "Un article que vous suivez a été mis à jour.",
          dedupeHours: 24,
        });
      }
    } catch (error) {
      console.error("article_notification_failed", error);
    }
  });
  return c.json({ article: await loadAdminArticle(db, id) });
});

adminContentRoutes.delete("/articles/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  await withTransaction(db, async () => {
    await deleteContentReferences(db, [{ type: "article", id }]);
    await db.query(
      `DELETE FROM infoboule.reading_progress WHERE resource_type = 'article' AND resource_id = $1`,
      [id],
    );
    const result = await db.query(`DELETE FROM infoboule.articles WHERE id = $1`, [id]);
    if ((result.rowCount ?? 0) === 0) throw notFound("Article introuvable.");
    await deleteRevisions(db, "article", [id]);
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
  name: string;
  original_name: string | null;
  storage_key: string;
  mime: string;
  width: number | null;
  height: number | null;
  size_bytes: number;
  alt_text: string | null;
  caption: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  thumb_key: string | null;
  checksum: unknown;
  uploaded_by_username: string | null;
  usage_count: number;
}

function checksumToHex(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Uint8Array) return bytesToHex(value);
  if (typeof value === "string") {
    const raw = value.startsWith("\\x") ? value.slice(2) : value;
    return /^[0-9a-f]+$/i.test(raw) ? raw.toLowerCase() : null;
  }
  return null;
}

function mapMedia(row: MediaRow) {
  const updatedAt = iso(row.updated_at);
  return {
    id: row.id,
    name: row.name,
    originalName: row.original_name,
    storageKey: row.storage_key,
    mime: row.mime,
    width: row.width,
    height: row.height,
    sizeBytes: row.size_bytes,
    altText: row.alt_text,
    caption: row.caption,
    createdAt: iso(row.created_at),
    updatedAt,
    uploadedByUsername: row.uploaded_by_username,
    usageCount: Number(row.usage_count ?? 0),
    url: `/api/media/${row.id}`,
    thumbUrl: row.thumb_key
      ? `/api/media/${row.id}?variant=thumb&v=${encodeURIComponent(updatedAt ?? "")}`
      : null,
    checksum: checksumToHex(row.checksum),
  };
}

const MEDIA_SELECT = `
  SELECT m.id, m.name, m.original_name, m.storage_key, m.mime, m.width, m.height, m.size_bytes,
         m.alt_text, m.caption, m.created_at, m.updated_at, m.thumb_key, m.checksum,
         u.username::text AS uploaded_by_username,
         (SELECT count(*)::int FROM infoboule.media_links ml WHERE ml.media_id = m.id) AS usage_count
    FROM infoboule.media m
    LEFT JOIN infoboule.users u ON u.id = m.uploaded_by
`;

async function readUploadedImage(c: Context<AppEnv>): Promise<{
  form: FormData;
  file: File;
  bytes: Uint8Array;
  detected: NonNullable<ReturnType<typeof detectImage>>;
}> {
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
  if (file.size > MEDIA_MAX_BYTES) {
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
  return { form, file, bytes, detected };
}

function parseMediaTextFields(
  form: FormData,
  existing: { altText?: string | null; caption?: string | null; name?: string } = {},
): { altText: string | null; caption: string | null; name: string | null } {
  const read = (key: string): string | null | undefined => {
    if (!form.has(key)) return undefined;
    const raw = form.get(key);
    if (raw === null) return null;
    if (typeof raw !== "string") return undefined;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  };
  const altRaw = read("altText");
  const captionRaw = read("caption");
  const nameRaw = read("name");
  const altText = altRaw === undefined ? existing.altText ?? null : altRaw;
  const caption = captionRaw === undefined ? existing.caption ?? null : captionRaw;
  if (altText && altText.length > 300) {
    throw new ApiError(400, "validation_error", "Texte alternatif trop long (300 caractères max).");
  }
  if (caption && caption.length > 500) {
    throw new ApiError(400, "validation_error", "Légende trop longue (500 caractères max).");
  }
  let name: string | null = nameRaw === undefined ? existing.name ?? null : nameRaw;
  if (nameRaw !== undefined && nameRaw === null) {
    throw new ApiError(400, "validation_error", "Le nom du média ne peut pas être vide.");
  }
  if (name !== null) {
    name = name.replace(/\s+/g, " ");
    if (name.length > 120) {
      throw new ApiError(400, "validation_error", "Nom trop long (120 caractères max).");
    }
  }
  return { altText, caption, name };
}

function defaultMediaName(fileName: string, altText: string | null): string {
  const base = (fileName.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "").trim();
  const candidate = base || (altText ?? "").trim() || "Média";
  return candidate.slice(0, 120);
}

interface DuplicateMedia {
  id: string;
  name: string;
  alt_text: string | null;
  caption: string | null;
  mime: string;
}

async function findDuplicateMedia(
  db: Client,
  checksum: Uint8Array,
  excludeId: string | null = null,
): Promise<DuplicateMedia | null> {
  const { rows } = await db.query<DuplicateMedia>(
    `SELECT id, name, alt_text, caption, mime FROM infoboule.media
      WHERE checksum = $1::bytea AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [toBytea(checksum), excludeId],
  );
  return rows[0] ?? null;
}

function duplicateMediaError(duplicate: DuplicateMedia): ApiError {
  return new ApiError(
    409,
    "duplicate_media",
    "Ce fichier est déjà présent dans la médiathèque.",
    {
      mediaId: duplicate.id,
      name: duplicate.name,
      altText: duplicate.alt_text,
      caption: duplicate.caption,
      mime: duplicate.mime,
      url: `/api/media/${duplicate.id}`,
    },
  );
}

adminContentRoutes.get("/media", async (c) => {
  const db = c.get("db");
  const q = (c.req.query("q") ?? "").trim().slice(0, 120);
  const unused = c.req.query("unused") === "1" || c.req.query("unused") === "true";
  const rawLimit = Number.parseInt(c.req.query("limit") ?? "", 10);
  const rawOffset = Number.parseInt(c.req.query("offset") ?? "", 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(300, Math.max(1, rawLimit)) : 300;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
  const [rowsRes, countRes] = await Promise.all([
    db.query<MediaRow>(
      `${MEDIA_SELECT}
        WHERE ($1::text = '' OR m.name ILIKE '%' || $1 || '%'
               OR COALESCE(m.alt_text, '') ILIKE '%' || $1 || '%'
               OR COALESCE(m.original_name, '') ILIKE '%' || $1 || '%')
          AND ($2::boolean = false OR NOT EXISTS (
                SELECT 1 FROM infoboule.media_links ml WHERE ml.media_id = m.id
              ))
        ORDER BY m.created_at DESC
        LIMIT $3 OFFSET $4`,
      [q, unused, limit, offset],
    ),
    db.query<{ total: number }>(
      `SELECT count(*)::int AS total
         FROM infoboule.media m
        WHERE ($1::text = '' OR m.name ILIKE '%' || $1 || '%'
               OR COALESCE(m.alt_text, '') ILIKE '%' || $1 || '%'
               OR COALESCE(m.original_name, '') ILIKE '%' || $1 || '%')
          AND ($2::boolean = false OR NOT EXISTS (
                SELECT 1 FROM infoboule.media_links ml WHERE ml.media_id = m.id
              ))`,
      [q, unused],
    ),
  ]);
  return c.json({
    media: rowsRes.rows.map(mapMedia),
    total: countRes.rows[0]?.total ?? rowsRes.rows.length,
    limit,
    offset,
  });
});

function parseMinAgeDays(raw: string | undefined, fallback = 7): number | null {
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 0 || value > 3650) return null;
  return value;
}

/** Médias orphelins (aucune référence) assez anciens pour un nettoyage contrôlé. */
adminContentRoutes.get("/media/orphans", async (c) => {
  const db = c.get("db");
  const minAgeDays = parseMinAgeDays(c.req.query("minAgeDays"));
  if (minAgeDays === null) {
    throw new ApiError(400, "validation_error", "Âge minimal invalide (0 à 3650 jours).");
  }
  const { rows } = await db.query<MediaRow>(
    `${MEDIA_SELECT}
      WHERE NOT EXISTS (SELECT 1 FROM infoboule.media_links ml WHERE ml.media_id = m.id)
        AND m.created_at <= now() - ($1::int * interval '1 day')
      ORDER BY m.created_at ASC
      LIMIT 200`,
    [minAgeDays],
  );
  return c.json({ media: rows.map(mapMedia), minAgeDays });
});

const mediaCleanupSchema = z.object({
  mediaIds: z.array(z.string()).min(1).max(200),
  confirm: z.literal("SUPPRIMER"),
  minAgeDays: z.number().int().min(0).max(3650).optional(),
});

/**
 * Nettoyage contrôlé de médias inutilisés : confirmation explicite, nouvelle
 * vérification serveur de l'absence de référence (et de l'âge si fourni),
 * suppression atomique en base puis retrait des objets de stockage, audit.
 */
adminContentRoutes.post("/media/cleanup", async (c) => {
  const db = c.get("db");
  const body = await parseBody(c, mediaCleanupSchema);
  const ids = [...new Set(body.mediaIds.map((value) => assertUuid(value)))];
  const deleted: Array<{ id: string; storage_key: string; thumb_key: string | null }> = [];
  await withTransaction(db, async () => {
    const params: unknown[] = [ids];
    let ageClause = "";
    if (body.minAgeDays !== undefined) {
      params.push(body.minAgeDays);
      ageClause = "AND m.created_at <= now() - ($2::int * interval '1 day')";
    }
    const { rows } = await db.query<{ id: string; storage_key: string; thumb_key: string | null }>(
      `DELETE FROM infoboule.media m
        WHERE m.id = ANY($1::uuid[])
          AND NOT EXISTS (SELECT 1 FROM infoboule.media_links ml WHERE ml.media_id = m.id)
          ${ageClause}
        RETURNING m.id, m.storage_key, m.thumb_key`,
      params,
    );
    deleted.push(...rows);
    if (deleted.length > 0) {
      await logAudit(c, "content", "content.media_cleanup", "media", null, {
        count: deleted.length,
        mediaIds: deleted.map((row) => row.id),
        minAgeDays: body.minAgeDays ?? null,
      });
    }
  });
  for (const row of deleted) {
    await storageDelete(c.env, "media", row.storage_key);
    if (row.thumb_key) await storageDelete(c.env, "media", row.thumb_key);
  }
  return c.json({
    deleted: deleted.length,
    skipped: ids.length - deleted.length,
    deletedIds: deleted.map((row) => row.id),
  });
});

adminContentRoutes.get("/media/:id/usage", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const exists = await db.query(`SELECT 1 FROM infoboule.media WHERE id = $1`, [id]);
  if ((exists.rowCount ?? 0) === 0) throw notFound("Média introuvable.");
  const { rows } = await db.query<{
    type: "page" | "article";
    id: string;
    title: string;
    status: "draft" | "published";
    context: string;
    url: string;
  }>(
    `SELECT 'page'::text AS type, p.id, p.title, p.status::text AS status,
            (d.title || ' · ' || c.title) AS context,
            ('/docs/' || t.slug::text || '/' || d.slug::text || '/' || c.slug::text || '/' || p.slug::text) AS url
       FROM infoboule.media_links ml
       JOIN infoboule.pages p ON p.id = ml.page_id
       JOIN infoboule.chapters c ON c.id = p.chapter_id
       JOIN infoboule.documentations d ON d.id = c.documentation_id
       JOIN infoboule.technologies t ON t.id = d.technology_id
      WHERE ml.media_id = $1
     UNION ALL
     SELECT 'article'::text AS type, a.id, a.title, a.status::text AS status,
            'Article' AS context,
            ('/articles/' || a.slug::text) AS url
       FROM infoboule.media_links ml
       JOIN infoboule.articles a ON a.id = ml.article_id
      WHERE ml.media_id = $1
     ORDER BY type, title`,
    [id],
  );
  return c.json({ usage: rows });
});

adminContentRoutes.post("/media", async (c) => {
  const db = c.get("db");
  const { form, file, bytes, detected } = await readUploadedImage(c);
  const checksum = await sha256(bytes);
  const duplicate = await findDuplicateMedia(db, checksum);
  if (duplicate) throw duplicateMediaError(duplicate);
  const parsed = parseMediaTextFields(form);
  const name = parsed.name ?? defaultMediaName(file.name, parsed.altText);
  const originalName = file.name && file.name.trim() ? file.name.trim().slice(0, 255) : null;
  const prepared = await prepareMedia(bytes, detected);

  const key = `${crypto.randomUUID()}.${detected.ext}`;
  await storagePut(c.env, "media", key, prepared.bytes, prepared.mime);
  let thumbKey: string | null = null;
  if (prepared.thumb) {
    thumbKey = `thumb-${crypto.randomUUID()}.jpg`;
    try {
      await storagePut(c.env, "media", thumbKey, prepared.thumb.bytes, "image/jpeg");
    } catch (error) {
      await storageDelete(c.env, "media", key);
      throw error;
    }
  }
  let mediaId: string;
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.media
         (storage_key, mime, width, height, size_bytes, alt_text, caption, uploaded_by,
          name, original_name, checksum, thumb_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::bytea, $12)
       RETURNING id`,
      [
        key,
        prepared.mime,
        prepared.width,
        prepared.height,
        prepared.bytes.length,
        parsed.altText,
        parsed.caption,
        c.get("user")?.id ?? null,
        name,
        originalName,
        toBytea(checksum),
        thumbKey,
      ],
    );
    mediaId = rows[0]!.id;
  } catch (error) {
    await storageDelete(c.env, "media", key);
    if (thumbKey) await storageDelete(c.env, "media", thumbKey);
    if (pgError(error).code === "23505") {
      const existing = await findDuplicateMedia(db, checksum);
      throw existing ? duplicateMediaError(existing) : new ApiError(409, "media_conflict", "Conflit de média.");
    }
    throw error;
  }
  await logAudit(c, "content", "content.media_uploaded", "media", mediaId, {
    mime: prepared.mime,
    size: prepared.bytes.length,
    compressed: prepared.compressed,
    hasThumb: Boolean(thumbKey),
  });
  const { rows } = await db.query<MediaRow>(`${MEDIA_SELECT} WHERE m.id = $1`, [mediaId]);
  return c.json({ media: mapMedia(rows[0]!) }, 201);
});

adminContentRoutes.patch("/media/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(
    c,
    z.object({
      name: z
        .string()
        .trim()
        .min(1, "Le nom du média ne peut pas être vide.")
        .max(120, "Nom trop long (120 caractères max).")
        .optional(),
      altText: nullableText(300),
      caption: nullableText(500),
    }),
  );
  const { rows } = await db.query<{
    name: string;
    alt_text: string | null;
    caption: string | null;
  }>(`SELECT name, alt_text, caption FROM infoboule.media WHERE id = $1`, [id]);
  const existing = rows[0];
  if (!existing) throw notFound("Média introuvable.");
  const name = body.name === undefined ? existing.name : body.name.replace(/\s+/g, " ");
  await db.query(
    `UPDATE infoboule.media SET name = $2, alt_text = $3, caption = $4 WHERE id = $1`,
    [
      id,
      name,
      body.altText === undefined ? existing.alt_text : body.altText,
      body.caption === undefined ? existing.caption : body.caption,
    ],
  );
  await logAudit(c, "content", "content.media_updated", "media", id);
  const { rows: updated } = await db.query<MediaRow>(`${MEDIA_SELECT} WHERE m.id = $1`, [id]);
  return c.json({ media: mapMedia(updated[0]!) });
});

adminContentRoutes.post("/media/:id/replace", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const { rows } = await db.query<{
    storage_key: string;
    thumb_key: string | null;
    name: string;
    alt_text: string | null;
    caption: string | null;
  }>(
    `SELECT storage_key, thumb_key, name, alt_text, caption FROM infoboule.media WHERE id = $1`,
    [id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Média introuvable.");
  const { form, file, bytes, detected } = await readUploadedImage(c);
  const checksum = await sha256(bytes);
  const duplicate = await findDuplicateMedia(db, checksum, id);
  if (duplicate) throw duplicateMediaError(duplicate);
  const parsed = parseMediaTextFields(form, {
    name: existing.name,
    altText: existing.alt_text,
    caption: existing.caption,
  });
  const name = parsed.name ?? existing.name;
  const originalName = file.name && file.name.trim() ? file.name.trim().slice(0, 255) : null;
  const prepared = await prepareMedia(bytes, detected);

  const key = `${crypto.randomUUID()}.${detected.ext}`;
  await storagePut(c.env, "media", key, prepared.bytes, prepared.mime);
  let thumbKey: string | null = null;
  if (prepared.thumb) {
    thumbKey = `thumb-${crypto.randomUUID()}.jpg`;
    try {
      await storagePut(c.env, "media", thumbKey, prepared.thumb.bytes, "image/jpeg");
    } catch (error) {
      await storageDelete(c.env, "media", key);
      throw error;
    }
  }
  try {
    await db.query(
      `UPDATE infoboule.media
          SET storage_key = $2, mime = $3, width = $4, height = $5, size_bytes = $6,
              checksum = $7::bytea, thumb_key = $8, original_name = $9,
              name = $10, alt_text = $11, caption = $12
        WHERE id = $1`,
      [
        id,
        key,
        prepared.mime,
        prepared.width,
        prepared.height,
        prepared.bytes.length,
        toBytea(checksum),
        thumbKey,
        originalName,
        name,
        parsed.altText,
        parsed.caption,
      ],
    );
  } catch (error) {
    await storageDelete(c.env, "media", key);
    if (thumbKey) await storageDelete(c.env, "media", thumbKey);
    if (pgError(error).code === "23505") {
      const other = await findDuplicateMedia(db, checksum, id);
      throw other ? duplicateMediaError(other) : new ApiError(409, "media_conflict", "Conflit de média.");
    }
    throw error;
  }
  if (existing.storage_key && existing.storage_key !== key) {
    await storageDelete(c.env, "media", existing.storage_key);
  }
  if (existing.thumb_key && existing.thumb_key !== thumbKey) {
    await storageDelete(c.env, "media", existing.thumb_key);
  }
  await logAudit(c, "content", "content.media_replaced", "media", id, {
    mime: prepared.mime,
    size: prepared.bytes.length,
    compressed: prepared.compressed,
    hasThumb: Boolean(thumbKey),
  });
  const { rows: updated } = await db.query<MediaRow>(`${MEDIA_SELECT} WHERE m.id = $1`, [id]);
  return c.json({ media: mapMedia(updated[0]!) });
});

adminContentRoutes.delete("/media/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  // Suppression atomique : la vérification d'absence de référence et la
  // suppression sont faites dans la même instruction SQL.
  const result = await db.query<{ storage_key: string; thumb_key: string | null }>(
    `DELETE FROM infoboule.media m
      WHERE m.id = $1
        AND NOT EXISTS (SELECT 1 FROM infoboule.media_links ml WHERE ml.media_id = m.id)
      RETURNING m.storage_key, m.thumb_key`,
    [id],
  );
  const media = result.rows[0];
  if (!media) {
    const exists = await db.query(`SELECT 1 FROM infoboule.media WHERE id = $1`, [id]);
    if ((exists.rowCount ?? 0) === 0) throw notFound("Média introuvable.");
    throw new ApiError(
      409,
      "media_in_use",
      "Ce média est encore référencé dans un contenu. Retirez-le du contenu avant de le supprimer.",
    );
  }
  await storageDelete(c.env, "media", media.storage_key);
  if (media.thumb_key) await storageDelete(c.env, "media", media.thumb_key);
  await logAudit(c, "content", "content.media_deleted", "media", id);
  return c.json({ ok: true });
});

// --- V3 : arborescence, duplication, réorganisation, historique -----------

adminContentRoutes.get("/ide/tree", async (c) => {
  const db = c.get("db");
  const technologiesQuery = db.query<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    sort_order: number;
  }>(`SELECT id, name::text AS name, slug::text AS slug, description, sort_order
        FROM infoboule.technologies ORDER BY sort_order, name`);
  const docsQuery = db.query<{
    id: string;
    technology_id: string;
    title: string;
    slug: string;
    description: string | null;
    access_level: AccessLevel;
    status: "draft" | "published" | "archived";
    published_at: Date | string | null;
    sort_order: number;
  }>(
    `SELECT id, technology_id, title, slug::text AS slug, description, access_level, status,
            published_at, sort_order
       FROM infoboule.documentations ORDER BY sort_order, title`,
  );
  const chaptersQuery = db.query<{
    id: string;
    documentation_id: string;
    title: string;
    slug: string;
    sort_order: number;
  }>(
    `SELECT id, documentation_id, title, slug::text AS slug, sort_order
       FROM infoboule.chapters ORDER BY sort_order, title`,
  );
  const pagesQuery = db.query<{
    id: string;
    chapter_id: string;
    title: string;
    slug: string;
    access_level: AccessLevel;
    status: "draft" | "published";
    sort_order: number;
    scheduled_at: Date | string | null;
    updated_at: Date | string;
  }>(
    `SELECT id, chapter_id, title, slug::text AS slug, access_level, status, sort_order,
            scheduled_at, updated_at
       FROM infoboule.pages ORDER BY sort_order, title`,
  );
  const articlesQuery = db.query<{
    id: string;
    title: string;
    slug: string;
    excerpt: string | null;
    access_level: AccessLevel;
    status: "draft" | "published";
    published_at: Date | string | null;
    scheduled_at: Date | string | null;
    updated_at: Date | string;
    category_ids: string[];
    tag_ids: string[];
  }>(
    `SELECT a.id, a.title, a.slug::text AS slug, a.excerpt, a.access_level, a.status,
            a.published_at, a.scheduled_at, a.updated_at,
            (SELECT COALESCE(array_agg(ac.category_id), '{}') FROM infoboule.article_categories ac
              WHERE ac.article_id = a.id) AS category_ids,
            (SELECT COALESCE(array_agg(at.tag_id), '{}') FROM infoboule.article_tags at
              WHERE at.article_id = a.id) AS tag_ids
       FROM infoboule.articles a
      ORDER BY a.updated_at DESC
      LIMIT 500`,
  );
  const mediaCountsQuery = db.query<{ total: number; unused: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE NOT EXISTS (
              SELECT 1 FROM infoboule.media_links ml WHERE ml.media_id = m.id
            ))::int AS unused
       FROM infoboule.media m`,
  );
  const [technologiesRes, docsRes, chaptersRes, pagesRes, articlesRes, mediaRes] = await Promise.all([
    technologiesQuery,
    docsQuery,
    chaptersQuery,
    pagesQuery,
    articlesQuery,
    mediaCountsQuery,
  ]);

  const pagesByChapter = new Map<string, Array<Record<string, unknown>>>();
  for (const page of pagesRes.rows) {
    const list = pagesByChapter.get(page.chapter_id) ?? [];
    list.push({
      id: page.id,
      chapterId: page.chapter_id,
      title: page.title,
      slug: page.slug,
      accessLevel: page.access_level,
      status: page.status,
      sortOrder: page.sort_order,
      scheduledAt: iso(page.scheduled_at),
      updatedAt: iso(page.updated_at),
    });
    pagesByChapter.set(page.chapter_id, list);
  }
  const chaptersByDoc = new Map<string, Array<Record<string, unknown>>>();
  for (const chapter of chaptersRes.rows) {
    const list = chaptersByDoc.get(chapter.documentation_id) ?? [];
    list.push({
      id: chapter.id,
      documentationId: chapter.documentation_id,
      title: chapter.title,
      slug: chapter.slug,
      sortOrder: chapter.sort_order,
      pages: pagesByChapter.get(chapter.id) ?? [],
    });
    chaptersByDoc.set(chapter.documentation_id, list);
  }
  const docsByTech = new Map<string, Array<Record<string, unknown>>>();
  for (const doc of docsRes.rows) {
    const list = docsByTech.get(doc.technology_id) ?? [];
    list.push({
      id: doc.id,
      technologyId: doc.technology_id,
      title: doc.title,
      slug: doc.slug,
      description: doc.description,
      accessLevel: doc.access_level,
      status: doc.status,
      sortOrder: doc.sort_order,
      publishedAt: iso(doc.published_at),
      chapters: chaptersByDoc.get(doc.id) ?? [],
    });
    docsByTech.set(doc.technology_id, list);
  }

  return c.json({
    technologies: technologiesRes.rows.map((tech) => ({
      id: tech.id,
      name: tech.name,
      slug: tech.slug,
      description: tech.description,
      sortOrder: tech.sort_order,
      documentations: docsByTech.get(tech.id) ?? [],
    })),
    articles: articlesRes.rows.map((article) => ({
      id: article.id,
      title: article.title,
      slug: article.slug,
      excerpt: article.excerpt,
      accessLevel: article.access_level,
      status: article.status,
      publishedAt: iso(article.published_at),
      scheduledAt: iso(article.scheduled_at),
      updatedAt: iso(article.updated_at) ?? new Date().toISOString(),
      categoryIds: article.category_ids ?? [],
      tagIds: article.tag_ids ?? [],
    })),
    mediaCount: mediaRes.rows[0]?.total ?? 0,
    mediaUnusedCount: mediaRes.rows[0]?.unused ?? 0,
  });
});

const reorderSchema = z.object({
  type: z.enum(["technology", "documentation", "chapter", "page"]),
  parentId: z.string().nullable().optional(),
  ids: z.array(z.string()).max(1000),
});

adminContentRoutes.post("/ide/reorder", async (c) => {
  const db = c.get("db");
  const body = await parseBody(c, reorderSchema);
  const ids = body.ids.map((value) => assertUuid(value));
  const parentId = body.parentId ? assertUuid(body.parentId) : null;
  if (body.type !== "technology" && !parentId) {
    throw new ApiError(400, "validation_error", "Parent requis pour cette réorganisation.");
  }
  await withTransaction(db, async () => {
    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index]!;
      const sortOrder = index + 1;
      let result;
      if (body.type === "technology") {
        result = await db.query(
          `UPDATE infoboule.technologies SET sort_order = $2 WHERE id = $1`,
          [id, sortOrder],
        );
      } else if (body.type === "documentation") {
        result = await db.query(
          `UPDATE infoboule.documentations SET sort_order = $3 WHERE id = $1 AND technology_id = $2`,
          [id, parentId, sortOrder],
        );
      } else if (body.type === "chapter") {
        result = await db.query(
          `UPDATE infoboule.chapters SET sort_order = $3 WHERE id = $1 AND documentation_id = $2`,
          [id, parentId, sortOrder],
        );
      } else {
        result = await db.query(
          `UPDATE infoboule.pages SET sort_order = $3 WHERE id = $1 AND chapter_id = $2`,
          [id, parentId, sortOrder],
        );
      }
      if ((result.rowCount ?? 0) === 0) {
        throw new ApiError(400, "invalid_reorder", "Élément introuvable ou rattaché à un autre parent.");
      }
    }
    await logAudit(c, "content", "content.reordered", body.type, parentId, { count: ids.length });
  });
  return c.json({ ok: true });
});

function uniqueCopySlug(base: string, existing: Set<string>): string {
  const pick = (suffix: string): string => {
    const stem = base.slice(0, Math.max(1, 100 - suffix.length)).replace(/-+$/g, "");
    return `${stem || "copie"}${suffix}`;
  };
  let candidate = pick("-copie");
  if (!existing.has(candidate)) return candidate;
  for (let index = 2; index < 10000; index += 1) {
    candidate = pick(`-copie-${index}`);
    if (!existing.has(candidate)) return candidate;
  }
  return pick(`-copie-${crypto.randomUUID().slice(0, 8)}`);
}

const duplicateSchema = z.object({
  type: z.enum(["technology", "documentation", "chapter", "page", "article"]),
  id: z.string(),
});

adminContentRoutes.post("/ide/duplicate", async (c) => {
  const db = c.get("db");
  const body = await parseBody(c, duplicateSchema);
  const sourceId = assertUuid(body.id);
  const actorId = c.get("user")?.id ?? null;
  let newId = "";

  if (body.type === "page") {
    const { rows } = await db.query<{
      chapter_id: string;
      title: string;
      slug: string;
      content_md: string;
      content_html: string;
      toc: unknown;
      access_level: AccessLevel;
    }>(
      `SELECT chapter_id, title, slug::text AS slug, content_md, content_html, toc, access_level
         FROM infoboule.pages WHERE id = $1`,
      [sourceId],
    );
    const source = rows[0];
    if (!source) throw notFound("Page introuvable.");
    await withTransaction(db, async () => {
      const existing = await db.query<{ slug: string }>(
        `SELECT slug::text AS slug FROM infoboule.pages WHERE chapter_id = $1`,
        [source.chapter_id],
      );
      const slug = uniqueCopySlug(source.slug, new Set(existing.rows.map((row) => row.slug)));
      const next = await db.query<{ next: number }>(
        `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM infoboule.pages WHERE chapter_id = $1`,
        [source.chapter_id],
      );
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO infoboule.pages
           (chapter_id, title, slug, content_md, content_html, toc, access_level, status, published_at,
            sort_order, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'draft', NULL, $8, $9)
         RETURNING id`,
        [
          source.chapter_id,
          `${source.title} (copie)`.slice(0, 160),
          slug,
          source.content_md,
          source.content_html,
          JSON.stringify(asToc(source.toc)),
          source.access_level,
          next.rows[0]?.next ?? 1,
          actorId,
        ],
      );
      newId = inserted.rows[0]!.id;
      await syncMediaLinks(db, { pageId: newId }, source.content_html);
      await snapshotPageRevision(db, newId, actorId, "new");
      await logAudit(c, "content", "content.page_duplicated", "page", newId, { sourceId });
    });
    return c.json({ ok: true, id: newId, type: "page" }, 201);
  }

  if (body.type === "article") {
    const { rows } = await db.query<{
      title: string;
      slug: string;
      excerpt: string | null;
      content_md: string;
      content_html: string;
      toc: unknown;
      access_level: AccessLevel;
    }>(
      `SELECT title, slug::text AS slug, excerpt, content_md, content_html, toc, access_level
         FROM infoboule.articles WHERE id = $1`,
      [sourceId],
    );
    const source = rows[0];
    if (!source) throw notFound("Article introuvable.");
    await withTransaction(db, async () => {
      const existing = await db.query<{ slug: string }>(
        `SELECT slug::text AS slug FROM infoboule.articles`,
      );
      const slug = uniqueCopySlug(source.slug, new Set(existing.rows.map((row) => row.slug)));
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO infoboule.articles
           (title, slug, excerpt, content_md, content_html, toc, access_level, status, published_at, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'draft', NULL, $8)
         RETURNING id`,
        [
          `${source.title} (copie)`.slice(0, 160),
          slug,
          source.excerpt,
          source.content_md,
          source.content_html,
          JSON.stringify(asToc(source.toc)),
          source.access_level,
          actorId,
        ],
      );
      newId = inserted.rows[0]!.id;
      const categories = await db.query<{ category_id: string }>(
        `SELECT category_id FROM infoboule.article_categories WHERE article_id = $1`,
        [sourceId],
      );
      const tags = await db.query<{ tag_id: string }>(
        `SELECT tag_id FROM infoboule.article_tags WHERE article_id = $1`,
        [sourceId],
      );
      await replaceArticleTerms(
        db,
        "article_categories",
        "category_id",
        "categories",
        newId,
        categories.rows.map((row) => row.category_id),
      );
      await replaceArticleTerms(
        db,
        "article_tags",
        "tag_id",
        "tags",
        newId,
        tags.rows.map((row) => row.tag_id),
      );
      await syncMediaLinks(db, { articleId: newId }, source.content_html);
      await snapshotArticleRevision(db, newId, actorId, "new");
      await logAudit(c, "content", "content.article_duplicated", "article", newId, { sourceId });
    });
    return c.json({ ok: true, id: newId, type: "article" }, 201);
  }

  if (body.type === "chapter") {
    const { rows } = await db.query<{
      documentation_id: string;
      title: string;
      slug: string;
    }>(`SELECT documentation_id, title, slug::text AS slug FROM infoboule.chapters WHERE id = $1`, [sourceId]);
    const source = rows[0];
    if (!source) throw notFound("Chapitre introuvable.");
    await withTransaction(db, async () => {
      const existing = await db.query<{ slug: string }>(
        `SELECT slug::text AS slug FROM infoboule.chapters WHERE documentation_id = $1`,
        [source.documentation_id],
      );
      const slug = uniqueCopySlug(source.slug, new Set(existing.rows.map((row) => row.slug)));
      const next = await db.query<{ next: number }>(
        `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM infoboule.chapters WHERE documentation_id = $1`,
        [source.documentation_id],
      );
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO infoboule.chapters (documentation_id, title, slug, sort_order)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [source.documentation_id, `${source.title} (copie)`.slice(0, 160), slug, next.rows[0]?.next ?? 1],
      );
      newId = inserted.rows[0]!.id;
      const pages = await db.query<{
        title: string;
        slug: string;
        content_md: string;
        content_html: string;
        toc: unknown;
        access_level: AccessLevel;
        sort_order: number;
      }>(
        `SELECT title, slug::text AS slug, content_md, content_html, toc, access_level, sort_order
           FROM infoboule.pages WHERE chapter_id = $1 ORDER BY sort_order, title`,
        [sourceId],
      );
      for (const page of pages.rows) {
        const pageInsert = await db.query<{ id: string }>(
          `INSERT INTO infoboule.pages
             (chapter_id, title, slug, content_md, content_html, toc, access_level, status, published_at,
              sort_order, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'draft', NULL, $8, $9)
           RETURNING id`,
          [
            newId,
            page.title,
            page.slug,
            page.content_md,
            page.content_html,
            JSON.stringify(asToc(page.toc)),
            page.access_level,
            page.sort_order,
            actorId,
          ],
        );
        const pageId = pageInsert.rows[0]!.id;
        await syncMediaLinks(db, { pageId }, page.content_html);
        await snapshotPageRevision(db, pageId, actorId, "new");
      }
      await logAudit(c, "content", "content.chapter_duplicated", "chapter", newId, { sourceId });
    });
    return c.json({ ok: true, id: newId, type: "chapter" }, 201);
  }

  if (body.type === "documentation") {
    const { rows } = await db.query<{
      technology_id: string;
      title: string;
      slug: string;
      description: string | null;
      access_level: AccessLevel;
    }>(
      `SELECT technology_id, title, slug::text AS slug, description, access_level
         FROM infoboule.documentations WHERE id = $1`,
      [sourceId],
    );
    const source = rows[0];
    if (!source) throw notFound("Documentation introuvable.");
    await withTransaction(db, async () => {
      const existing = await db.query<{ slug: string }>(
        `SELECT slug::text AS slug FROM infoboule.documentations WHERE technology_id = $1`,
        [source.technology_id],
      );
      const slug = uniqueCopySlug(source.slug, new Set(existing.rows.map((row) => row.slug)));
      const next = await db.query<{ next: number }>(
        `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM infoboule.documentations WHERE technology_id = $1`,
        [source.technology_id],
      );
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO infoboule.documentations
           (technology_id, title, slug, description, access_level, status, sort_order)
         VALUES ($1, $2, $3, $4, $5, 'draft', $6)
         RETURNING id`,
        [
          source.technology_id,
          `${source.title} (copie)`.slice(0, 160),
          slug,
          source.description,
          source.access_level,
          next.rows[0]?.next ?? 1,
        ],
      );
      newId = inserted.rows[0]!.id;
      const chapters = await db.query<{
        title: string;
        slug: string;
        sort_order: number;
      }>(
        `SELECT title, slug::text AS slug, sort_order FROM infoboule.chapters
          WHERE documentation_id = $1 ORDER BY sort_order, title`,
        [sourceId],
      );
      for (const chapter of chapters.rows) {
        const chapterInsert = await db.query<{ id: string }>(
          `INSERT INTO infoboule.chapters (documentation_id, title, slug, sort_order)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [newId, chapter.title, chapter.slug, chapter.sort_order],
        );
        const newChapterId = chapterInsert.rows[0]!.id;
        const pages = await db.query<{
          title: string;
          slug: string;
          content_md: string;
          content_html: string;
          toc: unknown;
          access_level: AccessLevel;
          sort_order: number;
        }>(
          `SELECT p.title, p.slug::text AS slug, p.content_md, p.content_html, p.toc, p.access_level, p.sort_order
             FROM infoboule.pages p
             JOIN infoboule.chapters c ON c.id = p.chapter_id
            WHERE c.documentation_id = $1 AND c.slug::text = $2
            ORDER BY p.sort_order, p.title`,
          [sourceId, chapter.slug],
        );
        for (const page of pages.rows) {
          const pageInsert = await db.query<{ id: string }>(
            `INSERT INTO infoboule.pages
               (chapter_id, title, slug, content_md, content_html, toc, access_level, status, published_at,
                sort_order, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'draft', NULL, $8, $9)
             RETURNING id`,
            [
              newChapterId,
              page.title,
              page.slug,
              page.content_md,
              page.content_html,
              JSON.stringify(asToc(page.toc)),
              page.access_level,
              page.sort_order,
              actorId,
            ],
          );
          const pageId = pageInsert.rows[0]!.id;
          await syncMediaLinks(db, { pageId }, page.content_html);
          await snapshotPageRevision(db, pageId, actorId, "new");
        }
      }
      await logAudit(c, "content", "content.documentation_duplicated", "documentation", newId, { sourceId });
    });
    return c.json({ ok: true, id: newId, type: "documentation" }, 201);
  }

  // Technologie
  const { rows } = await db.query<{
    name: string;
    slug: string;
    description: string | null;
  }>(`SELECT name::text AS name, slug::text AS slug, description FROM infoboule.technologies WHERE id = $1`, [
    sourceId,
  ]);
  const source = rows[0];
  if (!source) throw notFound("Technologie introuvable.");
  await withTransaction(db, async () => {
    const existing = await db.query<{ slug: string }>(`SELECT slug::text AS slug FROM infoboule.technologies`);
    const slug = uniqueCopySlug(source.slug, new Set(existing.rows.map((row) => row.slug)));
    const next = await db.query<{ next: number }>(
      `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM infoboule.technologies`,
    );
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO infoboule.technologies (name, slug, description, sort_order)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [`${source.name} (copie)`.slice(0, 80), slug, source.description, next.rows[0]?.next ?? 1],
    );
    newId = inserted.rows[0]!.id;
    const docs = await db.query<{
      title: string;
      slug: string;
      description: string | null;
      access_level: AccessLevel;
      sort_order: number;
    }>(
      `SELECT title, slug::text AS slug, description, access_level, sort_order
         FROM infoboule.documentations WHERE technology_id = $1 ORDER BY sort_order, title`,
      [sourceId],
    );
    for (const doc of docs.rows) {
      const docInsert = await db.query<{ id: string }>(
        `INSERT INTO infoboule.documentations
           (technology_id, title, slug, description, access_level, status, sort_order)
         VALUES ($1, $2, $3, $4, $5, 'draft', $6) RETURNING id`,
        [newId, doc.title, doc.slug, doc.description, doc.access_level, doc.sort_order],
      );
      const newDocId = docInsert.rows[0]!.id;
      const sourceChapters = await db.query<{
        id: string;
        title: string;
        slug: string;
        sort_order: number;
      }>(
        `SELECT c.id, c.title, c.slug::text AS slug, c.sort_order
           FROM infoboule.chapters c
           JOIN infoboule.documentations d ON d.id = c.documentation_id
          WHERE d.technology_id = $1 AND d.slug::text = $2
          ORDER BY c.sort_order, c.title`,
        [sourceId, doc.slug],
      );
      for (const chapter of sourceChapters.rows) {
        const chapterInsert = await db.query<{ id: string }>(
          `INSERT INTO infoboule.chapters (documentation_id, title, slug, sort_order)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [newDocId, chapter.title, chapter.slug, chapter.sort_order],
        );
        const newChapterId = chapterInsert.rows[0]!.id;
        const pages = await db.query<{
          title: string;
          slug: string;
          content_md: string;
          content_html: string;
          toc: unknown;
          access_level: AccessLevel;
          sort_order: number;
        }>(
          `SELECT title, slug::text AS slug, content_md, content_html, toc, access_level, sort_order
             FROM infoboule.pages WHERE chapter_id = $1 ORDER BY sort_order, title`,
          [chapter.id],
        );
        for (const page of pages.rows) {
          const pageInsert = await db.query<{ id: string }>(
            `INSERT INTO infoboule.pages
               (chapter_id, title, slug, content_md, content_html, toc, access_level, status, published_at,
                sort_order, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'draft', NULL, $8, $9)
             RETURNING id`,
            [
              newChapterId,
              page.title,
              page.slug,
              page.content_md,
              page.content_html,
              JSON.stringify(asToc(page.toc)),
              page.access_level,
              page.sort_order,
              actorId,
            ],
          );
          const pageId = pageInsert.rows[0]!.id;
          await syncMediaLinks(db, { pageId }, page.content_html);
          await snapshotPageRevision(db, pageId, actorId, "new");
        }
      }
    }
    await logAudit(c, "content", "content.technology_duplicated", "technology", newId, { sourceId });
  });
  return c.json({ ok: true, id: newId, type: "technology" }, 201);
});

adminContentRoutes.get("/pages/:id/revisions", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const exists = await db.query(`SELECT 1 FROM infoboule.pages WHERE id = $1`, [id]);
  if ((exists.rowCount ?? 0) === 0) throw notFound("Page introuvable.");
  return c.json({ revisions: await listRevisions(db, "page", id, 50) });
});

adminContentRoutes.get("/articles/:id/revisions", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const exists = await db.query(`SELECT 1 FROM infoboule.articles WHERE id = $1`, [id]);
  if ((exists.rowCount ?? 0) === 0) throw notFound("Article introuvable.");
  return c.json({ revisions: await listRevisions(db, "article", id, 50) });
});

adminContentRoutes.get("/pages/:id/revisions/:revisionId", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const revisionId = assertUuid(c.req.param("revisionId"));
  const revision = await getRevision(db, "page", id, revisionId);
  if (!revision) throw new ApiError(404, "revision_not_found", "Version introuvable.");
  return c.json({ revision });
});

adminContentRoutes.get("/articles/:id/revisions/:revisionId", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const revisionId = assertUuid(c.req.param("revisionId"));
  const revision = await getRevision(db, "article", id, revisionId);
  if (!revision) throw new ApiError(404, "revision_not_found", "Version introuvable.");
  return c.json({ revision });
});

adminContentRoutes.post("/pages/:id/revisions/:revisionId/restore", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const revisionId = assertUuid(c.req.param("revisionId"));
  const revision = await getRevision(db, "page", id, revisionId);
  if (!revision) throw new ApiError(404, "revision_not_found", "Version introuvable.");
  if (!revision.chapterId) {
    throw new ApiError(409, "revision_unavailable", "Cette version ne référence plus de chapitre valide.");
  }
  const chapter = await db.query(`SELECT 1 FROM infoboule.chapters WHERE id = $1`, [revision.chapterId]);
  if ((chapter.rowCount ?? 0) === 0) {
    throw new ApiError(409, "revision_unavailable", "Le chapitre de cette version n'existe plus.");
  }
  const rendered = renderMarkdown(revision.contentMd);
  const actorId = c.get("user")?.id ?? null;
  await withTransaction(db, async () => {
    try {
      await db.query(
        `UPDATE infoboule.pages
            SET chapter_id = $2, title = $3, slug = $4, content_md = $5, content_html = $6,
                toc = $7::jsonb, access_level = $8, status = $9,
                published_at = CASE WHEN $9 = 'published' THEN COALESCE(published_at, now()) ELSE NULL END,
                scheduled_at = NULL, sort_order = $10, updated_by = $11
          WHERE id = $1`,
        [
          id,
          revision.chapterId,
          revision.title,
          revision.slug,
          revision.contentMd,
          rendered.html,
          JSON.stringify(rendered.toc),
          revision.accessLevel,
          revision.status,
          revision.sortOrder,
          actorId,
        ],
      );
    } catch (error) {
      handleUnique(error, {
        pages_chapter_slug_key: ["slug_taken", "Ce slug est déjà utilisé dans ce chapitre."],
      });
    }
    await syncMediaLinks(db, { pageId: id }, rendered.html);
    await snapshotPageRevision(db, id, actorId, "new");
    await logAudit(c, "content", "content.page_restored", "page", id, { revisionId });
  });
  return c.json({ page: await loadAdminPage(db, id) });
});

adminContentRoutes.post("/articles/:id/revisions/:revisionId/restore", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const revisionId = assertUuid(c.req.param("revisionId"));
  const revision = await getRevision(db, "article", id, revisionId);
  if (!revision) throw new ApiError(404, "revision_not_found", "Version introuvable.");
  const rendered = renderMarkdown(revision.contentMd);
  const actorId = c.get("user")?.id ?? null;
  await withTransaction(db, async () => {
    try {
      await db.query(
        `UPDATE infoboule.articles
            SET title = $2, slug = $3, excerpt = $4, content_md = $5, content_html = $6,
                toc = $7::jsonb, access_level = $8, status = $9,
                published_at = CASE WHEN $9 = 'published' THEN COALESCE(published_at, now()) ELSE NULL END,
                scheduled_at = NULL, updated_by = $10
          WHERE id = $1`,
        [
          id,
          revision.title,
          revision.slug,
          revision.excerpt,
          revision.contentMd,
          rendered.html,
          JSON.stringify(rendered.toc),
          revision.accessLevel,
          revision.status,
          actorId,
        ],
      );
    } catch (error) {
      handleUnique(error, {
        articles_slug_key: ["slug_taken", "Ce slug est déjà utilisé pour un article."],
      });
    }
    await replaceArticleTerms(db, "article_categories", "category_id", "categories", id, revision.categoryIds);
    await replaceArticleTerms(db, "article_tags", "tag_id", "tags", id, revision.tagIds);
    await syncMediaLinks(db, { articleId: id }, rendered.html);
    await snapshotArticleRevision(db, id, actorId, "new");
    await logAudit(c, "content", "content.article_restored", "article", id, { revisionId });
  });
  return c.json({ article: await loadAdminArticle(db, id) });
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
