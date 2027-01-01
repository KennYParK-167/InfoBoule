import { bytesToHex } from "./crypto";

/** Représentation hexadécimale PostgreSQL (`\x...`) d'un tableau d'octets. */
export function toBytea(bytes: Uint8Array): string {
  return `\\x${bytesToHex(bytes)}`;
}
