import type { AccessLevel } from "../../shared/constants";
import type { AuthUser } from "../types";
import { ApiError } from "./errors";

/** L'abonnement Premium est actif si `premium_until` est dans le futur. */
export function isPremiumActive(user: AuthUser | null | undefined): boolean {
  return Boolean(user?.premiumUntil && new Date(user.premiumUntil).getTime() > Date.now());
}

/** Vrai si l'utilisateur peut accéder à un contenu du niveau donné. */
export function canAccess(user: AuthUser | null | undefined, level: AccessLevel): boolean {
  if (level === "public") return true;
  if (!user || user.accountStatus !== "active") return false;
  if (user.role === "admin") return true;
  if (level === "member") return true;
  return isPremiumActive(user);
}

/**
 * Niveaux accessibles par l'utilisateur courant, pour filtrer les requêtes SQL
 * (`access_level = ANY($n::text[])`).
 */
export function allowedLevels(user: AuthUser | null | undefined): AccessLevel[] {
  if (!user || user.accountStatus !== "active") return ["public"];
  if (user.role === "admin") return ["public", "member", "premium"];
  return isPremiumActive(user) ? ["public", "member", "premium"] : ["public", "member"];
}

/** Lève 401 si anonyme, 403 si connecté mais niveau insuffisant. */
export function assertAccess(user: AuthUser | null | undefined, level: AccessLevel): void {
  if (canAccess(user, level)) return;
  const required = level;
  if (!user) {
    throw new ApiError(401, "auth_required", "Connectez-vous pour accéder à ce contenu.", { required });
  }
  if (level === "premium") {
    throw new ApiError(403, "premium_required", "Ce contenu est réservé aux membres Premium.", {
      required,
    });
  }
  throw new ApiError(403, "member_required", "Ce contenu est réservé aux membres.", { required });
}
