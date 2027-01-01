import type { Client } from "pg";
import type { AccessLevel } from "../../shared/constants";
import type { ContentRevision } from "../../shared/types";

export interface RevisionSnapshot {
  title: string;
  slug: string;
  excerpt?: string | null;
  contentMd: string;
  accessLevel: AccessLevel;
  status: "draft" | "published";
  sortOrder?: number;
  chapterId?: string | null;
  categoryIds?: string[];
  tagIds?: string[];
  metadata?: Record<string, unknown>;
}

export interface RecordRevisionInput {
  client: Client;
  resourceType: "page" | "article";
  resourceId: string;
  actorId: string | null;
  snapshot: RevisionSnapshot;
  /**
   * "new" : crée systématiquement une nouvelle version (sauvegarde explicite,
   * création, restauration).
   * "coalesce" : met à jour la dernière version du même auteur si elle existe
   * (sauvegarde automatique) pour éviter de multiplier les entrées.
   */
  mode?: "new" | "coalesce";
}

/** Enregistre un instantané de contenu dans l'historique des versions. */
export async function recordRevision(input: RecordRevisionInput): Promise<void> {
  const { client, resourceType, resourceId, actorId, snapshot } = input;
  const mode = input.mode ?? "new";
  const categoryIds = JSON.stringify(snapshot.categoryIds ?? []);
  const tagIds = JSON.stringify(snapshot.tagIds ?? []);
  const metadata = JSON.stringify(snapshot.metadata ?? {});
  const values = [
    snapshot.title,
    snapshot.slug,
    snapshot.excerpt ?? null,
    snapshot.contentMd,
    snapshot.accessLevel,
    snapshot.status,
    snapshot.sortOrder ?? 0,
    snapshot.chapterId ?? null,
    categoryIds,
    tagIds,
    metadata,
  ];
  if (mode === "coalesce") {
    const latest = await client.query<{ id: string; created_by: string | null }>(
      `SELECT id, created_by FROM infoboule.content_revisions
        WHERE resource_type = $1 AND resource_id = $2
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [resourceType, resourceId],
    );
    const row = latest.rows[0];
    if (row && row.created_by === actorId) {
      await client.query(
        `UPDATE infoboule.content_revisions
            SET title = $2, slug = $3, excerpt = $4, content_md = $5, access_level = $6,
                status = $7, sort_order = $8, chapter_id = $9, category_ids = $10::jsonb,
                tag_ids = $11::jsonb, metadata = $12::jsonb, updated_at = now()
          WHERE id = $1`,
        [row.id, ...values],
      );
      return;
    }
  }
  await client.query(
    `INSERT INTO infoboule.content_revisions
       (resource_type, resource_id, title, slug, excerpt, content_md, access_level, status,
        sort_order, chapter_id, category_ids, tag_ids, metadata, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb, $14)`,
    [
      resourceType,
      resourceId,
      snapshot.title,
      snapshot.slug,
      snapshot.excerpt ?? null,
      snapshot.contentMd,
      snapshot.accessLevel,
      snapshot.status,
      snapshot.sortOrder ?? 0,
      snapshot.chapterId ?? null,
      categoryIds,
      tagIds,
      metadata,
      actorId,
    ],
  );
}

interface RevisionRow {
  id: string;
  resource_type: "page" | "article";
  resource_id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  content_md: string;
  access_level: AccessLevel;
  status: "draft" | "published";
  sort_order: number;
  chapter_id: string | null;
  category_ids: unknown;
  tag_ids: unknown;
  author_name: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return [];
}

function mapRevision(row: RevisionRow): ContentRevision {
  return {
    id: row.id,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    title: row.title,
    slug: row.slug,
    excerpt: row.excerpt,
    contentMd: row.content_md,
    accessLevel: row.access_level,
    status: row.status,
    sortOrder: row.sort_order,
    chapterId: row.chapter_id,
    categoryIds: asStringArray(row.category_ids),
    tagIds: asStringArray(row.tag_ids),
    authorName: row.author_name,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : new Date(row.updated_at).toISOString(),
  };
}

const REVISION_COLUMNS = `
  r.id, r.resource_type, r.resource_id, r.title, r.slug::text AS slug, r.excerpt,
  r.content_md, r.access_level, r.status, r.sort_order, r.chapter_id,
  r.category_ids, r.tag_ids, u.username::text AS author_name, r.created_at, r.updated_at
`;

/** Liste les versions d'une page ou d'un article (plus récentes en premier). */
export async function listRevisions(
  client: Client,
  resourceType: "page" | "article",
  resourceId: string,
  limit = 50,
): Promise<ContentRevision[]> {
  const safeLimit = Math.min(100, Math.max(1, limit));
  const { rows } = await client.query<RevisionRow>(
    `SELECT ${REVISION_COLUMNS}
       FROM infoboule.content_revisions r
       LEFT JOIN infoboule.users u ON u.id = r.created_by
      WHERE r.resource_type = $1 AND r.resource_id = $2
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT $3`,
    [resourceType, resourceId, safeLimit],
  );
  return rows.map(mapRevision);
}

/** Récupère une version précise d'une ressource. */
export async function getRevision(
  client: Client,
  resourceType: "page" | "article",
  resourceId: string,
  revisionId: string,
): Promise<ContentRevision | null> {
  const { rows } = await client.query<RevisionRow>(
    `SELECT ${REVISION_COLUMNS}
       FROM infoboule.content_revisions r
       LEFT JOIN infoboule.users u ON u.id = r.created_by
      WHERE r.id = $1 AND r.resource_type = $2 AND r.resource_id = $3`,
    [revisionId, resourceType, resourceId],
  );
  return rows[0] ? mapRevision(rows[0]) : null;
}

/** Supprime toutes les versions associées à des pages ou articles supprimés. */
export async function deleteRevisions(
  client: Client,
  resourceType: "page" | "article",
  resourceIds: string[],
): Promise<void> {
  if (resourceIds.length === 0) return;
  await client.query(
    `DELETE FROM infoboule.content_revisions
      WHERE resource_type = $1 AND resource_id = ANY($2::uuid[])`,
    [resourceType, resourceIds],
  );
}

/** Capture l'état actuel d'une page dans l'historique des versions. */
export async function snapshotPageRevision(
  client: Client,
  pageId: string,
  actorId: string | null,
  mode: "new" | "coalesce" = "new",
): Promise<void> {
  const { rows } = await client.query<{
    title: string;
    slug: string;
    content_md: string;
    access_level: AccessLevel;
    status: "draft" | "published";
    sort_order: number;
    chapter_id: string;
  }>(
    `SELECT title, slug::text AS slug, content_md, access_level, status, sort_order, chapter_id
       FROM infoboule.pages WHERE id = $1`,
    [pageId],
  );
  const row = rows[0];
  if (!row) return;
  await recordRevision({
    client,
    resourceType: "page",
    resourceId: pageId,
    actorId,
    mode,
    snapshot: {
      title: row.title,
      slug: row.slug,
      contentMd: row.content_md,
      accessLevel: row.access_level,
      status: row.status,
      sortOrder: row.sort_order,
      chapterId: row.chapter_id,
    },
  });
}

/** Capture l'état actuel d'un article (avec catégories et tags) dans l'historique. */
export async function snapshotArticleRevision(
  client: Client,
  articleId: string,
  actorId: string | null,
  mode: "new" | "coalesce" = "new",
): Promise<void> {
  const { rows } = await client.query<{
    title: string;
    slug: string;
    excerpt: string | null;
    content_md: string;
    access_level: AccessLevel;
    status: "draft" | "published";
    category_ids: string[];
    tag_ids: string[];
  }>(
    `SELECT a.title, a.slug::text AS slug, a.excerpt, a.content_md, a.access_level, a.status,
            (SELECT COALESCE(array_agg(ac.category_id), '{}') FROM infoboule.article_categories ac
              WHERE ac.article_id = a.id) AS category_ids,
            (SELECT COALESCE(array_agg(at.tag_id), '{}') FROM infoboule.article_tags at
              WHERE at.article_id = a.id) AS tag_ids
       FROM infoboule.articles a WHERE a.id = $1`,
    [articleId],
  );
  const row = rows[0];
  if (!row) return;
  await recordRevision({
    client,
    resourceType: "article",
    resourceId: articleId,
    actorId,
    mode,
    snapshot: {
      title: row.title,
      slug: row.slug,
      excerpt: row.excerpt,
      contentMd: row.content_md,
      accessLevel: row.access_level,
      status: row.status,
      categoryIds: row.category_ids ?? [],
      tagIds: row.tag_ids ?? [],
    },
  });
}
