import { Client } from "pg";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppEnv, AuthUser } from "./types";
import { closeQuietly } from "./db/client";
import { bytesToHex } from "./lib/crypto";
import { ApiError } from "./lib/errors";
import { authenticateRequest, getClientIp, tryHashIp } from "./lib/session";

/**
 * Connexion PostgreSQL unique par requête API + chargement de la session.
 * La connexion est toujours fermée en fin de requête.
 */
export const requestContext = createMiddleware<AppEnv>(async (c, next) => {
  const client = new Client({ connectionString: c.env.HYPERDRIVE.connectionString });
  const ip = getClientIp(c);
  const ipHash = await tryHashIp(c.env, ip);
  c.set("clientIp", ip);
  c.set("ipHash", ipHash);
  c.set("ipKey", ipHash.length > 0 ? bytesToHex(ipHash) : "nohash");
  c.set("user", null);
  c.set("session", null);

  await client.connect();
  c.set("db", client);
  try {
    await authenticateRequest(c, client);
    await next();
  } finally {
    await closeQuietly(client);
  }
});

/**
 * Protection CSRF : SameSite=Lax sur les cookies + refus des requêtes mutantes
 * dont l'en-tête Origin ne correspond pas à l'origine de l'application.
 */
export const csrfProtection = createMiddleware<AppEnv>(async (c, next) => {
  const method = c.req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return next();
  }
  const origin = c.req.header("origin");
  const allowedOrigins = new Set<string>();
  try {
    allowedOrigins.add(new URL(c.env.APP_URL).origin);
  } catch {
    // APP_URL invalide : on se rabat sur l'origine de la requête.
  }
  try {
    allowedOrigins.add(new URL(c.req.url).origin);
  } catch {
    // Ignoré.
  }
  if (origin) {
    if (!allowedOrigins.has(origin)) {
      throw new ApiError(403, "csrf", "Origine de la requête refusée.");
    }
  } else if (c.req.header("sec-fetch-site") === "cross-site") {
    throw new ApiError(403, "csrf", "Origine de la requête refusée.");
  }
  return next();
});

const TWOFA_SETUP_ALLOWED = new Set([
  "/api/auth/me",
  "/api/auth/logout",
  "/api/auth/2fa/setup",
  "/api/auth/2fa/enable",
  "/api/auth/recovery-codes/regenerate",
]);

/** Exige une session valide ; tant qu'un administrateur n'a pas activé sa 2FA,
 * seules les routes nécessaires à cette activation restent accessibles. */
function ensureAuthenticated(c: Context<AppEnv>): AuthUser {
  const user = c.get("user");
  if (!user) {
    throw new ApiError(401, "unauthenticated", "Authentification requise.");
  }
  if (user.role === "admin" && !user.totpEnabled && !TWOFA_SETUP_ALLOWED.has(c.req.path)) {
    throw new ApiError(
      403,
      "two_factor_setup_required",
      "La double authentification est obligatoire pour les administrateurs. Configurez-la dans votre compte.",
    );
  }
  return user;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  ensureAuthenticated(c);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const user = ensureAuthenticated(c);
  if (user.role !== "admin") {
    throw new ApiError(403, "forbidden", "Accès réservé aux administrateurs.");
  }
  await next();
});
