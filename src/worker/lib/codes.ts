import { PREMIUM_CODE_ALPHABET, PREMIUM_CODE_LENGTH } from "../../shared/constants";
import { hmacSha256, randomBytes, secretKeyFromBase64, sha256 } from "./crypto";

/** Tire une chaîne de `length` caractères dans l'alphabet Base32 (A-Z, 2-7). */
export function randomBase32(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += PREMIUM_CODE_ALPHABET[bytes[i]! % PREMIUM_CODE_ALPHABET.length]!;
  }
  return out;
}

/** Groupe une chaîne par blocs de `size` séparés par des tirets. */
export function formatGrouped(code: string, size = 4): string {
  return code.match(new RegExp(`.{1,${size}}`, "g"))?.join("-") ?? code;
}

/** Normalise une saisie utilisateur : majuscules, sans séparateurs ni espaces. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function generatePremiumCode(): string {
  return randomBase32(PREMIUM_CODE_LENGTH);
}

export function formatPremiumCode(code: string): string {
  return formatGrouped(normalizeCode(code), 4);
}

/** HMAC-SHA256 (clé `CODE_HMAC_KEY`) d'un code Premium normalisé. */
export async function hashPremiumCode(
  env: { CODE_HMAC_KEY?: string },
  code: string,
): Promise<Uint8Array> {
  const key = secretKeyFromBase64(env.CODE_HMAC_KEY, "CODE_HMAC_KEY");
  return hmacSha256(key, normalizeCode(code));
}

export function generateRecoveryCode(): string {
  return formatGrouped(randomBase32(12), 4);
}

/** Les codes de récupération ont 60 bits d'entropie : SHA-256 simple suffit. */
export async function hashRecoveryCode(code: string): Promise<Uint8Array> {
  return sha256(`recovery:${normalizeCode(code)}`);
}
