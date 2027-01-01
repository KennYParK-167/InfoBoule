import type { Env } from "../env";
import { ApiError } from "./errors";

function ensureStorageConfig(env: Env): { url: string; secretKey: string } {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
    throw new ApiError(
      503,
      "storage_not_configured",
      "Le stockage de fichiers n'est pas configuré (SUPABASE_SECRET_KEY manquant).",
    );
  }
  return { url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY };
}

function storageHeaders(secretKey: string, extra: Record<string, string> = {}): HeadersInit {
  return {
    apikey: secretKey,
    Authorization: `Bearer ${secretKey}`,
    ...extra,
  };
}

export async function storagePut(
  env: Env,
  bucket: "avatars" | "media",
  key: string,
  data: Uint8Array,
  contentType: string,
): Promise<void> {
  const { url, secretKey } = ensureStorageConfig(env);
  const target = `${url}/storage/v1/object/${bucket}/${encodeURIComponent(key)}`;
  let response: Response;
  try {
    response = await fetch(target, {
      method: "POST",
      headers: storageHeaders(secretKey, {
        "Content-Type": contentType,
        "x-upsert": "true",
        "cache-control": "3600",
      }),
      body: data as BodyInit,
    });
  } catch (error) {
    console.error("storage_put_network_error", error);
    throw new ApiError(502, "storage_error", "Impossible de contacter le stockage de fichiers.");
  }
  if (!response.ok) {
    console.error("storage_put_failed", response.status, await response.text().catch(() => ""));
    throw new ApiError(502, "storage_error", "Échec de l'envoi du fichier au stockage.");
  }
}

export async function storageGet(
  env: Env,
  bucket: "avatars" | "media",
  key: string,
): Promise<Response> {
  const { url, secretKey } = ensureStorageConfig(env);
  const target = `${url}/storage/v1/object/${bucket}/${encodeURIComponent(key)}`;
  return fetch(target, {
    method: "GET",
    headers: storageHeaders(secretKey),
  });
}

export async function storageDelete(
  env: Env,
  bucket: "avatars" | "media",
  key: string,
): Promise<void> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return;
  const target = `${env.SUPABASE_URL}/storage/v1/object/${bucket}/${encodeURIComponent(key)}`;
  await fetch(target, {
    method: "DELETE",
    headers: storageHeaders(env.SUPABASE_SECRET_KEY),
  }).catch(() => undefined);
}

/** URL publique d'un avatar (bucket `avatars` public). */
export function publicAvatarUrl(env: Env, key: string | null): string | null {
  if (!key || !env.SUPABASE_URL) return null;
  return `${env.SUPABASE_URL}/storage/v1/object/public/avatars/${encodeURIComponent(key)}`;
}
