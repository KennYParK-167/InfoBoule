import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Role, SexValue } from "../../shared/constants";
import type { AppEnv } from "../types";
import { withTransaction } from "../db/client";
import { requireAdmin } from "../middleware";
import { audit, type AuditCategory } from "../lib/audit";
import { ApiError, notFound } from "../lib/errors";
import { revokeAllSessions } from "../lib/session";
import { publicAvatarUrl } from "../lib/storage";
import { assertUuid, parseBody } from "../lib/validation";

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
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

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use("*", requireAdmin);

adminRoutes.get("/stats", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    users_total: number;
    admins: number;
    premium_active: number;
    suspended: number;
    pages_published: number;
    articles_published: number;
    comments_visible: number;
    reports_open: number;
    codes_unused: number;
  }>(
    `SELECT
       (SELECT count(*)::int FROM infoboule.users) AS users_total,
       (SELECT count(*)::int FROM infoboule.users WHERE role = 'admin') AS admins,
       (SELECT count(*)::int FROM infoboule.users WHERE premium_until > now()) AS premium_active,
       (SELECT count(*)::int FROM infoboule.users WHERE account_status = 'suspended') AS suspended,
       (SELECT count(*)::int FROM infoboule.pages WHERE status = 'published') AS pages_published,
       (SELECT count(*)::int FROM infoboule.articles WHERE status = 'published') AS articles_published,
       (SELECT count(*)::int FROM infoboule.comments WHERE status = 'visible') AS comments_visible,
       (SELECT count(*)::int FROM infoboule.comment_reports WHERE status = 'open') AS reports_open,
       (SELECT count(*)::int FROM infoboule.premium_codes WHERE status = 'unused' AND activation_deadline > now()) AS codes_unused`,
  );
  const row = rows[0]!;
  return c.json({
    stats: {
      usersTotal: row.users_total,
      admins: row.admins,
      premiumActive: row.premium_active,
      suspended: row.suspended,
      pagesPublished: row.pages_published,
      articlesPublished: row.articles_published,
      commentsVisible: row.comments_visible,
      reportsOpen: row.reports_open,
      codesUnused: row.codes_unused,
    },
  });
});

adminRoutes.get("/users", async (c) => {
  const db = c.get("db");
  const q = (c.req.query("q") ?? "").trim();
  const role = c.req.query("role") ?? "";
  const status = c.req.query("status") ?? "";
  const { rows } = await db.query<{
    id: string;
    username: string;
    display_name: string;
    role: Role;
    account_status: "active" | "suspended";
    premium_until: Date | null;
    profile_visibility: "public" | "private";
    totp_enabled: boolean;
    created_at: Date;
    active_session_id: string | null;
    session_last_seen_at: Date | null;
    session_expires_at: Date | null;
  }>(
    `SELECT u.id, u.username::text AS username, u.display_name::text AS display_name, u.role,
            u.account_status, u.premium_until, u.profile_visibility,
            (u.totp_enabled_at IS NOT NULL) AS totp_enabled, u.created_at,
            s.id AS active_session_id, s.last_seen_at AS session_last_seen_at, s.expires_at AS session_expires_at
       FROM infoboule.users u
       LEFT JOIN infoboule.sessions s
         ON s.user_id = u.id AND s.is_active AND s.expires_at > now() AND s.absolute_expires_at > now()
      WHERE ($1::text = '' OR u.username::text ILIKE '%' || $1 || '%'
             OR u.display_name::text ILIKE '%' || $1 || '%')
        AND ($2::text = '' OR u.role = $2)
        AND ($3::text = '' OR u.account_status = $3)
      ORDER BY u.created_at DESC
      LIMIT 300`,
    [q, role, status],
  );
  return c.json({
    users: rows.map((row) => ({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      accountStatus: row.account_status,
      premiumUntil: iso(row.premium_until),
      profileVisibility: row.profile_visibility,
      totpEnabled: row.totp_enabled,
      createdAt: iso(row.created_at),
      activeSessionId: row.active_session_id,
      sessionLastSeenAt: iso(row.session_last_seen_at),
      sessionExpiresAt: iso(row.session_expires_at),
    })),
  });
});

adminRoutes.get("/users/:id", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const { rows } = await db.query<{
    id: string;
    username: string;
    display_name: string;
    birth_date: string;
    sex: SexValue;
    role: Role;
    account_status: "active" | "suspended";
    premium_until: Date | null;
    profile_visibility: "public" | "private";
    bio: string | null;
    status_text: string | null;
    avatar_key: string | null;
    totp_enabled: boolean;
    created_at: Date;
    recovery_remaining: number;
    comments_count: number;
  }>(
    `SELECT u.id, u.username::text AS username, u.display_name::text AS display_name,
            to_char(u.birth_date, 'YYYY-MM-DD') AS birth_date, u.sex, u.role, u.account_status,
            u.premium_until, u.profile_visibility, u.bio, u.status_text, u.avatar_key,
            (u.totp_enabled_at IS NOT NULL) AS totp_enabled, u.created_at,
            (SELECT count(*)::int FROM infoboule.recovery_codes rc WHERE rc.user_id = u.id AND rc.used_at IS NULL) AS recovery_remaining,
            (SELECT count(*)::int FROM infoboule.comments cm WHERE cm.user_id = u.id) AS comments_count
       FROM infoboule.users u WHERE u.id = $1`,
    [id],
  );
  const user = rows[0];
  if (!user) throw notFound("Utilisateur introuvable.");

  const [sessionResult, grantsResult, codesResult] = await Promise.all([
    db.query<{
      id: string;
      created_at: Date;
      last_seen_at: Date;
      expires_at: Date;
      absolute_expires_at: Date;
      user_agent: string | null;
    }>(
      `SELECT id, created_at, last_seen_at, expires_at, absolute_expires_at, user_agent
         FROM infoboule.sessions
        WHERE user_id = $1 AND is_active
        ORDER BY created_at DESC LIMIT 1`,
      [id],
    ),
    db.query<{
      id: string;
      days: number;
      starts_at: Date;
      ends_at: Date;
      created_at: Date;
      code_hint: string | null;
    }>(
      `SELECT g.id, g.days, g.starts_at, g.ends_at, g.created_at, pc.code_hint
         FROM infoboule.premium_grants g
         LEFT JOIN infoboule.premium_codes pc ON pc.id = g.code_id
        WHERE g.user_id = $1
        ORDER BY g.created_at DESC LIMIT 20`,
      [id],
    ),
    db.query<{
      id: string;
      hint: string;
      duration_days: number;
      status: string;
      activated_at: Date | null;
      subscription_end_at: Date | null;
    }>(
      `SELECT id, code_hint AS hint, duration_days, status, activated_at, subscription_end_at
         FROM infoboule.premium_codes
        WHERE activated_by = $1
        ORDER BY activated_at DESC NULLS LAST LIMIT 20`,
      [id],
    ),
  ]);
  const session = sessionResult.rows[0];
  return c.json({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      birthDate: user.birth_date,
      sex: user.sex,
      role: user.role,
      accountStatus: user.account_status,
      premiumUntil: iso(user.premium_until),
      profileVisibility: user.profile_visibility,
      bio: user.bio,
      statusText: user.status_text,
      avatarUrl: publicAvatarUrl(c.env, user.avatar_key),
      totpEnabled: user.totp_enabled,
      createdAt: iso(user.created_at),
      recoveryCodesRemaining: user.recovery_remaining,
      commentsCount: user.comments_count,
    },
    activeSession: session
      ? {
          id: session.id,
          createdAt: iso(session.created_at),
          lastSeenAt: iso(session.last_seen_at),
          expiresAt: iso(session.expires_at),
          absoluteExpiresAt: iso(session.absolute_expires_at),
          userAgent: session.user_agent,
        }
      : null,
    grants: grantsResult.rows.map((row) => ({
      id: row.id,
      days: row.days,
      startsAt: iso(row.starts_at),
      endsAt: iso(row.ends_at),
      createdAt: iso(row.created_at),
      codeHint: row.code_hint,
    })),
    activatedCodes: codesResult.rows.map((row) => ({
      id: row.id,
      hint: row.hint,
      durationDays: row.duration_days,
      status: row.status,
      activatedAt: iso(row.activated_at),
      subscriptionEndAt: iso(row.subscription_end_at),
    })),
  });
});

adminRoutes.patch("/users/:id", async (c) => {
  const db = c.get("db");
  const actor = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(
    c,
    z.object({
      role: z.enum(["member", "admin"]).optional(),
      accountStatus: z.enum(["active", "suspended"]).optional(),
      reason: z.string().trim().max(300).nullable().optional(),
    }),
  );
  const { rows } = await db.query<{ role: Role; account_status: "active" | "suspended" }>(
    `SELECT role, account_status FROM infoboule.users WHERE id = $1`,
    [id],
  );
  const target = rows[0];
  if (!target) throw notFound("Utilisateur introuvable.");
  const newRole = body.role ?? target.role;
  const newStatus = body.accountStatus ?? target.account_status;
  if (id === actor.id && (newRole !== target.role || newStatus !== target.account_status)) {
    throw new ApiError(
      400,
      "cannot_modify_self",
      "Vous ne pouvez pas modifier votre propre rôle ou statut de compte.",
    );
  }
  await withTransaction(db, async () => {
    await db.query(`UPDATE infoboule.users SET role = $2, account_status = $3 WHERE id = $1`, [
      id,
      newRole,
      newStatus,
    ]);
    if (newStatus === "suspended" && target.account_status !== "suspended") {
      await revokeAllSessions(db, id, "account_suspended");
      await logAudit(c, "admin", "admin.user_suspended", "user", id, {
        reason: body.reason ?? null,
      });
    } else if (newStatus === "active" && target.account_status === "suspended") {
      await logAudit(c, "admin", "admin.user_reactivated", "user", id, {
        reason: body.reason ?? null,
      });
    }
    if (newRole !== target.role) {
      await logAudit(c, "admin", "admin.user_role_changed", "user", id, {
        from: target.role,
        to: newRole,
        reason: body.reason ?? null,
      });
    }
  });
  return c.json({ ok: true });
});

adminRoutes.post("/users/:id/revoke-session", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM infoboule.users WHERE id = $1`, [id]);
  if (!rows[0]) throw notFound("Utilisateur introuvable.");
  const count = await revokeAllSessions(db, id, "admin");
  if (count === 0) {
    throw new ApiError(404, "no_active_session", "Aucune session active à révoquer.");
  }
  await logAudit(c, "admin", "admin.session_revoked", "user", id, { sessionsRevoked: count });
  return c.json({ ok: true });
});

adminRoutes.post("/users/:id/revoke-2fa", async (c) => {
  const db = c.get("db");
  const actor = c.get("user")!;
  const id = assertUuid(c.req.param("id"));
  if (id === actor.id) {
    throw new ApiError(
      400,
      "cannot_modify_self",
      "Vous ne pouvez pas réinitialiser votre propre double authentification depuis l'administration.",
    );
  }
  const { rows } = await db.query<{ totp_enabled: boolean }>(
    `SELECT (totp_enabled_at IS NOT NULL) AS totp_enabled FROM infoboule.users WHERE id = $1`,
    [id],
  );
  const target = rows[0];
  if (!target) throw notFound("Utilisateur introuvable.");
  if (!target.totp_enabled) {
    throw new ApiError(400, "twofa_not_enabled", "La double authentification n'est pas activée pour ce compte.");
  }
  await withTransaction(db, async () => {
    await db.query(
      `UPDATE infoboule.users SET totp_secret_enc = NULL, totp_enabled_at = NULL WHERE id = $1`,
      [id],
    );
    await revokeAllSessions(db, id, "2fa_reset");
    await logAudit(c, "admin", "admin.2fa_reset", "user", id);
  });
  return c.json({ ok: true });
});

const AUDIT_CATEGORIES = ["auth", "security", "content", "premium", "moderation", "admin"] as const;

adminRoutes.get("/audit", async (c) => {
  const db = c.get("db");
  const category = c.req.query("category") ?? "";
  const q = (c.req.query("q") ?? "").trim();
  if (category !== "" && !(AUDIT_CATEGORIES as readonly string[]).includes(category)) {
    throw new ApiError(400, "validation_error", "Catégorie invalide.");
  }
  const pageRaw = Number(c.req.query("page") ?? "1");
  const page = Number.isFinite(pageRaw) ? Math.min(10000, Math.max(1, Math.trunc(pageRaw))) : 1;
  const pageSize = 50;
  const offset = (page - 1) * pageSize;

  // Purge de rétention (180 jours) — idempotent, également exécuté par le cron.
  await db.query(
    `DELETE FROM infoboule.audit_logs WHERE created_at < now() - interval '180 days'`,
  );

  const filters = `WHERE ($1::text = '' OR l.category = $1)
        AND ($2::text = '' OR l.action ILIKE '%' || $2 || '%'
             OR u.username::text ILIKE '%' || $2 || '%'
             OR l.target_id ILIKE '%' || $2 || '%')`;
  const totalResult = await db.query<{ total: number }>(
    `SELECT count(*)::int AS total
       FROM infoboule.audit_logs l
       LEFT JOIN infoboule.users u ON u.id = l.actor_user_id
       ${filters}`,
    [category, q],
  );
  const total = totalResult.rows[0]?.total ?? 0;
  const { rows } = await db.query<{
    id: string;
    category: string;
    action: string;
    actor_user_id: string | null;
    actor_username: string | null;
    target_type: string | null;
    target_id: string | null;
    metadata: Record<string, unknown>;
    created_at: Date;
  }>(
    `SELECT l.id, l.category, l.action, l.actor_user_id, u.username::text AS actor_username,
            l.target_type, l.target_id, l.metadata, l.created_at
       FROM infoboule.audit_logs l
       LEFT JOIN infoboule.users u ON u.id = l.actor_user_id
       ${filters}
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT $3 OFFSET $4`,
    [category, q, pageSize, offset],
  );
  return c.json({
    entries: rows.map((row) => ({
      id: String(row.id),
      category: row.category,
      action: row.action,
      actorUserId: row.actor_user_id,
      actorUsername: row.actor_username,
      targetType: row.target_type,
      targetId: row.target_id,
      metadata: row.metadata ?? {},
      createdAt: iso(row.created_at),
    })),
    total,
    page,
    pageSize,
  });
});
