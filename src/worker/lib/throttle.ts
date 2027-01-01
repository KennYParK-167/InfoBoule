import type { Client } from "pg";

export interface ThrottleRule {
  maxAttempts: number;
  windowSeconds: number;
  lockSeconds: number;
}

/** Retourne le nombre de secondes restantes avant déverrouillage (0 si non verrouillé). */
export async function getThrottleLock(client: Client, key: string): Promise<number> {
  const { rows } = await client.query<{ retryAfter: number | null }>(
    `SELECT CEIL(EXTRACT(EPOCH FROM (locked_until - now())))::int AS "retryAfter"
       FROM infoboule.auth_throttle
      WHERE key = $1 AND locked_until IS NOT NULL AND locked_until > now()`,
    [key],
  );
  return rows[0]?.retryAfter ?? 0;
}

/**
 * Enregistre une tentative (échec de connexion, demande d'inscription…) dans la
 * fenêtre courante. Verrouille le compteur dès que `maxAttempts` est atteint.
 */
export async function registerThrottleAttempt(
  client: Client,
  key: string,
  rule: ThrottleRule,
): Promise<{ locked: boolean; retryAfter: number }> {
  const { rows } = await client.query<{ retryAfter: number }>(
    `INSERT INTO infoboule.auth_throttle (key, fail_count, window_started_at, updated_at)
     VALUES ($1, 1, now(), now())
     ON CONFLICT (key) DO UPDATE SET
       fail_count = CASE
         WHEN auth_throttle.window_started_at < now() - make_interval(secs => $2) THEN 1
         ELSE auth_throttle.fail_count + 1
       END,
       window_started_at = CASE
         WHEN auth_throttle.window_started_at < now() - make_interval(secs => $2) THEN now()
         ELSE auth_throttle.window_started_at
       END,
       locked_until = CASE
         WHEN (CASE
           WHEN auth_throttle.window_started_at < now() - make_interval(secs => $2) THEN 1
           ELSE auth_throttle.fail_count + 1
         END) >= $3 THEN now() + make_interval(secs => $4)
         ELSE auth_throttle.locked_until
       END,
       updated_at = now()
     RETURNING GREATEST(0, CEIL(EXTRACT(EPOCH FROM (locked_until - now()))))::int AS "retryAfter",
               (locked_until IS NOT NULL AND locked_until > now()) AS locked`,
    [key, rule.windowSeconds, rule.maxAttempts, rule.lockSeconds],
  );
  const row = rows[0]!;
  return { locked: row.retryAfter > 0, retryAfter: row.retryAfter };
}

export async function clearThrottle(client: Client, key: string): Promise<void> {
  await client.query(`DELETE FROM infoboule.auth_throttle WHERE key = $1`, [key]);
}

export const THROTTLE = {
  loginUser: { maxAttempts: 5, windowSeconds: 900, lockSeconds: 900 },
  loginIp: { maxAttempts: 20, windowSeconds: 900, lockSeconds: 900 },
  register: { maxAttempts: 10, windowSeconds: 3600, lockSeconds: 3600 },
  reset: { maxAttempts: 8, windowSeconds: 3600, lockSeconds: 3600 },
  resetUser: { maxAttempts: 5, windowSeconds: 3600, lockSeconds: 3600 },
  comments: { maxAttempts: 30, windowSeconds: 60, lockSeconds: 120 },
  reports: { maxAttempts: 20, windowSeconds: 3600, lockSeconds: 3600 },
} satisfies Record<string, ThrottleRule>;
