import { Hono, type Context } from "hono";
import type { Client } from "pg";
import { z } from "zod";
import type { CommentItem, CommentAuthor } from "../../shared/types";
import type { AppEnv, AuthUser } from "../types";
import { requireAdmin, requireAuth } from "../middleware";
import { audit, type AuditCategory } from "../lib/audit";
import { loadCommentTarget } from "../lib/content";
import { createNotification } from "../lib/notifications";
import { ApiError, notFound } from "../lib/errors";
import { publicAvatarUrl } from "../lib/storage";
import { getThrottleLock, registerThrottleAttempt, THROTTLE } from "../lib/throttle";
import { assertUuid, parseBody, pgError } from "../lib/validation";

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function excerpt(text: string, max = 180): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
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

async function commentsEnabled(db: Client): Promise<boolean> {
  const { rows } = await db.query<{ value: unknown }>(
    `SELECT value FROM infoboule.settings WHERE key = 'comments.enabled'`,
  );
  return rows[0]?.value !== false;
}

interface CommentRow {
  id: string;
  parent_id: string | null;
  user_id: string | null;
  is_anonymous: boolean;
  body: string;
  status: "visible" | "hidden" | "deleted";
  created_at: Date;
  edited_at: Date | null;
  username: string | null;
  display_name: string | null;
  avatar_key: string | null;
  like_count: number;
  liked: boolean;
}

async function loadCommentTree(
  db: Client,
  env: AppEnv["Bindings"],
  viewer: AuthUser | null,
  targetType: "page" | "article",
  targetId: string,
): Promise<CommentItem[]> {
  const isAdmin = viewer?.role === "admin";
  const column = targetType === "page" ? "c.page_id" : "c.article_id";
  const { rows } = await db.query<CommentRow>(
    `SELECT c.id, c.parent_id, c.user_id, c.is_anonymous, c.body, c.status, c.created_at, c.edited_at,
            u.username::text AS username, u.display_name::text AS display_name, u.avatar_key,
            (SELECT count(*)::int FROM infoboule.comment_reactions r
              WHERE r.comment_id = c.id AND r.type = 'like') AS like_count,
            EXISTS (SELECT 1 FROM infoboule.comment_reactions r
              WHERE r.comment_id = c.id AND r.type = 'like' AND r.user_id = $3::uuid) AS liked
       FROM infoboule.comments c
       LEFT JOIN infoboule.users u ON u.id = c.user_id
      WHERE ${column} = $1
        AND (c.status IN ('visible', 'deleted') OR $2::boolean)
      ORDER BY c.created_at ASC`,
    [targetId, isAdmin, viewer?.id ?? null],
  );

  const mapRow = (row: CommentRow): CommentItem => {
    const deleted = row.status === "deleted" || !row.user_id;
    const hiddenIdentity = row.is_anonymous && !isAdmin && !deleted;
    const author: CommentAuthor = deleted
      ? { username: null, displayName: "", avatarUrl: null, profileUrl: null, anonymous: false, deleted: true }
      : hiddenIdentity
        ? { username: null, displayName: "Anonyme", avatarUrl: null, profileUrl: null, anonymous: true }
        : {
            username: row.username,
            displayName: row.display_name ?? "Membre",
            avatarUrl: publicAvatarUrl(env, row.avatar_key),
            profileUrl: row.username ? `/@${encodeURIComponent(row.username)}` : null,
            anonymous: row.is_anonymous,
          };
    return {
      id: row.id,
      parentId: row.parent_id,
      body: deleted ? null : row.body,
      status: row.status,
      isAnonymous: row.is_anonymous,
      createdAt: new Date(row.created_at).toISOString(),
      editedAt: iso(row.edited_at),
      author,
      likeCount: Number(row.like_count ?? 0),
      liked: Boolean(row.liked),
      canEdit: Boolean(viewer && !deleted && row.status === "visible" && row.user_id === viewer.id),
      canDelete: Boolean(
        viewer && !deleted && ((row.user_id !== null && row.user_id === viewer.id) || viewer.role === "admin"),
      ),
    };
  };

  const roots: CommentItem[] = [];
  const byId = new Map<string, CommentItem>();
  for (const row of rows) {
    if (row.parent_id) continue;
    const item = mapRow(row);
    item.replies = [];
    roots.push(item);
    byId.set(item.id, item);
  }
  for (const row of rows) {
    if (!row.parent_id) continue;
    const parent = byId.get(row.parent_id);
    if (!parent) continue;
    parent.replies!.push(mapRow(row));
  }
  return roots;
}

export const communityRoutes = new Hono<AppEnv>();

communityRoutes.get("/comments", async (c) => {
  const db = c.get("db");
  const viewer = c.get("user");
  const targetType = c.req.query("targetType");
  const targetIdRaw = c.req.query("targetId") ?? "";
  if (targetType !== "page" && targetType !== "article") {
    throw new ApiError(400, "validation_error", "Type de contenu invalide.");
  }
  const targetId = assertUuid(targetIdRaw);
  const target = await loadCommentTarget(db, viewer, targetType, targetId);
  const comments = await loadCommentTree(db, c.env, viewer, targetType, targetId);
  return c.json({
    comments,
    target: { title: target.title, urlPath: target.urlPath },
    commentsEnabled: await commentsEnabled(db),
  });
});

const commentCreateSchema = z.object({
  targetType: z.enum(["page", "article"]),
  targetId: z.string(),
  body: z
    .string()
    .trim()
    .min(1, "Le commentaire ne peut pas être vide.")
    .max(4000, "Le commentaire ne doit pas dépasser 4000 caractères."),
  isAnonymous: z.boolean().optional(),
  parentId: z.string().nullable().optional(),
});

communityRoutes.post("/comments", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(c, commentCreateSchema);
  if (!(await commentsEnabled(db))) {
    throw new ApiError(403, "comments_disabled", "Les commentaires sont désactivés.");
  }
  const targetId = assertUuid(body.targetId);
  const target = await loadCommentTarget(db, user, body.targetType, targetId);
  if (!target.published) {
    throw new ApiError(404, "not_found", "Contenu introuvable.");
  }

  const throttleKey = `comment:user:${user.id}`;
  const lock = await getThrottleLock(db, throttleKey);
  if (lock > 0) {
    throw new ApiError(429, "rate_limited", "Vous commentez trop vite. Réessayez dans un instant.", {
      retryAfter: lock,
    });
  }
  const attempt = await registerThrottleAttempt(db, throttleKey, THROTTLE.comments);
  if (attempt.locked) {
    throw new ApiError(429, "rate_limited", "Vous commentez trop vite. Réessayez dans un instant.", {
      retryAfter: attempt.retryAfter,
    });
  }

  let parentId: string | null = null;
  let parentUserId: string | null = null;
  if (body.parentId) {
    parentId = assertUuid(body.parentId);
    const { rows } = await db.query<{
      id: string;
      parent_id: string | null;
      page_id: string | null;
      article_id: string | null;
      status: string;
      user_id: string | null;
      is_anonymous: boolean;
      body: string;
    }>(
      `SELECT id, parent_id, page_id, article_id, status, user_id, is_anonymous, body
         FROM infoboule.comments WHERE id = $1`,
      [parentId],
    );
    const parent = rows[0];
    const sameTarget =
      parent &&
      (body.targetType === "page" ? parent.page_id === targetId : parent.article_id === targetId);
    if (!parent || parent.parent_id !== null || !sameTarget || parent.status !== "visible") {
      throw new ApiError(400, "invalid_parent", "Réponse impossible : le commentaire parent est invalide.");
    }
    parentUserId = parent.user_id;
  }

  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO infoboule.comments (page_id, article_id, parent_id, user_id, is_anonymous, body)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6)
       RETURNING id`,
      [
        body.targetType === "page" ? targetId : null,
        body.targetType === "article" ? targetId : null,
        parentId,
        user.id,
        body.isAnonymous ?? false,
        body.body,
      ],
    );
    const commentId = rows[0]!.id;
    if (parentId && parentUserId && parentUserId !== user.id) {
      const anonymous = body.isAnonymous ?? false;
      try {
        await createNotification(db, {
          userId: parentUserId,
          type: user.role === "admin" ? "admin_reply" : "comment_reply",
          actorUserId: anonymous ? null : user.id,
          resourceType: "comment",
          resourceId: commentId,
          url: target.urlPath,
          title: anonymous
            ? "Nouvelle réponse à votre commentaire"
            : `${user.displayName} a répondu à votre commentaire`,
          body: anonymous
            ? "Un membre anonyme a répondu à votre commentaire."
            : excerpt(body.body),
          metadata: { targetType: body.targetType, targetId, parentId, replyId: commentId },
        });
      } catch (error) {
        console.error("comment_reply_notification_failed", error);
      }
    }
    return c.json({ id: commentId, ok: true }, 201);
  } catch (error) {
    if (pgError(error).code === "P0001") {
      throw new ApiError(400, "invalid_parent", "Réponse impossible : le commentaire parent est invalide.");
    }
    throw error;
  }
});

interface OwnCommentRow {
  id: string;
  user_id: string | null;
  status: "visible" | "hidden" | "deleted";
  page_id: string | null;
  article_id: string | null;
  is_anonymous: boolean;
  body: string;
}

async function loadOwnComment(db: Client, id: string): Promise<OwnCommentRow> {
  const { rows } = await db.query<OwnCommentRow>(
    `SELECT id, user_id, status, page_id, article_id, is_anonymous, body
       FROM infoboule.comments WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw notFound("Commentaire introuvable.");
  return row;
}

communityRoutes.patch("/comments/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(
    c,
    z.object({
      body: z.string().trim().min(1, "Le commentaire ne peut pas être vide.").max(4000),
    }),
  );
  const comment = await loadOwnComment(db, id);
  if (comment.user_id !== user.id) {
    throw new ApiError(403, "forbidden", "Vous ne pouvez modifier que vos propres commentaires.");
  }
  if (comment.status !== "visible") {
    throw new ApiError(409, "comment_not_editable", "Ce commentaire ne peut plus être modifié.");
  }
  await db.query(`UPDATE infoboule.comments SET body = $2, edited_at = now() WHERE id = $1`, [
    id,
    body.body,
  ]);
  return c.json({ ok: true });
});

communityRoutes.delete("/comments/:id", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const comment = await loadOwnComment(db, id);
  const isOwner = comment.user_id === user.id;
  const isAdmin = user.role === "admin";
  if (!isOwner && !isAdmin) {
    throw new ApiError(403, "forbidden", "Vous ne pouvez supprimer que vos propres commentaires.");
  }
  await db.query(
    `UPDATE infoboule.comments
        SET status = 'deleted', deleted_at = COALESCE(deleted_at, now()), deleted_by = $2::uuid
      WHERE id = $1`,
    [id, user.id],
  );
  if (!isOwner) {
    await logAudit(c, "moderation", "moderation.comment_deleted", "comment", id, {
      authorId: comment.user_id,
    });
  }
  return c.json({ ok: true });
});

communityRoutes.post("/comments/:id/like", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const comment = await loadOwnComment(db, id);
  if (comment.status !== "visible") throw notFound("Commentaire introuvable.");
  const targetType = comment.page_id ? "page" : "article";
  const targetId = (comment.page_id ?? comment.article_id)!;
  const target = await loadCommentTarget(db, user, targetType, targetId);

  const removed = await db.query(
    `DELETE FROM infoboule.comment_reactions WHERE comment_id = $1 AND user_id = $2 AND type = 'like'`,
    [id, user.id],
  );
  let liked: boolean;
  if ((removed.rowCount ?? 0) > 0) {
    liked = false;
  } else {
    await db.query(
      `INSERT INTO infoboule.comment_reactions (comment_id, user_id, type)
       VALUES ($1, $2, 'like') ON CONFLICT DO NOTHING`,
      [id, user.id],
    );
    liked = true;
    if (comment.user_id && comment.user_id !== user.id) {
      const anonymous = comment.is_anonymous;
      try {
        await createNotification(db, {
          userId: comment.user_id,
          type: "comment_reaction",
          actorUserId: anonymous ? null : user.id,
          resourceType: "comment",
          resourceId: comment.id,
          url: target.urlPath,
          title: anonymous
            ? "Nouvelle réaction à votre commentaire"
            : `${user.displayName} a aimé votre commentaire`,
          body: anonymous
            ? "Un membre anonyme a aimé votre commentaire."
            : excerpt(comment.body),
          metadata: { commentId: comment.id, targetType, targetId },
        });
      } catch (error) {
        console.error("comment_reaction_notification_failed", error);
      }
    }
  }
  const { rows } = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM infoboule.comment_reactions WHERE comment_id = $1 AND type = 'like'`,
    [id],
  );
  return c.json({ liked, likeCount: rows[0]?.count ?? 0 });
});

communityRoutes.post("/comments/:id/report", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(
    c,
    z.object({
      reason: z.enum(["spam", "abuse", "off_topic", "other"]),
      details: z.string().trim().max(1000).nullable().optional(),
    }),
  );
  const comment = await loadOwnComment(db, id);
  if (comment.status !== "visible") throw notFound("Commentaire introuvable.");
  const targetType = comment.page_id ? "page" : "article";
  const targetId = (comment.page_id ?? comment.article_id)!;
  await loadCommentTarget(db, user, targetType, targetId);

  const throttleKey = `report:user:${user.id}`;
  const lock = await getThrottleLock(db, throttleKey);
  if (lock > 0) {
    throw new ApiError(429, "rate_limited", "Trop de signalements. Réessayez plus tard.", {
      retryAfter: lock,
    });
  }
  const attempt = await registerThrottleAttempt(db, throttleKey, THROTTLE.reports);
  if (attempt.locked) {
    throw new ApiError(429, "rate_limited", "Trop de signalements. Réessayez plus tard.", {
      retryAfter: attempt.retryAfter,
    });
  }

  try {
    await db.query(
      `INSERT INTO infoboule.comment_reports (comment_id, reporter_id, reason, details)
       VALUES ($1, $2, $3, $4)`,
      [id, user.id, body.reason, body.details && body.details.length > 0 ? body.details : null],
    );
  } catch (error) {
    if (pgError(error).code === "23505") {
      throw new ApiError(409, "already_reported", "Vous avez déjà signalé ce commentaire.");
    }
    throw error;
  }
  await logAudit(c, "moderation", "moderation.comment_reported", "comment", id, { reason: body.reason });
  return c.json({ ok: true }, 201);
});

// --- Modération (admin) ---------------------------------------------------
export const adminCommunityRoutes = new Hono<AppEnv>();
adminCommunityRoutes.use("*", requireAdmin);

adminCommunityRoutes.get("/comments", async (c) => {
  const db = c.get("db");
  const status = c.req.query("status") ?? "";
  const q = (c.req.query("q") ?? "").trim();
  if (status !== "" && !["visible", "hidden", "deleted"].includes(status)) {
    throw new ApiError(400, "validation_error", "Statut invalide.");
  }
  const { rows } = await db.query<{
    id: string;
    body: string;
    status: "visible" | "hidden" | "deleted";
    is_anonymous: boolean;
    created_at: Date;
    username: string | null;
    display_name: string | null;
    target_type: "page" | "article";
    target_title: string | null;
    reports_count: number;
    like_count: number;
  }>(
    `SELECT c.id, c.body, c.status, c.is_anonymous, c.created_at,
            u.username::text AS username, u.display_name::text AS display_name,
            CASE WHEN c.page_id IS NOT NULL THEN 'page' ELSE 'article' END AS target_type,
            COALESCE(p.title, a.title) AS target_title,
            (SELECT count(*)::int FROM infoboule.comment_reports r WHERE r.comment_id = c.id) AS reports_count,
            (SELECT count(*)::int FROM infoboule.comment_reactions r
              WHERE r.comment_id = c.id AND r.type = 'like') AS like_count
       FROM infoboule.comments c
       LEFT JOIN infoboule.users u ON u.id = c.user_id
       LEFT JOIN infoboule.pages p ON p.id = c.page_id
       LEFT JOIN infoboule.articles a ON a.id = c.article_id
      WHERE ($1::text = '' OR c.status = $1)
        AND ($2::text = '' OR c.body ILIKE '%' || $2 || '%'
             OR COALESCE(u.username::text, '') ILIKE '%' || $2 || '%'
             OR COALESCE(u.display_name::text, '') ILIKE '%' || $2 || '%')
      ORDER BY c.created_at DESC
      LIMIT 200`,
    [status, q],
  );
  return c.json({
    comments: rows.map((row) => ({
      id: row.id,
      body: row.body,
      status: row.status,
      isAnonymous: row.is_anonymous,
      createdAt: new Date(row.created_at).toISOString(),
      username: row.username,
      displayName: row.display_name,
      targetType: row.target_type,
      targetTitle: row.target_title,
      reportsCount: row.reports_count,
      likeCount: row.like_count,
    })),
  });
});

adminCommunityRoutes.patch("/comments/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(c, z.object({ status: z.enum(["visible", "hidden", "deleted"]) }));
  const comment = await loadOwnComment(db, id);
  await db.query(
    `UPDATE infoboule.comments
        SET status = $2,
            deleted_at = CASE WHEN $2 = 'deleted' THEN COALESCE(deleted_at, now()) ELSE NULL END,
            deleted_by = CASE WHEN $2 = 'deleted' THEN $3::uuid ELSE NULL END
      WHERE id = $1`,
    [id, body.status, c.get("user")!.id],
  );
  await logAudit(c, "moderation", "moderation.comment_status_changed", "comment", id, {
    from: comment.status,
    to: body.status,
  });
  return c.json({ ok: true });
});

adminCommunityRoutes.get("/reports", async (c) => {
  const db = c.get("db");
  const status = c.req.query("status") ?? "";
  if (status !== "" && !["open", "resolved", "dismissed"].includes(status)) {
    throw new ApiError(400, "validation_error", "Statut invalide.");
  }
  const { rows } = await db.query<{
    id: string;
    reason: "spam" | "abuse" | "off_topic" | "other";
    details: string | null;
    status: "open" | "resolved" | "dismissed";
    created_at: Date;
    resolution_note: string | null;
    resolved_at: Date | null;
    comment_id: string;
    comment_body: string;
    comment_status: string;
    reporter_username: string;
  }>(
    `SELECT r.id, r.reason, r.details, r.status, r.created_at, r.resolution_note, r.resolved_at,
            r.comment_id, cm.body AS comment_body, cm.status AS comment_status,
            u.username::text AS reporter_username
       FROM infoboule.comment_reports r
       JOIN infoboule.comments cm ON cm.id = r.comment_id
       JOIN infoboule.users u ON u.id = r.reporter_id
      WHERE ($1::text = '' OR r.status = $1)
      ORDER BY (r.status = 'open') DESC, r.created_at DESC
      LIMIT 200`,
    [status],
  );
  return c.json({
    reports: rows.map((row) => ({
      id: row.id,
      reason: row.reason,
      details: row.details,
      status: row.status,
      createdAt: new Date(row.created_at).toISOString(),
      resolutionNote: row.resolution_note,
      resolvedAt: iso(row.resolved_at),
      commentId: row.comment_id,
      commentBody: row.comment_body,
      commentStatus: row.comment_status,
      reporterUsername: row.reporter_username,
    })),
  });
});

adminCommunityRoutes.patch("/reports/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(
    c,
    z.object({
      status: z.enum(["resolved", "dismissed"]),
      note: z.string().trim().max(1000).nullable().optional(),
    }),
  );
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM infoboule.comment_reports WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw notFound("Signalement introuvable.");
  await db.query(
    `UPDATE infoboule.comment_reports
        SET status = $2, resolution_note = $3, resolved_by = $4, resolved_at = now()
      WHERE id = $1`,
    [id, body.status, body.note && body.note.length > 0 ? body.note : null, c.get("user")!.id],
  );
  await logAudit(c, "moderation", "moderation.report_resolved", "report", id, { status: body.status });
  return c.json({ ok: true });
});
