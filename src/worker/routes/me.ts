import { Hono } from "hono";
import type { Client } from "pg";
import { z } from "zod";
import {
  FAVORITE_FOLDER_NAME_MAX,
  FAVORITE_TYPES,
  READING_CODE_SIZES,
  READING_FONT_SIZES,
  READING_LINE_HEIGHTS,
  READING_MEASURES,
  READING_SPACINGS,
  type AccessLevel,
} from "../../shared/constants";
import { ACCENT_HEX_PATTERN, deriveAccent } from "../../shared/accent";
import type {
  DashboardPayload,
  FavoriteFolder,
  NotificationItem,
  UserPreferences,
} from "../../shared/types";
import type { AppEnv, AuthUser } from "../types";
import { withTransaction } from "../db/client";
import { requireAuth } from "../middleware";
import { assertAccess, canAccess } from "../lib/access";
import { loadCommentTarget } from "../lib/content";
import { ApiError, notFound } from "../lib/errors";
import { touchReadingHistory } from "../lib/history";
import {
  loadPreferences,
  normalizeAccentColor,
  normalizeDashboard,
  normalizeReading,
} from "../lib/preferences";
import {
  listFavorites,
  listFolders,
  listHistory,
} from "../lib/personal";
import { listUserDocProgress } from "../lib/progress";
import { assertUuid, parseBody, pgError } from "../lib/validation";

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

function parsePagination(pageRaw: string | undefined, sizeRaw: string | undefined, defaultSize = 30) {
  const page = Number.parseInt(pageRaw ?? "1", 10);
  const pageSize = Number.parseInt(sizeRaw ?? String(defaultSize), 10);
  return {
    page: Number.isFinite(page) && page > 0 ? Math.min(page, 10000) : 1,
    pageSize:
      Number.isFinite(pageSize) && pageSize > 0 ? Math.min(pageSize, 100) : defaultSize,
  };
}

function parseTypeFilter(value: string | undefined): (typeof FAVORITE_TYPES)[number] | "" {
  if (!value) return "";
  if ((FAVORITE_TYPES as readonly string[]).includes(value)) {
    return value as (typeof FAVORITE_TYPES)[number];
  }
  throw new ApiError(400, "validation_error", "Type de contenu invalide.");
}

const folderNameSchema = z
  .string()
  .trim()
  .min(1, "Le nom du dossier ne peut pas être vide.")
  .max(FAVORITE_FOLDER_NAME_MAX, `Le nom du dossier ne doit pas dépasser ${FAVORITE_FOLDER_NAME_MAX} caractères.`)
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "Le nom du dossier contient des caractères interdits.");

async function loadFavoriteResource(
  db: Client,
  user: AuthUser,
  resourceType: (typeof FAVORITE_TYPES)[number],
  resourceId: string,
): Promise<{ title: string; url: string; accessLevel: AccessLevel }> {
  if (resourceType === "documentation") {
    const { rows } = await db.query<{
      title: string;
      status: string;
      access_level: AccessLevel;
      tech_slug: string;
      doc_slug: string;
    }>(
      `SELECT d.title, d.status, d.access_level, t.slug::text AS tech_slug, d.slug::text AS doc_slug
         FROM infoboule.documentations d
         JOIN infoboule.technologies t ON t.id = d.technology_id
        WHERE d.id = $1`,
      [resourceId],
    );
    const row = rows[0];
    if (!row || row.status !== "published") throw notFound("Documentation introuvable.");
    assertAccess(user, row.access_level);
    return {
      title: row.title,
      url: `/docs/${row.tech_slug}/${row.doc_slug}`,
      accessLevel: row.access_level,
    };
  }
  if (resourceType === "page") {
    const { rows } = await db.query<{
      title: string;
      status: string;
      doc_status: string;
      access_level: AccessLevel;
      tech_slug: string;
      doc_slug: string;
      chapter_slug: string;
      page_slug: string;
    }>(
      `SELECT p.title, p.status, d.status AS doc_status, p.access_level,
              t.slug::text AS tech_slug, d.slug::text AS doc_slug,
              c.slug::text AS chapter_slug, p.slug::text AS page_slug
         FROM infoboule.pages p
         JOIN infoboule.chapters c ON c.id = p.chapter_id
         JOIN infoboule.documentations d ON d.id = c.documentation_id
         JOIN infoboule.technologies t ON t.id = d.technology_id
        WHERE p.id = $1`,
      [resourceId],
    );
    const row = rows[0];
    if (!row || row.status !== "published" || row.doc_status !== "published") {
      throw notFound("Page introuvable.");
    }
    assertAccess(user, row.access_level);
    return {
      title: row.title,
      url: `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.page_slug}`,
      accessLevel: row.access_level,
    };
  }
  const { rows } = await db.query<{
    title: string;
    status: string;
    access_level: AccessLevel;
    slug: string;
  }>(
    `SELECT title, status, access_level, slug::text AS slug FROM infoboule.articles WHERE id = $1`,
    [resourceId],
  );
  const row = rows[0];
  if (!row || row.status !== "published") throw notFound("Article introuvable.");
  assertAccess(user, row.access_level);
  return { title: row.title, url: `/articles/${row.slug}`, accessLevel: row.access_level };
}

async function assertOwnFolder(db: Client, userId: string, folderId: string): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM infoboule.favorite_folders WHERE id = $1 AND user_id = $2`,
    [folderId, userId],
  );
  if (!rows[0]) throw notFound("Dossier introuvable.");
}

async function unreadCount(db: Client, userId: string): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM infoboule.notifications WHERE user_id = $1 AND read_at IS NULL`,
    [userId],
  );
  return rows[0]?.count ?? 0;
}

async function loadResumeItems(
  db: Client,
  user: AuthUser,
): Promise<DashboardPayload["resume"]> {
  const { rows } = await db.query<{
    resource_type: "page" | "article";
    resource_id: string;
    progress: string | number | null;
    last_read_at: Date;
    page_title: string | null;
    page_access: AccessLevel | null;
    page_status: string | null;
    doc_status: string | null;
    tech_name: string | null;
    tech_slug: string | null;
    doc_title: string | null;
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
            d.status AS doc_status, t.name::text AS tech_name, t.slug::text AS tech_slug,
            d.title AS doc_title, d.slug::text AS doc_slug,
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
      LIMIT 12`,
    [user.id],
  );
  const items: DashboardPayload["resume"] = [];
  for (const row of rows) {
    if (items.length >= 5) break;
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
      items.push({
        resourceType: "page",
        resourceId: row.resource_id,
        title: row.page_title,
        url: `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.page_slug}`,
        context: row.tech_name && row.doc_title ? `${row.tech_name} · ${row.doc_title}` : "Documentation",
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
      items.push({
        resourceType: "article",
        resourceId: row.resource_id,
        title: row.article_title,
        url: `/articles/${row.article_slug}`,
        context: "Article",
        progress: row.progress === null ? null : Number(row.progress),
        lastReadAt: new Date(row.last_read_at).toISOString(),
      });
    }
  }
  return items;
}

export const meRoutes = new Hono<AppEnv>();

// --- Préférences (lecture, dashboard, accent) ----------------------------
meRoutes.get("/me/preferences", requireAuth, async (c) => {
  const preferences = await loadPreferences(c.get("db"), c.get("user")!.id);
  return c.json({ preferences });
});

const readingPatchSchema = z
  .object({
    fontSize: z.enum(READING_FONT_SIZES).optional(),
    lineHeight: z.enum(READING_LINE_HEIGHTS).optional(),
    spacing: z.enum(READING_SPACINGS).optional(),
    measure: z.enum(READING_MEASURES).optional(),
    codeWrap: z.boolean().optional(),
    codeSize: z.enum(READING_CODE_SIZES).optional(),
  })
  .strict();

async function savePreferences(
  db: Client,
  userId: string,
  preferences: UserPreferences,
): Promise<void> {
  await db.query(
    `INSERT INTO infoboule.user_preferences (user_id, reading, dashboard, accent_color)
     VALUES ($1::uuid, $2::jsonb, $3::jsonb, $4)
     ON CONFLICT (user_id)
     DO UPDATE SET reading = EXCLUDED.reading, dashboard = EXCLUDED.dashboard,
                   accent_color = EXCLUDED.accent_color`,
    [
      userId,
      JSON.stringify(preferences.reading),
      JSON.stringify(preferences.dashboard),
      preferences.accentColor,
    ],
  );
}

meRoutes.patch("/me/preferences", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(
    c,
    z.object({
      reading: readingPatchSchema.optional(),
      dashboard: z
        .object({
          widgets: z.array(z.object({ id: z.string(), visible: z.boolean() })).max(50),
        })
        .optional(),
      accentColor: z.string().trim().nullable().optional(),
    }),
  );
  const current = await loadPreferences(db, user.id);
  const next: UserPreferences = {
    reading: body.reading === undefined ? current.reading : normalizeReading({ ...current.reading, ...body.reading }),
    dashboard:
      body.dashboard === undefined ? current.dashboard : normalizeDashboard(body.dashboard),
    accentColor: current.accentColor,
  };
  if (body.accentColor !== undefined) {
    if (body.accentColor === null) {
      next.accentColor = null;
    } else {
      if (!ACCENT_HEX_PATTERN.test(body.accentColor)) {
        throw new ApiError(400, "invalid_accent", "Couleur invalide : format attendu #RRGGBB.");
      }
      if (!deriveAccent(body.accentColor)) {
        throw new ApiError(
          400,
          "accent_contrast",
          "Cette couleur ne garantit pas un contraste suffisant (WCAG AA) en thème clair et sombre.",
        );
      }
      next.accentColor = normalizeAccentColor(body.accentColor);
    }
  }
  await savePreferences(db, user.id, next);
  return c.json({ preferences: next });
});

meRoutes.patch("/me/preferences/dashboard", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(
    c,
    z.object({
      widgets: z.array(z.object({ id: z.string(), visible: z.boolean() })).max(50),
    }),
  );
  const current = await loadPreferences(db, user.id);
  const next: UserPreferences = {
    ...current,
    dashboard: normalizeDashboard({ widgets: body.widgets }),
  };
  await savePreferences(db, user.id, next);
  return c.json({ dashboard: next.dashboard, preferences: next });
});

// --- Dashboard personnalisable --------------------------------------------
meRoutes.get("/me/dashboard", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const preferences = await loadPreferences(db, user.id);
  const [resume, docProgress, articleHistory, favorites, history, favoriteCount] = await Promise.all([
    loadResumeItems(db, user),
    listUserDocProgress(db, user),
    listHistory(db, user, { type: "article", limit: 6 }),
    listFavorites(db, user, { limit: 6 }),
    listHistory(db, user, { limit: 8 }),
    db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM infoboule.favorites WHERE user_id = $1`,
      [user.id],
    ),
  ]);
  const payload: DashboardPayload = {
    preferences: preferences.dashboard,
    resume,
    recentDocuments: docProgress.slice(0, 5),
    recentArticles: articleHistory.items.map((item) => ({
      resourceType: "article" as const,
      resourceId: item.resourceId,
      title: item.title,
      url: item.url,
      context: item.context,
      lastViewedAt: item.lastViewedAt,
    })),
    favorites,
    favoriteTotal: favoriteCount.rows[0]?.count ?? 0,
    progress: docProgress.slice(0, 5),
    activity: history.items,
  };
  return c.json(payload);
});

// --- Favoris --------------------------------------------------------------
meRoutes.get("/me/favorites", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const folderModeRaw = c.req.query("folderMode") ?? "all";
  if (!["all", "none", "folder"].includes(folderModeRaw)) {
    throw new ApiError(400, "validation_error", "Mode de dossier invalide.");
  }
  const folderMode = folderModeRaw as "all" | "none" | "folder";
  const folderIdRaw = c.req.query("folderId");
  const folderId = folderMode === "folder" ? assertUuid(folderIdRaw ?? "") : null;
  const type = parseTypeFilter(c.req.query("type"));
  const [favorites, folders] = await Promise.all([
    listFavorites(db, user, { folderMode, folderId, type }),
    listFolders(db, user.id),
  ]);
  return c.json({ favorites, folders });
});

meRoutes.get("/me/favorite-folders", requireAuth, async (c) => {
  const folders = await listFolders(c.get("db"), c.get("user")!.id);
  return c.json({ folders });
});

meRoutes.post("/me/favorite-folders", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(c, z.object({ name: folderNameSchema }));
  try {
    const { rows } = await db.query<{ id: string; name: string; created_at: Date }>(
      `INSERT INTO infoboule.favorite_folders (user_id, name) VALUES ($1, $2)
       RETURNING id, name, created_at`,
      [user.id, body.name.trim()],
    );
    const row = rows[0]!;
    const folder: FavoriteFolder = {
      id: row.id,
      name: row.name,
      favoriteCount: 0,
      createdAt: iso(row.created_at),
    };
    return c.json({ ok: true, folder }, 201);
  } catch (error) {
    if (pgError(error).code === "23505") {
      throw new ApiError(409, "folder_name_taken", "Un dossier porte déjà ce nom.");
    }
    throw error;
  }
});

meRoutes.patch("/me/favorite-folders/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, z.object({ name: folderNameSchema }));
  try {
    const result = await db.query(
      `UPDATE infoboule.favorite_folders SET name = $3 WHERE id = $1 AND user_id = $2`,
      [id, user.id, body.name.trim()],
    );
    if ((result.rowCount ?? 0) === 0) throw notFound("Dossier introuvable.");
  } catch (error) {
    if (pgError(error).code === "23505") {
      throw new ApiError(409, "folder_name_taken", "Un dossier porte déjà ce nom.");
    }
    throw error;
  }
  return c.json({ ok: true });
});

meRoutes.delete("/me/favorite-folders/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const result = await db.query(
    `DELETE FROM infoboule.favorite_folders WHERE id = $1 AND user_id = $2`,
    [id, user.id],
  );
  if ((result.rowCount ?? 0) === 0) throw notFound("Dossier introuvable.");
  return c.json({ ok: true });
});

meRoutes.post("/me/favorites", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(
    c,
    z.object({
      resourceType: z.enum(FAVORITE_TYPES),
      resourceId: z.string(),
      folderId: z.string().nullable().optional(),
    }),
  );
  const resourceId = assertUuid(body.resourceId);
  await loadFavoriteResource(db, user, body.resourceType, resourceId);
  let folderId: string | null = null;
  if (body.folderId) {
    folderId = assertUuid(body.folderId);
    await assertOwnFolder(db, user.id, folderId);
  }
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.favorites (user_id, resource_type, resource_id, folder_id)
       VALUES ($1::uuid, $2::text, $3::uuid, $4::uuid)
       ON CONFLICT (user_id, resource_type, resource_id)
       DO UPDATE SET folder_id = CASE
         WHEN $4::uuid IS NULL THEN infoboule.favorites.folder_id
         ELSE EXCLUDED.folder_id
       END
       RETURNING id`,
      [user.id, body.resourceType, resourceId, folderId],
    );
    return c.json({ ok: true, favoriteId: rows[0]!.id }, 201);
  } catch (error) {
    if (pgError(error).code === "23503") throw notFound("Dossier introuvable.");
    throw error;
  }
});

meRoutes.patch("/me/favorites/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, z.object({ folderId: z.string().nullable() }));
  let folderId: string | null = null;
  if (body.folderId) {
    folderId = assertUuid(body.folderId);
    await assertOwnFolder(db, user.id, folderId);
  }
  try {
    const result = await db.query(
      `UPDATE infoboule.favorites SET folder_id = $3 WHERE id = $1 AND user_id = $2`,
      [id, user.id, folderId],
    );
    if ((result.rowCount ?? 0) === 0) throw notFound("Favori introuvable.");
  } catch (error) {
    if (pgError(error).code === "23503") throw notFound("Dossier introuvable.");
    throw error;
  }
  return c.json({ ok: true, favoriteId: id, folderId });
});

meRoutes.delete("/me/favorites/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const result = await db.query(
    `DELETE FROM infoboule.favorites WHERE id = $1 AND user_id = $2`,
    [id, user.id],
  );
  if ((result.rowCount ?? 0) === 0) throw notFound("Favori introuvable.");
  return c.json({ ok: true });
});

// --- Progression (validation explicite) -----------------------------------
meRoutes.post("/me/progress/complete", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(
    c,
    z.object({
      resourceType: z.enum(["page", "article"]),
      resourceId: z.string(),
      completed: z.boolean(),
    }),
  );
  const resourceId = assertUuid(body.resourceId);
  const target = await loadCommentTarget(db, user, body.resourceType, resourceId);
  if (!target.published) throw notFound("Contenu introuvable.");
  await withTransaction(db, async () => {
    await db.query(
      `INSERT INTO infoboule.reading_progress (user_id, resource_type, resource_id, last_read_at, completed_at)
       VALUES ($1::uuid, $2::text, $3::uuid, now(), CASE WHEN $4::boolean THEN now() ELSE NULL END)
       ON CONFLICT (user_id, resource_type, resource_id)
       DO UPDATE SET last_read_at = now(),
         completed_at = CASE WHEN $4::boolean THEN COALESCE(infoboule.reading_progress.completed_at, now()) ELSE NULL END`,
      [user.id, body.resourceType, resourceId, body.completed],
    );
    await touchReadingHistory(db, user.id, body.resourceType, resourceId);
  });
  return c.json({ ok: true, completed: body.completed, url: target.urlPath });
});

// --- Historique de lecture ------------------------------------------------
meRoutes.get("/me/history", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const { page, pageSize } = parsePagination(c.req.query("page"), c.req.query("pageSize"));
  const type = parseTypeFilter(c.req.query("type"));
  const payload = await listHistory(db, user, { page, pageSize, type });
  return c.json(payload);
});

meRoutes.delete("/me/history/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const result = await db.query(
    `DELETE FROM infoboule.reading_history WHERE id = $1 AND user_id = $2`,
    [id, user.id],
  );
  if ((result.rowCount ?? 0) === 0) throw notFound("Entrée d'historique introuvable.");
  return c.json({ ok: true });
});

meRoutes.delete("/me/history", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const result = await db.query(`DELETE FROM infoboule.reading_history WHERE user_id = $1`, [user.id]);
  return c.json({ ok: true, cleared: result.rowCount ?? 0 });
});

// --- Notifications internes -----------------------------------------------
meRoutes.get("/me/notifications", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const { page, pageSize } = parsePagination(c.req.query("page"), c.req.query("pageSize"), 20);
  const unreadOnly = c.req.query("unread") === "1";
  const offset = (page - 1) * pageSize;
  const [countResult, unread, listResult] = await Promise.all([
    db.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM infoboule.notifications
        WHERE user_id = $1 AND ($2::boolean = false OR read_at IS NULL)`,
      [user.id, unreadOnly],
    ),
    unreadCount(db, user.id),
    db.query<{
      id: string;
      type: NotificationItem["type"];
      title: string;
      body: string | null;
      url: string;
      read_at: Date | string | null;
      created_at: Date | string;
      actor_display_name: string | null;
    }>(
      `SELECT n.id, n.type, n.title, n.body, n.url, n.read_at, n.created_at,
              u.display_name::text AS actor_display_name
         FROM infoboule.notifications n
         LEFT JOIN infoboule.users u ON u.id = n.actor_user_id
        WHERE n.user_id = $1 AND ($2::boolean = false OR n.read_at IS NULL)
        ORDER BY n.created_at DESC
        LIMIT $3::int OFFSET $4::int`,
      [user.id, unreadOnly, pageSize, offset],
    ),
  ]);
  return c.json({
    notifications: listResult.rows.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body,
      url: row.url,
      readAt: row.read_at ? iso(row.read_at) : null,
      createdAt: iso(row.created_at),
      actorDisplayName: row.actor_display_name,
    })),
    unreadCount: unread,
    total: countResult.rows[0]?.total ?? 0,
    page,
    pageSize,
  });
});

meRoutes.get("/me/notifications/unread-count", requireAuth, async (c) => {
  const user = c.get("user")!;
  return c.json({ unreadCount: await unreadCount(c.get("db"), user.id) });
});

meRoutes.post("/me/notifications/read-all", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  await db.query(
    `UPDATE infoboule.notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`,
    [user.id],
  );
  return c.json({ ok: true, unreadCount: 0 });
});

meRoutes.post("/me/notifications/:id/read", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const result = await db.query(
    `UPDATE infoboule.notifications SET read_at = COALESCE(read_at, now())
      WHERE id = $1 AND user_id = $2`,
    [id, user.id],
  );
  if ((result.rowCount ?? 0) === 0) throw notFound("Notification introuvable.");
  return c.json({ ok: true, unreadCount: await unreadCount(db, user.id) });
});

meRoutes.delete("/me/notifications", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const result = await db.query(`DELETE FROM infoboule.notifications WHERE user_id = $1`, [user.id]);
  return c.json({ ok: true, cleared: result.rowCount ?? 0, unreadCount: 0 });
});

meRoutes.delete("/me/notifications/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const result = await db.query(
    `DELETE FROM infoboule.notifications WHERE id = $1 AND user_id = $2`,
    [id, user.id],
  );
  if ((result.rowCount ?? 0) === 0) throw notFound("Notification introuvable.");
  return c.json({ ok: true, unreadCount: await unreadCount(db, user.id) });
});
