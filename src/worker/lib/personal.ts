import type { Client } from "pg";
import type { AccessLevel, FavoriteType } from "../../shared/constants";
import type { FavoriteFolder, FavoriteItem, HistoryItem } from "../../shared/types";
import type { AuthUser } from "../types";
import { canAccess } from "./access";

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

// --- Favoris --------------------------------------------------------------
interface FavoriteRow {
  id: string;
  resource_type: FavoriteType;
  resource_id: string;
  folder_id: string | null;
  created_at: Date | string;
  title: string;
  tech_slug: string | null;
  doc_slug: string | null;
  chapter_slug: string | null;
  item_slug: string | null;
  access_level: AccessLevel;
  context: string;
}

const FAVORITE_FROM = `
  FROM infoboule.favorites f
  LEFT JOIN infoboule.documentations d ON f.resource_type = 'documentation' AND d.id = f.resource_id
  LEFT JOIN infoboule.technologies td ON td.id = d.technology_id
  LEFT JOIN infoboule.pages p ON f.resource_type = 'page' AND p.id = f.resource_id
  LEFT JOIN infoboule.chapters c ON c.id = p.chapter_id
  LEFT JOIN infoboule.documentations dp ON dp.id = c.documentation_id
  LEFT JOIN infoboule.technologies tp ON tp.id = dp.technology_id
  LEFT JOIN infoboule.articles a ON f.resource_type = 'article' AND a.id = f.resource_id
`;

const FAVORITE_AVAILABLE = `
  (
    (f.resource_type = 'documentation' AND d.id IS NOT NULL AND d.status = 'published')
    OR (f.resource_type = 'page' AND p.id IS NOT NULL AND p.status = 'published' AND dp.status = 'published')
    OR (f.resource_type = 'article' AND a.id IS NOT NULL AND a.status = 'published')
  )
`;

const FAVORITE_SELECT = `
  SELECT f.id, f.resource_type, f.resource_id, f.folder_id, f.created_at,
         COALESCE(d.title, p.title, a.title) AS title,
         CASE f.resource_type
           WHEN 'documentation' THEN td.slug::text
           WHEN 'page' THEN tp.slug::text
           ELSE NULL
         END AS tech_slug,
         CASE f.resource_type
           WHEN 'documentation' THEN d.slug::text
           WHEN 'page' THEN dp.slug::text
           ELSE NULL
         END AS doc_slug,
         CASE WHEN f.resource_type = 'page' THEN c.slug::text ELSE NULL END AS chapter_slug,
         CASE f.resource_type
           WHEN 'page' THEN p.slug::text
           WHEN 'article' THEN a.slug::text
           ELSE NULL
         END AS item_slug,
         COALESCE(d.access_level, p.access_level, a.access_level) AS access_level,
         CASE f.resource_type
           WHEN 'documentation' THEN td.name::text
           WHEN 'page' THEN tp.name::text || ' · ' || dp.title
           ELSE 'Article'
         END AS context
  ${FAVORITE_FROM}
`;

function mapFavorite(row: FavoriteRow, user: AuthUser | null): FavoriteItem {
  let url = "/";
  if (row.resource_type === "documentation") {
    url = `/docs/${row.tech_slug}/${row.doc_slug}`;
  } else if (row.resource_type === "page") {
    url = `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.item_slug}`;
  } else {
    url = `/articles/${row.item_slug}`;
  }
  return {
    id: row.id,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    folderId: row.folder_id,
    createdAt: iso(row.created_at),
    title: row.title,
    url,
    context: row.context,
    accessLevel: row.access_level,
    accessible: canAccess(user, row.access_level),
    available: true,
  };
}

export async function listFavorites(
  client: Client,
  user: AuthUser,
  options: { folderMode?: "all" | "none" | "folder"; folderId?: string | null; type?: FavoriteType | ""; limit?: number } = {},
): Promise<FavoriteItem[]> {
  const folderMode = options.folderMode ?? "all";
  const folderId = folderMode === "folder" ? options.folderId ?? null : null;
  const type = options.type ?? "";
  const limit = Math.min(500, Math.max(1, options.limit ?? 500));
  const { rows } = await client.query<FavoriteRow>(
    `${FAVORITE_SELECT}
     WHERE f.user_id = $1::uuid
       AND ${FAVORITE_AVAILABLE}
       AND ($2::text = 'all'
            OR ($2::text = 'none' AND f.folder_id IS NULL)
            OR ($2::text = 'folder' AND f.folder_id = $3::uuid))
       AND ($4::text = '' OR f.resource_type = $4::text)
     ORDER BY f.created_at DESC
     LIMIT $5::int`,
    [user.id, folderMode, folderId, type, limit],
  );
  return rows.map((row) => mapFavorite(row, user));
}

export async function listFolders(client: Client, userId: string): Promise<FavoriteFolder[]> {
  const { rows } = await client.query<{
    id: string;
    name: string;
    created_at: Date | string;
    favorite_count: number;
  }>(
    `SELECT ff.id, ff.name, ff.created_at,
            (SELECT count(*)::int FROM infoboule.favorites f WHERE f.folder_id = ff.id) AS favorite_count
       FROM infoboule.favorite_folders ff
      WHERE ff.user_id = $1::uuid
      ORDER BY lower(ff.name), ff.created_at`,
    [userId],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    favoriteCount: row.favorite_count,
    createdAt: iso(row.created_at),
  }));
}

export async function getFavoriteId(
  client: Client,
  userId: string,
  resourceType: FavoriteType,
  resourceId: string,
): Promise<string | null> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM infoboule.favorites WHERE user_id = $1::uuid AND resource_type = $2::text AND resource_id = $3::uuid`,
    [userId, resourceType, resourceId],
  );
  return rows[0]?.id ?? null;
}

export async function getCompleted(
  client: Client,
  userId: string,
  resourceType: "page" | "article",
  resourceId: string,
): Promise<boolean> {
  const { rows } = await client.query<{ completed: boolean }>(
    `SELECT (completed_at IS NOT NULL) AS completed
       FROM infoboule.reading_progress
      WHERE user_id = $1::uuid AND resource_type = $2::text AND resource_id = $3::uuid`,
    [userId, resourceType, resourceId],
  );
  return Boolean(rows[0]?.completed);
}

// --- Historique -----------------------------------------------------------
interface HistoryRow {
  id: string;
  resource_type: FavoriteType;
  resource_id: string;
  last_viewed_at: Date | string;
  title: string;
  tech_slug: string | null;
  doc_slug: string | null;
  chapter_slug: string | null;
  item_slug: string | null;
  access_level: AccessLevel;
  context: string;
  completed: boolean;
}

const HISTORY_FROM = `
  FROM infoboule.reading_history h
  LEFT JOIN infoboule.documentations d ON h.resource_type = 'documentation' AND d.id = h.resource_id
  LEFT JOIN infoboule.technologies td ON td.id = d.technology_id
  LEFT JOIN infoboule.pages p ON h.resource_type = 'page' AND p.id = h.resource_id
  LEFT JOIN infoboule.chapters c ON c.id = p.chapter_id
  LEFT JOIN infoboule.documentations dp ON dp.id = c.documentation_id
  LEFT JOIN infoboule.technologies tp ON tp.id = dp.technology_id
  LEFT JOIN infoboule.articles a ON h.resource_type = 'article' AND a.id = h.resource_id
  LEFT JOIN infoboule.reading_progress rp
    ON rp.user_id = h.user_id AND rp.resource_type = h.resource_type AND rp.resource_id = h.resource_id
`;

const HISTORY_AVAILABLE = `
  (
    (h.resource_type = 'documentation' AND d.id IS NOT NULL AND d.status = 'published')
    OR (h.resource_type = 'page' AND p.id IS NOT NULL AND p.status = 'published' AND dp.status = 'published')
    OR (h.resource_type = 'article' AND a.id IS NOT NULL AND a.status = 'published')
  )
`;

const HISTORY_SELECT = `
  SELECT h.id, h.resource_type, h.resource_id, h.last_viewed_at,
         COALESCE(d.title, p.title, a.title) AS title,
         CASE h.resource_type
           WHEN 'documentation' THEN td.slug::text
           WHEN 'page' THEN tp.slug::text
           ELSE NULL
         END AS tech_slug,
         CASE h.resource_type
           WHEN 'documentation' THEN d.slug::text
           WHEN 'page' THEN dp.slug::text
           ELSE NULL
         END AS doc_slug,
         CASE WHEN h.resource_type = 'page' THEN c.slug::text ELSE NULL END AS chapter_slug,
         CASE h.resource_type
           WHEN 'page' THEN p.slug::text
           WHEN 'article' THEN a.slug::text
           ELSE NULL
         END AS item_slug,
         COALESCE(d.access_level, p.access_level, a.access_level) AS access_level,
         CASE h.resource_type
           WHEN 'documentation' THEN td.name::text
           WHEN 'page' THEN tp.name::text || ' · ' || dp.title
           ELSE 'Article'
         END AS context,
         (rp.completed_at IS NOT NULL) AS completed
  ${HISTORY_FROM}
`;

function mapHistory(row: HistoryRow, user: AuthUser | null): HistoryItem {
  let url = "/";
  if (row.resource_type === "documentation") {
    url = `/docs/${row.tech_slug}/${row.doc_slug}`;
  } else if (row.resource_type === "page") {
    url = `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.item_slug}`;
  } else {
    url = `/articles/${row.item_slug}`;
  }
  return {
    id: row.id,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    title: row.title,
    url,
    context: row.context,
    accessLevel: row.access_level,
    accessible: canAccess(user, row.access_level),
    lastViewedAt: iso(row.last_viewed_at),
    completed: Boolean(row.completed),
  };
}

export async function listHistory(
  client: Client,
  user: AuthUser,
  options: { page?: number; pageSize?: number; type?: FavoriteType | ""; limit?: number } = {},
): Promise<{ items: HistoryItem[]; total: number; page: number; pageSize: number }> {
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 30));
  const page = Math.max(1, options.page ?? 1);
  const type = options.type ?? "";
  const limit = options.limit ?? pageSize;
  const offset = options.limit ? 0 : (page - 1) * pageSize;

  const countResult = await client.query<{ total: number }>(
    `SELECT count(*)::int AS total ${HISTORY_FROM}
      WHERE h.user_id = $1::uuid AND ${HISTORY_AVAILABLE}
        AND ($2::text = '' OR h.resource_type = $2::text)`,
    [user.id, type],
  );
  const { rows } = await client.query<HistoryRow>(
    `${HISTORY_SELECT}
     WHERE h.user_id = $1::uuid AND ${HISTORY_AVAILABLE}
       AND ($2::text = '' OR h.resource_type = $2::text)
     ORDER BY h.last_viewed_at DESC
     LIMIT $3::int OFFSET $4::int`,
    [user.id, type, limit, offset],
  );
  return {
    items: rows.map((row) => mapHistory(row, user)),
    total: countResult.rows[0]?.total ?? 0,
    page,
    pageSize,
  };
}

// --- Nettoyage des références polymorphes --------------------------------
export async function deleteContentReferences(
  client: Client,
  targets: Array<{ type: "documentation" | "page" | "article"; id: string }>,
): Promise<void> {
  for (const target of targets) {
    await client.query(
      `DELETE FROM infoboule.favorites WHERE resource_type = $1::text AND resource_id = $2::uuid`,
      [target.type, target.id],
    );
    await client.query(
      `DELETE FROM infoboule.reading_history WHERE resource_type = $1::text AND resource_id = $2::uuid`,
      [target.type, target.id],
    );
    await client.query(
      `DELETE FROM infoboule.notifications WHERE resource_type = $1::text AND resource_id = $2::uuid`,
      [target.type, target.id],
    );
    if (target.type !== "documentation") {
      await client.query(
        `DELETE FROM infoboule.reading_progress WHERE resource_type = $1::text AND resource_id = $2::uuid`,
        [target.type, target.id],
      );
    }
  }
}
