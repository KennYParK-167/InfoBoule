import { Hono, type Context } from "hono";
import { z } from "zod";
import { PREMIUM_LABELS } from "../../shared/constants";
import type { AppEnv } from "../types";
import { withTransaction } from "../db/client";
import { requireAdmin, requireAuth } from "../middleware";
import { audit } from "../lib/audit";
import { toBytea } from "../lib/bytea";
import { formatPremiumCode, generatePremiumCode, hashPremiumCode, normalizeCode } from "../lib/codes";
import { ApiError, notFound } from "../lib/errors";
import { clearThrottle, getThrottleLock, registerThrottleAttempt } from "../lib/throttle";
import { assertUuid, parseBody, pgError } from "../lib/validation";

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function auditIp(c: Context<AppEnv>): Uint8Array | null {
  const ipHash = c.get("ipHash");
  return ipHash && ipHash.length > 0 ? ipHash : null;
}

const redeemRule = { maxAttempts: 10, windowSeconds: 900, lockSeconds: 900 };

export const premiumRoutes = new Hono<AppEnv>();

premiumRoutes.post("/redeem", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const throttleKey = `premium:user:${user.id}`;
  const lock = await getThrottleLock(db, throttleKey);
  if (lock > 0) {
    throw new ApiError(429, "rate_limited", "Trop de tentatives. Réessayez dans quelques minutes.", {
      retryAfter: lock,
    });
  }
  const body = await parseBody(c, z.object({ code: z.string().trim().min(1).max(64) }));
  const normalized = normalizeCode(body.code);
  if (normalized.length !== 16 || !/^[A-Z2-7]{16}$/.test(normalized)) {
    await registerThrottleAttempt(db, throttleKey, redeemRule);
    throw new ApiError(400, "invalid_code", "Code Premium invalide.");
  }

  const hash = await hashPremiumCode(c.env, normalized);
  const { rows } = await db.query<{
    result: string;
    grant_id: string | null;
    days: number | null;
    premium_until: Date | null;
  }>(
    `SELECT out_result AS result, out_grant_id AS grant_id, out_days AS days, out_premium_until AS premium_until
       FROM infoboule.redeem_premium_code($1::uuid, $2::bytea)`,
    [user.id, toBytea(hash)],
  );
  const result = rows[0]?.result ?? "not_found";

  if (result === "ok") {
    await clearThrottle(db, throttleKey);
    const days = rows[0]!.days ?? 0;
    const premiumUntil = iso(rows[0]!.premium_until);
    await audit(db, {
      category: "premium",
      action: "premium.code_redeemed",
      actorUserId: user.id,
      targetType: "premium_grant",
      targetId: rows[0]!.grant_id,
      metadata: { days },
      ipHash: auditIp(c),
    });
    return c.json({
      ok: true,
      days,
      premiumUntil,
      premiumLabel: days === 365 ? PREMIUM_LABELS.vip : PREMIUM_LABELS.premium,
    });
  }

  const attempt = await registerThrottleAttempt(db, throttleKey, redeemRule);
  await audit(db, {
    category: "premium",
    action: "premium.code_redeem_failed",
    actorUserId: user.id,
    metadata: { result },
    ipHash: auditIp(c),
  });
  if (attempt.locked) {
    throw new ApiError(429, "rate_limited", "Trop de tentatives. Réessayez dans quelques minutes.", {
      retryAfter: attempt.retryAfter,
    });
  }
  switch (result) {
    case "already_used":
      throw new ApiError(409, "code_already_used", "Ce code a déjà été utilisé.");
    case "revoked":
      throw new ApiError(410, "code_revoked", "Ce code a été révoqué.");
    case "expired":
      throw new ApiError(410, "code_expired", "Ce code a expiré.");
    case "user_suspended":
      throw new ApiError(403, "account_suspended", "Ce compte est suspendu.");
    default:
      throw new ApiError(404, "invalid_code", "Code Premium invalide.");
  }
});

// --- Administration des codes Premium -------------------------------------
export const adminPremiumRoutes = new Hono<AppEnv>();
adminPremiumRoutes.use("*", requireAdmin);

adminPremiumRoutes.get("/premium-codes", async (c) => {
  const db = c.get("db");
  await db.query(
    `UPDATE infoboule.premium_codes SET status = 'expired'
      WHERE status = 'unused' AND activation_deadline <= now()`,
  );
  const status = c.req.query("status") ?? "";
  if (status !== "" && !["unused", "redeemed", "revoked", "expired"].includes(status)) {
    throw new ApiError(400, "validation_error", "Statut invalide.");
  }
  const { rows } = await db.query<{
    id: string;
    code_hint: string;
    duration_days: 60 | 365;
    status: "unused" | "redeemed" | "revoked" | "expired";
    created_at: Date;
    activation_deadline: Date;
    activated_at: Date | null;
    subscription_end_at: Date | null;
    revoked_at: Date | null;
    revoke_reason: string | null;
    activated_by_username: string | null;
  }>(
    `SELECT pc.id, pc.code_hint, pc.duration_days, pc.status, pc.created_at, pc.activation_deadline,
            pc.activated_at, pc.subscription_end_at, pc.revoked_at, pc.revoke_reason,
            u.username::text AS activated_by_username
       FROM infoboule.premium_codes pc
       LEFT JOIN infoboule.users u ON u.id = pc.activated_by
      WHERE ($1::text = '' OR pc.status = $1)
      ORDER BY pc.created_at DESC
      LIMIT 300`,
    [status],
  );
  return c.json({
    codes: rows.map((row) => ({
      id: row.id,
      hint: row.code_hint,
      durationDays: row.duration_days,
      status: row.status,
      createdAt: iso(row.created_at),
      activationDeadline: iso(row.activation_deadline),
      activatedAt: iso(row.activated_at),
      activatedByUsername: row.activated_by_username,
      subscriptionEndAt: iso(row.subscription_end_at),
      revokedAt: iso(row.revoked_at),
      revokeReason: row.revoke_reason,
    })),
  });
});

adminPremiumRoutes.post("/premium-codes", async (c) => {
  const db = c.get("db");
  const body = await parseBody(
    c,
    z.object({
      durationDays: z.union([z.literal(60), z.literal(365)]),
      count: z.number().int().min(1).max(100).optional(),
    }),
  );
  const count = body.count ?? 1;
  const created: Array<{
    id: string;
    code: string;
    durationDays: number;
    activationDeadline: string | null;
  }> = [];
  await withTransaction(db, async () => {
    for (let i = 0; i < count; i += 1) {
      let inserted: { id: string; activation_deadline: Date } | null = null;
      for (let attempt = 0; attempt < 6 && !inserted; attempt += 1) {
        const plain = generatePremiumCode();
        const hash = await hashPremiumCode(c.env, plain);
        try {
          const { rows } = await db.query<{ id: string; activation_deadline: Date }>(
            `INSERT INTO infoboule.premium_codes
               (code_hash, code_hint, duration_days, created_by, activation_deadline)
             VALUES ($1::bytea, $2, $3, $4, now() + interval '90 days')
             RETURNING id, activation_deadline`,
            [toBytea(hash), plain.slice(-4), body.durationDays, c.get("user")?.id ?? null],
          );
          if (rows[0]) {
            inserted = rows[0];
            created.push({
              id: rows[0].id,
              code: formatPremiumCode(plain),
              durationDays: body.durationDays,
              activationDeadline: iso(rows[0].activation_deadline),
            });
          }
        } catch (error) {
          if (pgError(error).code !== "23505") throw error;
        }
      }
      if (!inserted) {
        throw new ApiError(500, "code_generation_failed", "Impossible de générer un code unique.");
      }
    }
    await audit(db, {
      category: "premium",
      action: "premium.codes_generated",
      actorUserId: c.get("user")?.id ?? null,
      targetType: "premium_code",
      metadata: { count, durationDays: body.durationDays },
      ipHash: auditIp(c),
    });
  });
  return c.json({ codes: created }, 201);
});

adminPremiumRoutes.post("/premium-codes/:id/revoke", async (c) => {
  const db = c.get("db");
  const id = assertUuid(c.req.param("id"));
  const body = await parseBody(
    c,
    z.object({ reason: z.string().trim().max(300).nullable().optional() }),
  );
  const { rows } = await db.query<{ status: string }>(
    `SELECT status FROM infoboule.premium_codes WHERE id = $1 FOR UPDATE`,
    [id],
  );
  const code = rows[0];
  if (!code) throw notFound("Code Premium introuvable.");
  if (code.status !== "unused") {
    throw new ApiError(
      409,
      "code_not_revocable",
      "Seul un code non utilisé et non expiré peut être révoqué avant activation.",
    );
  }
  await db.query(
    `UPDATE infoboule.premium_codes
        SET status = 'revoked', revoked_at = now(), revoked_by = $2, revoke_reason = $3
      WHERE id = $1`,
    [id, c.get("user")?.id ?? null, body.reason && body.reason.length > 0 ? body.reason : null],
  );
  await audit(db, {
    category: "premium",
    action: "premium.code_revoked",
    actorUserId: c.get("user")?.id ?? null,
    targetType: "premium_code",
    targetId: id,
    metadata: { reason: body.reason ?? null },
    ipHash: auditIp(c),
  });
  return c.json({ ok: true });
});

adminPremiumRoutes.get("/premium-grants", async (c) => {
  const db = c.get("db");
  const { rows } = await db.query<{
    id: string;
    username: string;
    days: number;
    starts_at: Date;
    ends_at: Date;
    created_at: Date;
    code_hint: string | null;
  }>(
    `SELECT g.id, u.username::text AS username, g.days, g.starts_at, g.ends_at, g.created_at,
            pc.code_hint
       FROM infoboule.premium_grants g
       JOIN infoboule.users u ON u.id = g.user_id
       LEFT JOIN infoboule.premium_codes pc ON pc.id = g.code_id
      ORDER BY g.created_at DESC
      LIMIT 200`,
  );
  return c.json({
    grants: rows.map((row) => ({
      id: row.id,
      username: row.username,
      days: row.days,
      startsAt: iso(row.starts_at),
      endsAt: iso(row.ends_at),
      createdAt: iso(row.created_at),
      codeHint: row.code_hint,
    })),
  });
});
