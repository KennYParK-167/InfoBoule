/**
 * Constantes partagées entre le Worker et le client.
 * Toute règle de sécurité reste appliquée côté serveur : ces valeurs servent
 * à la validation de forme et à l'affichage.
 */

export const ACCESS_LEVELS = ["public", "member", "premium"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const SEX_VALUES = ["female", "male", "other", "unspecified"] as const;
export type SexValue = (typeof SEX_VALUES)[number];

export const ROLES = ["member", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const MIN_AGE_YEARS = 14;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;
export const USERNAME_PATTERN = /^[A-Za-z0-9_-]+$/;

export const DISPLAY_NAME_MIN_LENGTH = 3;
export const DISPLAY_NAME_MAX_LENGTH = 30;

export const PREMIUM_DURATIONS = [60, 365] as const;

/** Libellés publics des statuts de compte. */
export const STATUS_LABELS = {
  member: "Membre",
  premium: "Premium (60J)",
  vip: "VIP (1 an)",
} as const;
