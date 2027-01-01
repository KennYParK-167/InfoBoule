import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import {
  DELETE_ACCOUNT_CONFIRMATION,
  MIN_AGE_YEARS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SEX_VALUES,
  DISPLAY_NAME_PATTERN,
  USERNAME_PATTERN,
} from "../../shared/constants";
import type { AppEnv } from "../types";
import { withTransaction } from "../db/client";
import { requireAuth } from "../middleware";
import { audit } from "../lib/audit";
import { toBytea } from "../lib/bytea";
import { generateRecoveryCode, hashRecoveryCode } from "../lib/codes";
import { ApiError, notFound } from "../lib/errors";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "../lib/password";
import {
  assertNoActiveSession,
  clearSessionCookie,
  clearTwofaCookie,
  createSession,
  loadAuthUser,
  readTwofaPendingToken,
  revokeAllSessions,
  serializeSessionUser,
  setSessionCookie,
  setTwofaPendingCookie,
  TWOFA_COOKIE,
} from "../lib/session";
import { storageDelete } from "../lib/storage";
import { pgError, parseBody } from "../lib/validation";
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  verifyTotp,
} from "../lib/totp";
import {
  clearThrottle,
  getThrottleLock,
  registerThrottleAttempt,
  THROTTLE,
} from "../lib/throttle";
import type { Client } from "pg";

const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`)
  .max(PASSWORD_MAX_LENGTH, `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX_LENGTH} caractères.`);

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Le pseudonyme doit contenir entre 3 et 30 caractères.")
    .max(30, "Le pseudonyme doit contenir entre 3 et 30 caractères.")
    .regex(USERNAME_PATTERN, "Le pseudonyme accepte uniquement lettres, chiffres, tirets et tirets bas."),
  displayName: z
    .string()
    .trim()
    .min(3, "Le nom affiché doit contenir entre 3 et 30 caractères.")
    .max(30, "Le nom affiché doit contenir entre 3 et 30 caractères.")
    .regex(DISPLAY_NAME_PATTERN, "Le nom affiché contient des caractères non autorisés."),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date de naissance invalide."),
  sex: z.enum(SEX_VALUES),
  password: passwordSchema,
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Identifiant requis.").max(60),
  password: z.string().min(1, "Mot de passe requis.").max(PASSWORD_MAX_LENGTH),
});

const codeSchema = z.object({
  code: z.string().trim().min(4, "Code requis.").max(40),
});

function calculateAge(birthDate: string, now = new Date()): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  let age = now.getUTCFullYear() - year;
  const beforeBirthday =
    now.getUTCMonth() < month - 1 || (now.getUTCMonth() === month - 1 && now.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

function auditIp(c: Context<AppEnv>): Uint8Array | null {
  const ipHash = c.get("ipHash");
  return ipHash && ipHash.length > 0 ? ipHash : null;
}

async function issueRecoveryCodes(client: Client, userId: string): Promise<string[]> {
  const codes: string[] = [];
  const hashes: Uint8Array[] = [];
  while (codes.length < 10) {
    const code = generateRecoveryCode();
    const hash = await hashRecoveryCode(code);
    const hex = toBytea(hash);
    if (hashes.some((existing) => toBytea(existing) === hex)) continue;
    hashes.push(hash);
    codes.push(code);
  }
  await client.query(`DELETE FROM infoboule.recovery_codes WHERE user_id = $1`, [userId]);
  for (const hash of hashes) {
    await client.query(
      `INSERT INTO infoboule.recovery_codes (user_id, code_hash) VALUES ($1, $2::bytea)`,
      [userId, toBytea(hash)],
    );
  }
  return codes;
}

async function consumeRecoveryCode(client: Client, userId: string, code: string): Promise<boolean> {
  const hash = await hashRecoveryCode(code);
  const { rowCount } = await client.query(
    `UPDATE infoboule.recovery_codes
        SET used_at = now()
      WHERE user_id = $1 AND code_hash = $2::bytea AND used_at IS NULL`,
    [userId, toBytea(hash)],
  );
  return (rowCount ?? 0) > 0;
}

function retryMessage(retryAfter: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfter / 60));
  return `Trop de tentatives. Réessayez dans ${minutes} minute${minutes > 1 ? "s" : ""}.`;
}

export const authRoutes = new Hono<AppEnv>();

// --- Inscription ----------------------------------------------------------
authRoutes.post("/register", async (c) => {
  const db = c.get("db");
  const ipKey = `register:ip:${c.get("ipKey")}`;
  const lock = await getThrottleLock(db, ipKey);
  if (lock > 0) {
    throw new ApiError(429, "rate_limited", retryMessage(lock), { retryAfter: lock });
  }
  const attempt = await registerThrottleAttempt(db, ipKey, THROTTLE.register);
  if (attempt.locked) {
    throw new ApiError(429, "rate_limited", retryMessage(attempt.retryAfter), {
      retryAfter: attempt.retryAfter,
    });
  }

  const body = await parseBody(c, registerSchema);

  const setting = await db.query<{ value: boolean }>(
    `SELECT value FROM infoboule.settings WHERE key = 'registration.enabled'`,
  );
  if (setting.rows[0] && setting.rows[0].value === false) {
    throw new ApiError(403, "registration_disabled", "Les inscriptions sont momentanément fermées.");
  }

  const age = calculateAge(body.birthDate);
  if (age === null || age > 120) {
    throw new ApiError(400, "validation_error", "Date de naissance invalide.");
  }
  if (age < MIN_AGE_YEARS) {
    throw new ApiError(
      400,
      "age_requirement",
      `Vous devez avoir au moins ${MIN_AGE_YEARS} ans pour créer un compte.`,
    );
  }
  if (body.username.toLowerCase() === body.displayName.toLowerCase()) {
    throw new ApiError(400, "name_must_differ", "Le nom affiché doit être différent du pseudonyme.");
  }

  const passwordHash = await hashPassword(body.password);
  let userId = "";
  const recoveryCodes = await withTransaction(db, async () => {
    let inserted: { id: string };
    try {
      const result = await db.query<{ id: string }>(
        `INSERT INTO infoboule.users (username, password_hash, display_name, birth_date, sex)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [body.username, passwordHash, body.displayName, body.birthDate, body.sex],
      );
      inserted = result.rows[0]!;
    } catch (error) {
      const { code, constraint } = pgError(error);
      if (code === "23505" && constraint === "users_username_key") {
        throw new ApiError(409, "username_taken", "Ce pseudonyme est déjà utilisé.");
      }
      if (code === "23505" && constraint === "users_display_name_key") {
        throw new ApiError(409, "display_name_taken", "Ce nom affiché est déjà utilisé.");
      }
      if (code === "23514" && constraint === "users_username_display_name_distinct") {
        throw new ApiError(400, "name_must_differ", "Le nom affiché doit être différent du pseudonyme.");
      }
      throw error;
    }
    userId = inserted.id;
    const codes = await issueRecoveryCodes(db, userId);
    const created = await createSession(db, { id: userId, role: "member" }, auditIp(c), c.req.header("user-agent") ?? null);
    await audit(db, {
      category: "auth",
      action: "auth.register",
      actorUserId: userId,
      targetType: "user",
      targetId: userId,
      ipHash: auditIp(c),
    });
    setSessionCookie(c, c.env, created.token, created.session.absoluteExpiresAt);
    c.set("session", { id: "", ...created.session });
    return codes;
  });

  const user = await loadAuthUser(db, userId);
  if (!user) throw new ApiError(500, "internal_error", "Compte introuvable après création.");
  return c.json({ user: serializeSessionUser(c.env, user, c.get("session")!), recoveryCodes }, 201);
});

// --- Connexion ------------------------------------------------------------
async function recordLoginFailure(
  c: Context<AppEnv>,
  userKey: string,
  ipKey: string,
  userId: string | null,
): Promise<never> {
  const db = c.get("db");
  const userAttempt = await registerThrottleAttempt(db, userKey, THROTTLE.loginUser);
  await registerThrottleAttempt(db, ipKey, THROTTLE.loginIp);
  await audit(db, {
    category: "auth",
    action: "auth.login_failed",
    actorUserId: userId,
    ipHash: auditIp(c),
  });
  if (userAttempt.locked) {
    throw new ApiError(429, "rate_limited", retryMessage(userAttempt.retryAfter), {
      retryAfter: userAttempt.retryAfter,
    });
  }
  throw new ApiError(401, "invalid_credentials", "Identifiant ou mot de passe incorrect.");
}

authRoutes.post("/login", async (c) => {
  const db = c.get("db");
  const ipKey = `login:ip:${c.get("ipKey")}`;
  const ipLock = await getThrottleLock(db, ipKey);
  if (ipLock > 0) {
    throw new ApiError(429, "rate_limited", retryMessage(ipLock), { retryAfter: ipLock });
  }
  const body = await parseBody(c, loginSchema);
  const userKey = `login:user:${body.identifier.toLowerCase()}`;
  const userLock = await getThrottleLock(db, userKey);
  if (userLock > 0) {
    throw new ApiError(429, "rate_limited", retryMessage(userLock), { retryAfter: userLock });
  }

  const { rows } = await db.query<{
    id: string;
    password_hash: string;
    account_status: "active" | "suspended";
    role: "member" | "admin";
    totp_enabled_at: Date | null;
    totp_secret_enc: string | null;
  }>(
    `SELECT id, password_hash, account_status, role, totp_enabled_at, totp_secret_enc
       FROM infoboule.users WHERE username = $1`,
    [body.identifier],
  );
  const row = rows[0];
  if (!row) {
    await verifyAgainstDummy(body.password);
    return recordLoginFailure(c, userKey, ipKey, null);
  }
  const valid = await verifyPassword(body.password, row.password_hash);
  if (!valid) {
    return recordLoginFailure(c, userKey, ipKey, row.id);
  }
  if (row.account_status !== "active") {
    await audit(db, {
      category: "auth",
      action: "auth.login_blocked_suspended",
      actorUserId: row.id,
      ipHash: auditIp(c),
    });
    throw new ApiError(403, "account_suspended", "Ce compte est suspendu.");
  }

  await clearThrottle(db, userKey);
  await assertNoActiveSession(db, row.id);

  if (row.totp_enabled_at && row.totp_secret_enc) {
    await setTwofaPendingCookie(c, c.env, row.id);
    return c.json({ requires2fa: true });
  }

  const created = await createSession(
    db,
    { id: row.id, role: row.role },
    auditIp(c),
    c.req.header("user-agent") ?? null,
  );
  await clearThrottle(db, userKey);
  await audit(db, {
    category: "auth",
    action: "auth.login",
    actorUserId: row.id,
    ipHash: auditIp(c),
    metadata: { twofa: false },
  });
  setSessionCookie(c, c.env, created.token, created.session.absoluteExpiresAt);
  const user = await loadAuthUser(db, row.id);
  if (!user) throw new ApiError(500, "internal_error", "Compte introuvable.");
  return c.json({ user: serializeSessionUser(c.env, user, created.session) });
});

authRoutes.post("/login/totp", async (c) => {
  const db = c.get("db");
  const pending = await readTwofaPendingToken(c.env, getCookie(c, TWOFA_COOKIE));
  if (!pending) {
    throw new ApiError(401, "twofa_expired", "Vérification expirée. Reconnectez-vous.");
  }
  const pendingKey = `totp:user:${pending.userId}`;
  const lock = await getThrottleLock(db, pendingKey);
  if (lock > 0) {
    throw new ApiError(429, "rate_limited", retryMessage(lock), { retryAfter: lock });
  }
  const body = await parseBody(c, codeSchema);
  const { rows } = await db.query<{
    id: string;
    username: string;
    role: "member" | "admin";
    account_status: "active" | "suspended";
    totp_enabled_at: Date | null;
    totp_secret_enc: string | null;
  }>(
    `SELECT id, username, role, account_status, totp_enabled_at, totp_secret_enc
       FROM infoboule.users WHERE id = $1`,
    [pending.userId],
  );
  const row = rows[0];
  if (!row || !row.totp_enabled_at || !row.totp_secret_enc) {
    clearTwofaCookie(c, c.env);
    throw new ApiError(401, "twofa_expired", "Vérification expirée. Reconnectez-vous.");
  }
  if (row.account_status !== "active") {
    throw new ApiError(403, "account_suspended", "Ce compte est suspendu.");
  }
  await assertNoActiveSession(db, row.id);

  const rawCode = body.code.replace(/\s+/g, "");
  let method: "totp" | "recovery_code" | null = null;
  if (/^\d{6}$/.test(rawCode)) {
    const secret = await decryptTotpSecret(c.env.TOTP_ENCRYPTION_KEY, row.totp_secret_enc);
    if (await verifyTotp(secret, rawCode)) method = "totp";
  } else {
    const consumed = await consumeRecoveryCode(db, row.id, rawCode);
    if (consumed) method = "recovery_code";
  }
  if (!method) {
    const attempt = await registerThrottleAttempt(db, pendingKey, THROTTLE.loginUser);
    await audit(db, {
      category: "security",
      action: "auth.2fa_failed",
      actorUserId: row.id,
      ipHash: auditIp(c),
    });
    if (attempt.locked) {
      throw new ApiError(429, "rate_limited", retryMessage(attempt.retryAfter), {
        retryAfter: attempt.retryAfter,
      });
    }
    throw new ApiError(401, "invalid_code", "Code invalide.");
  }

  await clearThrottle(db, pendingKey);
  clearTwofaCookie(c, c.env);
  const created = await createSession(
    db,
    { id: row.id, role: row.role },
    auditIp(c),
    c.req.header("user-agent") ?? null,
  );
  await audit(db, {
    category: method === "recovery_code" ? "security" : "auth",
    action: method === "recovery_code" ? "auth.recovery_used" : "auth.login",
    actorUserId: row.id,
    ipHash: auditIp(c),
    metadata: { twofa: true, method, context: "login" },
  });
  setSessionCookie(c, c.env, created.token, created.session.absoluteExpiresAt);
  const user = await loadAuthUser(db, row.id);
  if (!user) throw new ApiError(500, "internal_error", "Compte introuvable.");
  return c.json({ user: serializeSessionUser(c.env, user, created.session) });
});

// --- Session courante -----------------------------------------------------
authRoutes.get("/me", (c) => {
  const user = c.get("user");
  const session = c.get("session");
  if (!user || !session) return c.json({ user: null });
  return c.json({
    user: serializeSessionUser(c.env, user, {
      expiresAt: session.expiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    }),
  });
});

authRoutes.post("/logout", async (c) => {
  const db = c.get("db");
  const rawUser = c.get("user");
  if (rawUser) {
    await revokeAllSessions(db, rawUser.id, "logout");
    await audit(db, {
      category: "auth",
      action: "auth.logout",
      actorUserId: rawUser.id,
      ipHash: auditIp(c),
    });
  }
  clearSessionCookie(c, c.env);
  clearTwofaCookie(c, c.env);
  return c.json({ ok: true });
});

// --- Double authentification ---------------------------------------------
authRoutes.post("/2fa/setup", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(c, z.object({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH) }));
  const { rows } = await db.query<{ password_hash: string }>(
    `SELECT password_hash FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const valid = rows[0] ? await verifyPassword(body.password, rows[0].password_hash) : false;
  if (!valid) throw new ApiError(401, "invalid_password", "Mot de passe incorrect.");

  const secret = generateTotpSecret();
  const encrypted = await encryptTotpSecret(c.env.TOTP_ENCRYPTION_KEY, secret);
  await db.query(
    `UPDATE infoboule.users SET totp_secret_enc = $2, totp_enabled_at = NULL WHERE id = $1`,
    [user.id, encrypted],
  );
  await audit(db, {
    category: "security",
    action: "auth.2fa_setup_started",
    actorUserId: user.id,
    ipHash: auditIp(c),
  });
  return c.json({
    secret,
    otpauthUri: buildOtpAuthUri(c.env.TOTP_ISSUER, user.username, secret),
  });
});

authRoutes.post("/2fa/enable", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(c, codeSchema);
  const { rows } = await db.query<{ totp_secret_enc: string | null }>(
    `SELECT totp_secret_enc FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const stored = rows[0]?.totp_secret_enc;
  if (!stored) throw new ApiError(400, "twofa_not_setup", "Aucune configuration 2FA en attente.");
  const secret = await decryptTotpSecret(c.env.TOTP_ENCRYPTION_KEY, stored);
  if (!(await verifyTotp(secret, body.code.replace(/\s+/g, "")))) {
    throw new ApiError(400, "invalid_code", "Code invalide.");
  }
  const recoveryCodes = await withTransaction(db, async () => {
    await db.query(`UPDATE infoboule.users SET totp_enabled_at = now() WHERE id = $1`, [user.id]);
    const codes = await issueRecoveryCodes(db, user.id);
    await audit(db, {
      category: "security",
      action: "auth.2fa_enabled",
      actorUserId: user.id,
      ipHash: auditIp(c),
    });
    return codes;
  });
  const fresh = await loadAuthUser(db, user.id);
  if (!fresh) throw new ApiError(500, "internal_error", "Compte introuvable.");
  const session = c.get("session")!;
  return c.json({
    user: serializeSessionUser(c.env, fresh, {
      expiresAt: session.expiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    }),
    recoveryCodes,
  });
});

authRoutes.post("/2fa/disable", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  if (user.role === "admin") {
    throw new ApiError(
      403,
      "twofa_required_for_admin",
      "La double authentification est obligatoire pour les comptes administrateurs.",
    );
  }
  const body = await parseBody(
    c,
    z.object({
      password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
      code: z.string().trim().min(6).max(6),
    }),
  );
  const { rows } = await db.query<{ password_hash: string; totp_secret_enc: string | null }>(
    `SELECT password_hash, totp_secret_enc FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const row = rows[0];
  if (!row || !row.totp_secret_enc) {
    throw new ApiError(400, "twofa_not_enabled", "La double authentification n'est pas activée.");
  }
  if (!(await verifyPassword(body.password, row.password_hash))) {
    throw new ApiError(401, "invalid_password", "Mot de passe incorrect.");
  }
  const secret = await decryptTotpSecret(c.env.TOTP_ENCRYPTION_KEY, row.totp_secret_enc);
  if (!(await verifyTotp(secret, body.code))) {
    throw new ApiError(400, "invalid_code", "Code invalide.");
  }
  await db.query(
    `UPDATE infoboule.users SET totp_secret_enc = NULL, totp_enabled_at = NULL WHERE id = $1`,
    [user.id],
  );
  await audit(db, {
    category: "security",
    action: "auth.2fa_disabled",
    actorUserId: user.id,
    ipHash: auditIp(c),
  });
  const fresh = await loadAuthUser(db, user.id);
  if (!fresh) throw new ApiError(500, "internal_error", "Compte introuvable.");
  const session = c.get("session")!;
  return c.json({
    user: serializeSessionUser(c.env, fresh, {
      expiresAt: session.expiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    }),
  });
});

// --- Codes de récupération ------------------------------------------------
authRoutes.post("/recovery-codes/regenerate", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(c, z.object({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH) }));
  const { rows } = await db.query<{ password_hash: string }>(
    `SELECT password_hash FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const valid = rows[0] ? await verifyPassword(body.password, rows[0].password_hash) : false;
  if (!valid) throw new ApiError(401, "invalid_password", "Mot de passe incorrect.");
  const recoveryCodes = await withTransaction(db, async () => {
    const codes = await issueRecoveryCodes(db, user.id);
    await audit(db, {
      category: "security",
      action: "auth.recovery_codes_regenerated",
      actorUserId: user.id,
      ipHash: auditIp(c),
    });
    return codes;
  });
  const fresh = await loadAuthUser(db, user.id);
  if (!fresh) throw new ApiError(500, "internal_error", "Compte introuvable.");
  const session = c.get("session")!;
  return c.json({
    recoveryCodes,
    user: serializeSessionUser(c.env, fresh, {
      expiresAt: session.expiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    }),
  });
});

// --- Mot de passe ---------------------------------------------------------
authRoutes.post("/password", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(
    c,
    z.object({
      currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
      newPassword: passwordSchema,
    }),
  );
  const { rows } = await db.query<{ password_hash: string }>(
    `SELECT password_hash FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const valid = rows[0] ? await verifyPassword(body.currentPassword, rows[0].password_hash) : false;
  if (!valid) throw new ApiError(401, "invalid_password", "Mot de passe actuel incorrect.");
  if (body.currentPassword === body.newPassword) {
    throw new ApiError(400, "same_password", "Le nouveau mot de passe doit être différent de l'actuel.");
  }
  const hash = await hashPassword(body.newPassword);
  await withTransaction(db, async () => {
    await db.query(`UPDATE infoboule.users SET password_hash = $2 WHERE id = $1`, [user.id, hash]);
    await revokeAllSessions(db, user.id, "password_change");
    await audit(db, {
      category: "security",
      action: "auth.password_changed",
      actorUserId: user.id,
      ipHash: auditIp(c),
    });
  });
  clearSessionCookie(c, c.env);
  return c.json({ ok: true });
});

// --- Suppression définitive du compte -------------------------------------
authRoutes.post("/delete-account", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(
    c,
    z.object({
      password: z.string().min(1, "Mot de passe requis.").max(PASSWORD_MAX_LENGTH),
      confirmation: z.string().trim(),
      code: z.string().trim().min(4).max(40).optional(),
    }),
  );
  if (body.confirmation !== DELETE_ACCOUNT_CONFIRMATION) {
    throw new ApiError(
      400,
      "confirmation_mismatch",
      `Saisissez « ${DELETE_ACCOUNT_CONFIRMATION} » pour confirmer la suppression du compte.`,
    );
  }
  const throttleKey = `delete-account:user:${user.id}`;
  const lock = await getThrottleLock(db, throttleKey);
  if (lock > 0) {
    throw new ApiError(429, "rate_limited", retryMessage(lock), { retryAfter: lock });
  }
  const failDeletion = async (code: string, message: string): Promise<never> => {
    const attempt = await registerThrottleAttempt(db, throttleKey, THROTTLE.loginUser);
    await audit(db, {
      category: "auth",
      action: "auth.account_delete_failed",
      actorUserId: user.id,
      targetType: "user",
      targetId: user.id,
      ipHash: auditIp(c),
    });
    if (attempt.locked) {
      throw new ApiError(429, "rate_limited", retryMessage(attempt.retryAfter), {
        retryAfter: attempt.retryAfter,
      });
    }
    throw new ApiError(401, code, message);
  };

  const { rows } = await db.query<{
    username: string;
    password_hash: string;
    avatar_key: string | null;
    totp_enabled_at: Date | null;
    totp_secret_enc: string | null;
  }>(
    `SELECT username::text AS username, password_hash, avatar_key, totp_enabled_at, totp_secret_enc
       FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const row = rows[0];
  if (!row) throw notFound("Compte introuvable.");
  if (!(await verifyPassword(body.password, row.password_hash))) {
    return failDeletion("invalid_password", "Mot de passe incorrect.");
  }
  if (user.role === "admin") {
    const otherAdmins = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM infoboule.users
        WHERE role = 'admin' AND account_status = 'active' AND id <> $1`,
      [user.id],
    );
    if ((otherAdmins.rows[0]?.count ?? 0) === 0) {
      throw new ApiError(
        409,
        "last_admin",
        "Impossible de supprimer le dernier administrateur actif du site.",
      );
    }
  }
  if (row.totp_enabled_at) {
    const rawCode = (body.code ?? "").replace(/\s+/g, "");
    if (!rawCode) {
      throw new ApiError(400, "code_required", "Code de vérification à deux facteurs requis.");
    }
    let verified = false;
    if (/^\d{6}$/.test(rawCode) && row.totp_secret_enc) {
      const secret = await decryptTotpSecret(c.env.TOTP_ENCRYPTION_KEY, row.totp_secret_enc);
      verified = await verifyTotp(secret, rawCode);
    } else {
      verified = await consumeRecoveryCode(db, user.id, rawCode);
    }
    if (!verified) {
      return failDeletion("invalid_code", "Code de vérification invalide.");
    }
  }

  await withTransaction(db, async () => {
    if (user.role === "admin") {
      const admins = await db.query<{ id: string }>(
        `SELECT id FROM infoboule.users WHERE role = 'admin' AND account_status = 'active' FOR UPDATE`,
      );
      if (!admins.rows.some((admin) => admin.id !== user.id)) {
        throw new ApiError(
          409,
          "last_admin",
          "Impossible de supprimer le dernier administrateur actif du site.",
        );
      }
    }
    await db.query(
      `UPDATE infoboule.comments
          SET status = 'deleted',
              deleted_at = COALESCE(deleted_at, now()),
              deleted_by = NULL,
              body = '[Commentaire supprimé]'
        WHERE user_id = $1`,
      [user.id],
    );
    await audit(db, {
      category: "auth",
      action: "auth.account_deleted",
      actorUserId: user.id,
      targetType: "user",
      targetId: user.id,
      metadata: { username: row.username },
      ipHash: auditIp(c),
    });
    await clearThrottle(db, throttleKey);
    await db.query(`DELETE FROM infoboule.users WHERE id = $1`, [user.id]);
  });
  if (row.avatar_key) await storageDelete(c.env, "avatars", row.avatar_key);
  clearSessionCookie(c, c.env);
  clearTwofaCookie(c, c.env);
  return c.json({ ok: true });
});

// --- Réinitialisation par code de récupération ----------------------------
authRoutes.post("/recovery/reset", async (c) => {
  const db = c.get("db");
  const body = await parseBody(
    c,
    z.object({
      identifier: z.string().trim().min(1).max(60),
      recoveryCode: z.string().trim().min(8).max(40),
      newPassword: passwordSchema,
    }),
  );
  const ipKey = `reset:ip:${c.get("ipKey")}`;
  const userKey = `reset:user:${body.identifier.toLowerCase()}`;
  for (const key of [ipKey, userKey]) {
    const lock = await getThrottleLock(db, key);
    if (lock > 0) {
      throw new ApiError(429, "rate_limited", retryMessage(lock), { retryAfter: lock });
    }
  }

  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM infoboule.users WHERE username = $1`,
    [body.identifier],
  );
  const user = rows[0];
  let success = false;
  if (user) {
    const newHash = await hashPassword(body.newPassword);
    success = await withTransaction(db, async () => {
      const consumed = await consumeRecoveryCode(db, user.id, body.recoveryCode);
      if (!consumed) return false;
      await db.query(`UPDATE infoboule.users SET password_hash = $2 WHERE id = $1`, [
        user.id,
        newHash,
      ]);
      await revokeAllSessions(db, user.id, "recovery");
      await audit(db, {
        category: "security",
        action: "auth.password_reset",
        actorUserId: user.id,
        ipHash: auditIp(c),
      });
      return true;
    });
  }
  if (!success) {
    await registerThrottleAttempt(db, ipKey, THROTTLE.reset);
    await registerThrottleAttempt(db, userKey, THROTTLE.resetUser);
    await audit(db, {
      category: "security",
      action: "auth.password_reset_failed",
      actorUserId: user?.id ?? null,
      ipHash: auditIp(c),
    });
    throw new ApiError(400, "invalid_recovery", "Identifiant ou code de récupération invalide.");
  }
  await clearThrottle(db, ipKey);
  await clearThrottle(db, userKey);
  return c.json({ ok: true });
});
