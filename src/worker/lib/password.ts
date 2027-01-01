import { argon2id, argon2Verify, setWASMModules } from "argon2-wasm-edge";
// Wrangler transforme ces imports en modules WebAssembly compilés (pas de compilation
// dynamique à l'exécution, contrairement à la version npm standard de hash-wasm).
import argon2Wasm from "argon2-wasm-edge/wasm/argon2.wasm";
import blake2bWasm from "argon2-wasm-edge/wasm/blake2b.wasm";

/**
 * Paramètres Argon2id conformes au minimum OWASP : m=19 MiB, t=2, p=1.
 * Stockés dans le hash encodé (PHC), ce qui permettra de les augmenter plus tard
 * sans invalider les mots de passe existants.
 */
export const ARGON2_PARAMS = {
  memorySize: 19456,
  iterations: 2,
  parallelism: 1,
  hashLength: 32,
} as const;

const SALT_BYTES = 16;

let wasmReady: Promise<void> | null = null;

function ensureWasm(): Promise<void> {
  wasmReady ??= setWASMModules({ argon2WASM: argon2Wasm, blake2bWASM: blake2bWasm });
  return wasmReady;
}

/** Hache un mot de passe avec Argon2id et retourne une chaîne PHC. */
export async function hashPassword(password: string): Promise<string> {
  await ensureWasm();
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  return argon2id({
    password: password.normalize("NFKC"),
    salt,
    ...ARGON2_PARAMS,
    outputType: "encoded",
  });
}

/** Vérifie un mot de passe contre un hash PHC Argon2id. Ne lève jamais. */
export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  await ensureWasm();
  try {
    return await argon2Verify({ password: password.normalize("NFKC"), hash: encodedHash });
  } catch {
    return false;
  }
}

/** Hash factice utilisé pour égaliser les temps de réponse quand l'identifiant est inconnu. */
let dummyHash: string | null = null;

export async function verifyAgainstDummy(password: string): Promise<void> {
  dummyHash ??= await hashPassword("infoboule-dummy-password-for-timing");
  await verifyPassword(password, dummyHash);
}
