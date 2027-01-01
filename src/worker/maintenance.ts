import type { Env } from "./env";
import { withDb } from "./db/client";

/**
 * Tâches d'entretien quotidiennes (cron) :
 * - purge des journaux d'audit au-delà de 180 jours ;
 * - expiration des codes Premium non activés après leur date limite ;
 * - révocation des sessions expirées ;
 * - nettoyage des compteurs de limitation anciens.
 */
export async function runMaintenance(env: Env): Promise<void> {
  await withDb(env, async (db) => {
    await db.query(`DELETE FROM infoboule.audit_logs WHERE created_at < now() - interval '180 days'`);
    await db.query(
      `UPDATE infoboule.premium_codes SET status = 'expired'
        WHERE status = 'unused' AND activation_deadline <= now()`,
    );
    await db.query(
      `UPDATE infoboule.sessions
          SET is_active = false, revoked_at = now(), revoked_reason = 'expired'
        WHERE is_active AND (expires_at <= now() OR absolute_expires_at <= now())`,
    );
    await db.query(`DELETE FROM infoboule.auth_throttle WHERE updated_at < now() - interval '2 days'`);
  });
}
