import type { Context } from "hono";
import type { z } from "zod";
import { ApiError } from "./errors";

/** Lit et valide un corps JSON ; lève une ApiError 400 détaillée si invalide. */
export async function parseBody<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError(400, "invalid_json", "Corps de requête JSON invalide.");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new ApiError(
      400,
      "validation_error",
      "Les informations fournies sont invalides.",
      result.error.flatten(),
    );
  }
  return result.data;
}

/** Valide un paramètre d'URL ou de requête avec un schéma Zod. */
export function parseWith<S extends z.ZodType>(schema: S, value: unknown, message?: string): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiError(
      400,
      "validation_error",
      message ?? "Paramètre invalide.",
      result.error.flatten(),
    );
  }
  return result.data;
}

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new ApiError(400, "invalid_id", "Identifiant invalide.");
  }
  return value;
}

/** Extrait le code d'erreur PostgreSQL (ex. 23505 unicité). */
export function pgError(error: unknown): { code?: string; constraint?: string } {
  if (error && typeof error === "object") {
    const record = error as { code?: unknown; constraint?: unknown };
    return {
      code: typeof record.code === "string" ? record.code : undefined,
      constraint: typeof record.constraint === "string" ? record.constraint : undefined,
    };
  }
  return {};
}
