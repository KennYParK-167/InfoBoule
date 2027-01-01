import type { Client } from "pg";
import type { AccessLevel } from "../../shared/constants";
import type { AuthUser } from "../types";
import { ApiError } from "./errors";
import { assertAccess } from "./access";

export interface CommentTargetInfo {
  id: string;
  title: string;
  accessLevel: AccessLevel;
  published: boolean;
  urlPath: string;
}

/** Charge la cible d'un commentaire et vérifie les droits d'accès (404 / 401 / 403). */
export async function loadCommentTarget(
  client: Client,
  user: AuthUser | null,
  targetType: "page" | "article",
  targetId: string,
): Promise<CommentTargetInfo> {
  if (targetType === "page") {
    const { rows } = await client.query<{
      id: string;
      title: string;
      access_level: AccessLevel;
      status: string;
      doc_status: string;
      tech_slug: string;
      doc_slug: string;
      chapter_slug: string;
      page_slug: string;
    }>(
      `SELECT p.id, p.title, p.access_level, p.status, d.status AS doc_status,
              t.slug::text AS tech_slug, d.slug::text AS doc_slug,
              c.slug::text AS chapter_slug, p.slug::text AS page_slug
         FROM infoboule.pages p
         JOIN infoboule.chapters c ON c.id = p.chapter_id
         JOIN infoboule.documentations d ON d.id = c.documentation_id
         JOIN infoboule.technologies t ON t.id = d.technology_id
        WHERE p.id = $1`,
      [targetId],
    );
    const row = rows[0];
    if (!row) throw new ApiError(404, "not_found", "Contenu introuvable.");
    const published = row.status === "published" && row.doc_status === "published";
    if (!published && user?.role !== "admin") {
      throw new ApiError(404, "not_found", "Contenu introuvable.");
    }
    assertAccess(user, row.access_level);
    return {
      id: row.id,
      title: row.title,
      accessLevel: row.access_level,
      published,
      urlPath: `/docs/${row.tech_slug}/${row.doc_slug}/${row.chapter_slug}/${row.page_slug}`,
    };
  }

  const { rows } = await client.query<{
    id: string;
    title: string;
    access_level: AccessLevel;
    status: string;
    slug: string;
  }>(`SELECT id, title, access_level, status, slug::text AS slug FROM infoboule.articles WHERE id = $1`, [
    targetId,
  ]);
  const row = rows[0];
  if (!row) throw new ApiError(404, "not_found", "Contenu introuvable.");
  const published = row.status === "published";
  if (!published && user?.role !== "admin") {
    throw new ApiError(404, "not_found", "Contenu introuvable.");
  }
  assertAccess(user, row.access_level);
  return {
    id: row.id,
    title: row.title,
    accessLevel: row.access_level,
    published,
    urlPath: `/articles/${row.slug}`,
  };
}

/** Enregistre la dernière lecture sans écraser la progression déjà connue. */
export async function touchReadingProgress(
  client: Client,
  userId: string,
  resourceType: "page" | "article",
  resourceId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO infoboule.reading_progress (user_id, resource_type, resource_id, last_read_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id, resource_type, resource_id)
     DO UPDATE SET last_read_at = now()`,
    [userId, resourceType, resourceId],
  );
}
