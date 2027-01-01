import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  BIO_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  DISPLAY_NAME_PATTERN,
  SEX_VALUES,
  STATUS_TEXT_MAX_LENGTH,
  type PremiumLabel,
} from "../../shared/constants";
import type { AppEnv } from "../types";
import { requireAuth } from "../middleware";
import { audit } from "../lib/audit";
import { ApiError, notFound } from "../lib/errors";
import { AVATAR_MAX_BYTES, inspectJpeg, reencodeJpeg } from "../lib/jpeg";
import { loadAuthUser, serializeSessionUser } from "../lib/session";
import { publicAvatarUrl, storageDelete, storagePut } from "../lib/storage";
import { parseBody, pgError } from "../lib/validation";

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function auditIp(c: Context<AppEnv>): Uint8Array | null {
  const ipHash = c.get("ipHash");
  return ipHash && ipHash.length > 0 ? ipHash : null;
}

async function auditEvent(
  c: Context<AppEnv>,
  action: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await audit(c.get("db"), {
    category: "security",
    action,
    actorUserId: c.get("user")?.id ?? null,
    targetType: "user",
    targetId: c.get("user")?.id ?? null,
    metadata,
    ipHash: auditIp(c),
  });
}

export const profileRoutes = new Hono<AppEnv>();

// --- Profil public --------------------------------------------------------
profileRoutes.get("/users/:username", async (c) => {
  const db = c.get("db");
  const viewer = c.get("user");
  const username = c.req.param("username");
  const { rows } = await db.query<{
    id: string;
    username: string;
    display_name: string;
    role: "member" | "admin";
    profile_visibility: "public" | "private";
    bio: string | null;
    status_text: string | null;
    avatar_key: string | null;
    premium_until: Date | null;
    last_code_days: number | null;
    created_at: Date;
  }>(
    `SELECT u.id, u.username::text AS username, u.display_name::text AS display_name, u.role,
            u.profile_visibility, u.bio, u.status_text, u.avatar_key, u.premium_until, u.created_at,
            (SELECT pc.duration_days FROM infoboule.premium_codes pc
              WHERE pc.activated_by = u.id ORDER BY pc.activated_at DESC NULLS LAST LIMIT 1) AS last_code_days
       FROM infoboule.users u WHERE u.username = $1`,
    [username],
  );
  const row = rows[0];
  if (!row) throw notFound("Profil introuvable.");
  const isSelfOrAdmin = Boolean(viewer && (viewer.id === row.id || viewer.role === "admin"));
  const isPublic = row.profile_visibility === "public" || isSelfOrAdmin;
  const premiumUntil = iso(row.premium_until);
  let premiumLabel: PremiumLabel | null = null;
  if (premiumUntil && new Date(premiumUntil).getTime() > Date.now()) {
    premiumLabel = row.last_code_days === 365 ? "VIP (1 an)" : "Premium (60J)";
  }
  return c.json({
    profile: {
      username: row.username,
      displayName: row.display_name,
      avatarUrl: publicAvatarUrl(c.env, row.avatar_key),
      private: !isPublic,
      ...(isPublic
        ? {
            bio: row.bio,
            statusText: row.status_text,
            role: row.role,
            premiumLabel,
            createdAt: iso(row.created_at),
          }
        : {}),
    },
  });
});

// --- Mon profil -----------------------------------------------------------
profileRoutes.patch("/me/profile", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = await parseBody(
    c,
    z.object({
      displayName: z
        .string()
        .trim()
        .min(DISPLAY_NAME_MIN_LENGTH)
        .max(DISPLAY_NAME_MAX_LENGTH)
        .regex(DISPLAY_NAME_PATTERN, "Le nom affiché contient des caractères non autorisés.")
        .optional(),
      sex: z.enum(SEX_VALUES).optional(),
      bio: z.string().trim().max(BIO_MAX_LENGTH).nullable().optional(),
      statusText: z.string().trim().max(STATUS_TEXT_MAX_LENGTH).nullable().optional(),
      profileVisibility: z.enum(["public", "private"]).optional(),
    }),
  );
  const { rows } = await db.query<{
    username: string;
    display_name: string;
    sex: string;
    bio: string | null;
    status_text: string | null;
    profile_visibility: "public" | "private";
  }>(
    `SELECT username::text AS username, display_name::text AS display_name, sex, bio, status_text, profile_visibility
       FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const existing = rows[0];
  if (!existing) throw notFound("Compte introuvable.");
  const displayName = body.displayName ?? existing.display_name;
  if (displayName.toLowerCase() === existing.username.toLowerCase()) {
    throw new ApiError(400, "name_must_differ", "Le nom affiché doit être différent du pseudonyme.");
  }
  const normalizeText = (value: string | null | undefined, fallback: string | null): string | null => {
    if (value === undefined) return fallback;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  };
  try {
    await db.query(
      `UPDATE infoboule.users
          SET display_name = $2, sex = $3, bio = $4, status_text = $5, profile_visibility = $6
        WHERE id = $1`,
      [
        user.id,
        displayName,
        body.sex ?? existing.sex,
        normalizeText(body.bio, existing.bio),
        normalizeText(body.statusText, existing.status_text),
        body.profileVisibility ?? existing.profile_visibility,
      ],
    );
  } catch (error) {
    const { code, constraint } = pgError(error);
    if (code === "23505") {
      throw new ApiError(409, "display_name_taken", "Ce nom affiché est déjà utilisé.");
    }
    if (code === "23514" && constraint === "users_username_display_name_distinct") {
      throw new ApiError(400, "name_must_differ", "Le nom affiché doit être différent du pseudonyme.");
    }
    throw error;
  }
  await auditEvent(c, "profile.updated");
  const fresh = await loadAuthUser(db, user.id);
  if (!fresh) throw notFound("Compte introuvable.");
  const session = c.get("session")!;
  return c.json({
    user: serializeSessionUser(c.env, fresh, {
      expiresAt: session.expiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    }),
  });
});

// --- Avatar ---------------------------------------------------------------
profileRoutes.post("/me/avatar", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new ApiError(400, "invalid_form", "Formulaire d'upload invalide.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new ApiError(400, "avatar_missing", "Aucun fichier fourni.");
  }
  if (file.size === 0) throw new ApiError(400, "avatar_empty", "Le fichier est vide.");
  if (file.size > AVATAR_MAX_BYTES) {
    throw new ApiError(413, "avatar_too_large", "L'avatar ne doit pas dépasser 1 Mo.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Vérification du contenu réel : un PNG ou un fichier texte renommé en .jpg est refusé.
  if (!inspectJpeg(bytes)) {
    throw new ApiError(
      400,
      "invalid_avatar_format",
      "L'avatar doit être un vrai fichier JPG/JPEG (max 1 Mo). Les fichiers renommés sont refusés.",
    );
  }
  let reencoded: Awaited<ReturnType<typeof reencodeJpeg>>;
  try {
    reencoded = await reencodeJpeg(bytes, 82);
  } catch {
    throw new ApiError(400, "invalid_avatar_format", "Image JPEG illisible ou corrompue.");
  }
  if (reencoded.bytes.length > AVATAR_MAX_BYTES) {
    throw new ApiError(413, "avatar_too_large", "L'avatar réencodé dépasse 1 Mo.");
  }

  const { rows } = await db.query<{ avatar_key: string | null }>(
    `SELECT avatar_key FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const oldKey = rows[0]?.avatar_key ?? null;
  const key = `${crypto.randomUUID()}.jpg`;
  await storagePut(c.env, "avatars", key, reencoded.bytes, "image/jpeg");
  try {
    await db.query(`UPDATE infoboule.users SET avatar_key = $2 WHERE id = $1`, [user.id, key]);
  } catch (error) {
    await storageDelete(c.env, "avatars", key);
    throw error;
  }
  if (oldKey) await storageDelete(c.env, "avatars", oldKey);
  await auditEvent(c, "profile.avatar_updated", { width: reencoded.width, height: reencoded.height });
  const fresh = await loadAuthUser(db, user.id);
  if (!fresh) throw notFound("Compte introuvable.");
  const session = c.get("session")!;
  return c.json({
    avatarUrl: publicAvatarUrl(c.env, fresh.avatarKey),
    user: serializeSessionUser(c.env, fresh, {
      expiresAt: session.expiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    }),
  });
});

profileRoutes.delete("/me/avatar", requireAuth, async (c) => {
  const db = c.get("db");
  const user = c.get("user")!;
  const { rows } = await db.query<{ avatar_key: string | null }>(
    `SELECT avatar_key FROM infoboule.users WHERE id = $1`,
    [user.id],
  );
  const oldKey = rows[0]?.avatar_key ?? null;
  await db.query(`UPDATE infoboule.users SET avatar_key = NULL WHERE id = $1`, [user.id]);
  if (oldKey) await storageDelete(c.env, "avatars", oldKey);
  await auditEvent(c, "profile.avatar_removed");
  const fresh = await loadAuthUser(db, user.id);
  if (!fresh) throw notFound("Compte introuvable.");
  const session = c.get("session")!;
  return c.json({
    user: serializeSessionUser(c.env, fresh, {
      expiresAt: session.expiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    }),
  });
});
