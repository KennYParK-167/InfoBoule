import type { Client } from "pg";
import { HISTORY_TOUCH_MINUTES } from "../../shared/constants";

/**
 * Enregistre la consultation d'un contenu (documentation, page, article).
 * L'écriture n'a lieu que si la dernière consultation date de plus de
 * HISTORY_TOUCH_MINUTES : un rafraîchissement ou une navigation répétée ne
 * génère aucune écriture inutile.
 */
export async function touchReadingHistory(
  client: Client,
  userId: string,
  resourceType: "documentation" | "page" | "article",
  resourceId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO infoboule.reading_history (user_id, resource_type, resource_id, first_viewed_at, last_viewed_at)
     VALUES ($1::uuid, $2::text, $3::uuid, now(), now())
     ON CONFLICT (user_id, resource_type, resource_id)
     DO UPDATE SET last_viewed_at = now()
     WHERE infoboule.reading_history.last_viewed_at < now() - make_interval(mins => $4::int)`,
    [userId, resourceType, resourceId, HISTORY_TOUCH_MINUTES],
  );
}
