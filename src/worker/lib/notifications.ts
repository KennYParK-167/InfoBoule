import type { Client } from "pg";
import type { NotificationType } from "../../shared/constants";

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  actorUserId?: string | null;
  resourceType: "comment" | "page" | "article" | "documentation";
  resourceId: string;
  url: string;
  title: string;
  body?: string | null;
  metadata?: Record<string, unknown>;
  /** Fenêtre anti-doublon (heures) pour les mises à jour de contenu. */
  dedupeHours?: number;
}

/** Crée une notification interne ; ignore l'auto-notification et les doublons. */
export async function createNotification(client: Client, input: CreateNotificationInput): Promise<void> {
  const actor = input.actorUserId ?? null;
  if (actor && actor === input.userId) return;
  const url = input.url.startsWith("/") ? input.url.slice(0, 500) : "/";
  const title = input.title.slice(0, 200);
  const body = input.body ? input.body.slice(0, 500) : null;
  const metadata = JSON.stringify(input.metadata ?? {});
  const dedupeHours = input.dedupeHours ?? null;
  await client.query(
    `INSERT INTO infoboule.notifications
       (user_id, type, actor_user_id, resource_type, resource_id, url, title, body, metadata)
     SELECT $1::uuid, $2::text, $3::uuid, $4::text, $5::uuid, $6::text, $7::text, $8::text, $9::jsonb
      WHERE ($10::int IS NULL
             OR NOT EXISTS (
               SELECT 1 FROM infoboule.notifications n
                WHERE n.user_id = $1::uuid AND n.type = $2::text
                  AND n.resource_type = $4::text AND n.resource_id = $5::uuid
                  AND n.created_at > now() - make_interval(hours => $10::int)
             ))
        AND NOT ($2::text = 'comment_reaction' AND EXISTS (
              SELECT 1 FROM infoboule.notifications n
               WHERE n.user_id = $1::uuid AND n.type = 'comment_reaction'
                 AND n.resource_type = $4::text AND n.resource_id = $5::uuid
                 AND n.actor_user_id IS NOT DISTINCT FROM $3::uuid
            ))
     ON CONFLICT DO NOTHING`,
    [
      input.userId,
      input.type,
      actor,
      input.resourceType,
      input.resourceId,
      url,
      title,
      body,
      metadata,
      dedupeHours,
    ],
  );
}

export interface FavoriteTarget {
  type: "documentation" | "page" | "article";
  id: string;
}

/** Notifie les utilisateurs ayant mis au moins un des contenus en favori (hors acteur). */
export async function notifyFavoritersOfMany(
  client: Client,
  targets: FavoriteTarget[],
  input: Omit<CreateNotificationInput, "userId">,
): Promise<void> {
  if (targets.length === 0) return;
  const pairs = targets.map((target) => `${target.type}:${target.id}`);
  const { rows } = await client.query<{ user_id: string }>(
    `SELECT DISTINCT user_id
       FROM infoboule.favorites
      WHERE (resource_type || ':' || resource_id::text) = ANY($1::text[])`,
    [pairs],
  );
  for (const row of rows) {
    if (input.actorUserId && row.user_id === input.actorUserId) continue;
    await createNotification(client, { ...input, userId: row.user_id });
  }
}

/** Notifie les utilisateurs ayant mis un contenu en favori (hors acteur). */
export async function notifyFavoriters(
  client: Client,
  input: Omit<CreateNotificationInput, "userId"> & { favoriteType: "documentation" | "page" | "article" },
): Promise<void> {
  await notifyFavoritersOfMany(client, [{ type: input.favoriteType, id: input.resourceId }], input);
}

/** Notifie tous les membres actifs (hors acteur) d'une publication. */
export async function notifyAllActiveMembers(
  client: Client,
  input: Omit<CreateNotificationInput, "userId">,
): Promise<void> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM infoboule.users WHERE account_status = 'active' AND ($1::uuid IS NULL OR id <> $1::uuid)`,
    [input.actorUserId ?? null],
  );
  for (const row of rows) {
    await createNotification(client, { ...input, userId: row.id });
  }
}
