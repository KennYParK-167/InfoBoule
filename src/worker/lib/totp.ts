import {
  base64ToBytes,
  bytesToBase64,
  randomBytes,
  secretKeyFromBase64,
  timingSafeEqual,
} from "./crypto";
import { ApiError } from "./errors";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return output;
}

export function base32Decode(input: string): Uint8Array {
  const cleaned = input.toUpperCase().replace(/=+$/g, "").replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error("INVALID_BASE32");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

export async function computeTotp(secretBase32: string, counter: number): Promise<string> {
  const keyBytes = base32Decode(secretBase32);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const message = new Uint8Array(8);
  const view = new DataView(message.buffer);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message as BufferSource));
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary =
    ((mac[offset]! & 0x7f) << 24) |
    ((mac[offset + 1]! & 0xff) << 16) |
    ((mac[offset + 2]! & 0xff) << 8) |
    (mac[offset + 3]! & 0xff);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

/** Vérifie un code TOTP sur une fenêtre de ±1 pas (30 s) pour tolérer la dérive d'horloge. */
export async function verifyTotp(
  secretBase32: string,
  code: string,
  nowMs: number = Date.now(),
  window = 1,
): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false;
  const counter = Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
  const provided = new TextEncoder().encode(code);
  for (let delta = -window; delta <= window; delta += 1) {
    const candidate = await computeTotp(secretBase32, counter + delta);
    if (timingSafeEqual(new TextEncoder().encode(candidate), provided)) return true;
  }
  return false;
}

export function buildOtpAuthUri(issuer: string, accountName: string, secret: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

async function importAesKey(envKey: string | undefined): Promise<CryptoKey> {
  const raw = secretKeyFromBase64(envKey, "TOTP_ENCRYPTION_KEY", 32);
  return crypto.subtle.importKey("raw", raw as BufferSource, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/** Chiffre le secret TOTP avec AES-256-GCM ; format stocké : base64(iv || ciphertext). */
export async function encryptTotpSecret(envKey: string | undefined, secret: string): Promise<string> {
  const key = await importAesKey(envKey);
  const iv = randomBytes(12);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      new TextEncoder().encode(secret) as BufferSource,
    ),
  );
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv);
  combined.set(ciphertext, iv.length);
  return bytesToBase64(combined);
}

export async function decryptTotpSecret(
  envKey: string | undefined,
  stored: string,
): Promise<string> {
  const key = await importAesKey(envKey);
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(stored);
  } catch {
    throw new ApiError(500, "server_config", "Secret TOTP stocké illisible.");
  }
  if (bytes.length < 13) throw new ApiError(500, "server_config", "Secret TOTP stocké invalide.");
  const iv = bytes.slice(0, 12);
  const ciphertext = bytes.slice(12);
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new ApiError(500, "server_config", "Impossible de déchiffrer le secret TOTP.");
  }
}
