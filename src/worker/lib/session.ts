import type { Client } from "pg";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { PremiumLabel, Role, SexValue } from "../../shared/constants";
import type { SessionInfo, SessionUser } from "../../shared/types";
import type { AppEnv, AuthSession, AuthUser } from "../types";
import type { Env } from "../env";
import { hashIp, hmacSha256, randomToken, secretKeyFromBase64, sha256, timingSafeEqualString, bytesToBase64Url } from "./crypto";
import { toBytea } from "./bytea";
import { ApiError } from "./errors";
import { pgError } from "./validation";
import { publicAvatarUrl } from "./storage";

export const SESSION_COOKIE = "ib_session";
export const TWOFA_COOKIE = "ib_2fa";

const MEMBER_IDLE = "14 days";
const MEMBER_ABSOLUTE = "30 days";
const ADMIN_IDLE = "2 hours";
const ADMIN_ABSOLUTE = "12 hours";

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function isSecureCookie(env: Env): boolean {
  return env.APP_ENV === "production" || env.APP_URL.startsWith("https://");
}

export function getClientIp(c: Context): string {
  return (
    c.req.header("cf-connecting-ip") ??
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    "0.0.0.0"
  );
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  birth_date: string;
  sex: SexValue;
  role: Role;
  account_status: "active" | "suspended";
  premium_until: Date | string | null;
  profile_visibility: "public" | "private";
  bio: string | null;
  status_text: string | null;
  avatar_key: string | null;
  totp_enabled_at: Date | string | null;
  created_at: Date | string;
  recovery_remaining: number;
  last_code_days: number | null;
}

const USER_COLUMNS = `
  u.id,
  u.username::text AS username,
  u.display_name::text AS display_name,
  to_char(u.birth_date, 'YYYY-MM-DD') AS birth_date,
  u.sex,
  u.role,
  u.account_status,
  u.premium_until,
  u.profile_visibility,
  u.bio,
  u.status_text,
  u.avatar_key,
  u.totp_enabled_at,
  u.created_at,
  (SELECT count(*)::int FROM infoboule.recovery_codes rc
    WHERE rc.user_id = u.id AND rc.used_at IS NULL) AS recovery_remaining,
  (SELECT pc.duration_days FROM infoboule.premium_codes pc
    WHERE pc.activated_by = u.id
    ORDER BY pc.activated_at DESC NULLS LAST LIMIT 1) AS last_code_days
`;

function computePremiumLabel(premiumUntil: string | null, lastCodeDays: number | null): PremiumLabel | null {
  if (!premiumUntil || new Date(premiumUntil).getTime() <= Date.now()) return null;
  if (lastCodeDays === 365) return "VIP (1 an)";
  return "Premium (60J)";
}

function mapUser(row: UserRow): AuthUser {
  const premiumUntil = iso(row.premium_until);
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    birthDate: row.birth_date,
    sex: row.sex,
    role: row.role,
    accountStatus: row.account_status,
    premiumUntil,
    profileVisibility: row.profile_visibility,
    bio: row.bio,
    statusText: row.status_text,
    avatarKey: row.avatar_key,
    totpEnabled: Boolean(row.totp_enabled_at),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    premiumLabel: computePremiumLabel(premiumUntil, row.last_code_days),
    recoveryCodesRemaining: Number(row.recovery_remaining ?? 0),
  };
}

/** Charge le profil applicatif complet d'un utilisateur. */
export async function loadAuthUser(client: Client, userId: string): Promise<AuthUser | null> {
  const { rows } = await client.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM infoboule.users u WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0];
  return row ? mapUser(row) : null;
}

/** Sérialise l'utilisateur pour l'API (profil + session courante). */
export function serializeSessionUser(env: Env, user: AuthUser, session: SessionInfo): SessionUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    sex: user.sex,
    role: user.role,
    premiumUntil: user.premiumUntil,
    premiumLabel: user.premiumLabel,
    profileVisibility: user.profileVisibility,
    bio: user.bio,
    statusText: user.statusText,
    avatarUrl: publicAvatarUrl(env, user.avatarKey),
    totpEnabled: user.totpEnabled,
    needs2faSetup: user.role === "admin" && !user.totpEnabled,
    createdAt: user.createdAt,
    recoveryCodesRemaining: user.recoveryCodesRemaining,
    session,
  };
}

export function setSessionCookie(c: Context, env: Env, token: string, absoluteExpiresAt: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecureCookie(env),
    sameSite: "Lax",
    path: "/",
    expires: new Date(absoluteExpiresAt),
  });
}

export function clearSessionCookie(c: Context, env: Env): void {
  deleteCookie(c, SESSION_COOKIE, {
    httpOnly: true,
    secure: isSecureCookie(env),
    sameSite: "Lax",
    path: "/",
  });
}

export function clearTwofaCookie(c: Context, env: Env): void {
  deleteCookie(c, TWOFA_COOKIE, {
    httpOnly: true,
    secure: isSecureCookie(env),
    sameSite: "Lax",
    path: "/",
  });
}

interface ActiveSessionRow {
  id: string;
  expires_at: Date | string;
  absolute_expires_at: Date | string;
}

/**
 * Refuse une nouvelle connexion si une session active existe déjà sur le compte.
 * Une session active mais expirée (inactivité ou durée absolue) est révoquée puis
 * la connexion est autorisée.
 */
export async function assertNoActiveSession(client: Client, userId: string): Promise<void> {
  const { rows } = await client.query<ActiveSessionRow>(
    `SELECT id, expires_at, absolute_expires_at
       FROM infoboule.sessions
      WHERE user_id = $1 AND is_active
      FOR UPDATE`,
    [userId],
  );
  const existing = rows[0];
  if (!existing) return;
  const now = Date.now();
  const expired =
    new Date(existing.expires_at).getTime() <= now ||
    new Date(existing.absolute_expires_at).getTime() <= now;
  if (expired) {
    await client.query(
      `UPDATE infoboule.sessions
          SET is_active = false, revoked_at = now(), revoked_reason = 'expired'
        WHERE id = $1`,
      [existing.id],
    );
    return;
  }
  throw new ApiError(
    409,
    "session_active",
    "Une session est déjà active sur ce compte. Fermez-la depuis l'appareil connecté, ou utilisez un code de récupération pour réinitialiser l'accès.",
  );
}

export interface CreatedSession {
  token: string;
  session: SessionInfo;
}

/** Crée l'unique session active du compte et pose le cookie de session. */
export async function createSession(
  client: Client,
  user: { id: string; role: Role },
  ipHash: Uint8Array | null,
  userAgent: string | null,
): Promise<CreatedSession> {
  await assertNoActiveSession(client, user.id);
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const idle = user.role === "admin" ? ADMIN_IDLE : MEMBER_IDLE;
  const absolute = user.role === "admin" ? ADMIN_ABSOLUTE : MEMBER_ABSOLUTE;
  try {
    const { rows } = await client.query<{
      id: string;
      expires_at: Date;
      absolute_expires_at: Date;
    }>(
      `INSERT INTO infoboule.sessions (user_id, token_hash, expires_at, absolute_expires_at, ip_hash, user_agent)
       VALUES ($1, $2::bytea, LEAST(now() + $3::interval, now() + $4::interval), now() + $4::interval, $5::bytea, $6)
       RETURNING id, expires_at, absolute_expires_at`,
      [
        user.id,
        toBytea(tokenHash),
        idle,
        absolute,
        ipHash && ipHash.length > 0 ? toBytea(ipHash) : null,
        userAgent ? userAgent.slice(0, 400) : null,
      ],
    );
    const row = rows[0]!;
    return {
      token,
      session: {
        expiresAt: new Date(row.expires_at).toISOString(),
        absoluteExpiresAt: new Date(row.absolute_expires_at).toISOString(),
      },
    };
  } catch (error) {
    if (pgError(error).code === "23505") {
      throw new ApiError(
        409,
        "session_active",
        "Une session est déjà active sur ce compte. Fermez-la depuis l'appareil connecté, ou utilisez un code de récupération pour réinitialiser l'accès.",
      );
    }
    throw error;
  }
}

/** Révoque toutes les sessions actives d'un utilisateur. */
export async function revokeAllSessions(
  client: Client,
  userId: string,
  reason: "logout" | "admin" | "password_change" | "recovery" | "security" | "account_suspended" | "2fa_reset" | "expired",
): Promise<number> {
  const result = await client.query(
    `UPDATE infoboule.sessions
        SET is_active = false, revoked_at = now(), revoked_reason = $2
      WHERE user_id = $1 AND is_active`,
    [userId, reason],
  );
  return result.rowCount ?? 0;
}

interface SignedPending {
  userId: string;
  expiresAt: number;
}

async function pendingKey(env: Env): Promise<Uint8Array> {
  return secretKeyFromBase64(env.TOTP_ENCRYPTION_KEY, "TOTP_ENCRYPTION_KEY");
}

/** Jeton signé (cookie HttpOnly) valable 5 minutes entre mot de passe et code 2FA. */
export async function buildTwofaPendingToken(env: Env, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const payload = `${userId}.${expiresAt}`;
  const signature = bytesToBase64Url(await hmacSha256(await pendingKey(env), `2fa:${payload}`));
  return { token: `${payload}.${signature}`, expiresAt: new Date(expiresAt) };
}

export async function readTwofaPendingToken(env: Env, token: string | undefined): Promise<SignedPending | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [userId, expRaw, signature] = parts as [string, string, string];
  const expiresAt = Number(expRaw);
  if (!userId || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  let expected: string;
  try {
    expected = bytesToBase64Url(
      await hmacSha256(await pendingKey(env), `2fa:${userId}.${expiresAt}`),
    );
  } catch {
    return null;
  }
  if (!timingSafeEqualString(expected, signature)) return null;
  return { userId, expiresAt };
}

export async function setTwofaPendingCookie(c: Context, env: Env, userId: string): Promise<void> {
  const { token, expiresAt } = await buildTwofaPendingToken(env, userId);
  setCookie(c, TWOFA_COOKIE, token, {
    httpOnly: true,
    secure: isSecureCookie(env),
    sameSite: "Lax",
    path: "/api/auth",
    expires: expiresAt,
  });
}

interface SessionWithUserRow extends UserRow {
  session_id: string;
  session_expires_at: Date | string;
  session_absolute_expires_at: Date | string;
}

/**
 * Middleware global : identifie l'utilisateur à partir du cookie de session, fait
 * glisser l'expiration d'inactivité et rafraîchit l'activité. Une session expirée
 * est révoquée. Aucune erreur n'est levée si le cookie est absent ou invalide.
 */
export async function authenticateRequest(c: Context<AppEnv>, client: Client): Promise<void> {
  c.set("user", null);
  c.set("session", null);
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return;

  try {
    const tokenHash = await sha256(token);
    const { rows } = await client.query<SessionWithUserRow>(
      `SELECT
         s.id AS session_id,
         s.expires_at AS session_expires_at,
         s.absolute_expires_at AS session_absolute_expires_at,
         ${USER_COLUMNS}
       FROM infoboule.sessions s
       JOIN infoboule.users u ON u.id = s.user_id
      WHERE s.token_hash = $1::bytea AND s.is_active`,
      [toBytea(tokenHash)],
    );
    const row = rows[0];
    if (!row) {
      clearSessionCookie(c, c.env);
      return;
    }
    const now = Date.now();
    const expires = new Date(row.session_expires_at);
    const absolute = new Date(row.session_absolute_expires_at);
    if (expires.getTime() <= now || absolute.getTime() <= now) {
      await client.query(
        `UPDATE infoboule.sessions
            SET is_active = false, revoked_at = now(), revoked_reason = 'expired'
          WHERE id = $1`,
        [row.session_id],
      );
      clearSessionCookie(c, c.env);
      return;
    }
    const user = mapUser(row);
    if (user.accountStatus !== "active") {
      await client.query(
        `UPDATE infoboule.sessions
            SET is_active = false, revoked_at = now(), revoked_reason = 'account_suspended'
          WHERE id = $1`,
        [row.session_id],
      );
      clearSessionCookie(c, c.env);
      return;
    }

    const idle = user.role === "admin" ? ADMIN_IDLE : MEMBER_IDLE;
    try {
      const updated = await client.query<{ expires_at: Date; absolute_expires_at: Date }>(
        `UPDATE infoboule.sessions
            SET last_seen_at = now(),
                expires_at = LEAST(absolute_expires_at, now() + $2::interval)
          WHERE id = $1
          RETURNING expires_at, absolute_expires_at`,
        [row.session_id, idle],
      );
      const fresh = updated.rows[0];
      const sessionInfo: SessionInfo = {
        expiresAt: new Date(fresh?.expires_at ?? expires).toISOString(),
        absoluteExpiresAt: new Date(fresh?.absolute_expires_at ?? absolute).toISOString(),
      };
      c.set("user", user);
      c.set("session", { id: row.session_id, ...sessionInfo });
    } catch {
      const session: AuthSession = {
        id: row.session_id,
        expiresAt: expires.toISOString(),
        absoluteExpiresAt: absolute.toISOString(),
      };
      c.set("user", user);
      c.set("session", session);
    }
  } catch (error) {
    console.error("session_load_failed", error);
    clearSessionCookie(c, c.env);
  }
}

/** Calcule le hash d'IP pour l'audit sans faire échouer la requête si la clé manque. */
export async function tryHashIp(env: Env, ip: string): Promise<Uint8Array> {
  try {
    return await hashIp(env, ip);
  } catch (error) {
    console.error("ip_hash_unavailable", error);
    return new Uint8Array();
  }
}
