import { Client, type QueryResult, type QueryResultRow } from "pg";
import type { Env } from "../env";

/**
 * Exécute une fonction avec une connexion PostgreSQL dédiée.
 *
 * Hyperdrive mutualise les connexions en amont : la documentation Cloudflare
 * recommande de créer un `Client` par requête plutôt qu'un pool applicatif.
 * La connexion est toujours fermée, même en cas d'erreur.
 */
export async function withDb<T>(env: Env, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await closeQuietly(client);
  }
}

/**
 * Ferme la connexion sans laisser remonter les erreurs de fermeture.
 *
 * Sous workerd, `pg` passe par `pg-cloudflare` (socket `cloudflare:sockets`).
 * À la fermeture, la boucle de lecture du socket peut émettre une erreur
 * « This socket has been closed » après que `pg` a retiré ses écouteurs :
 * sans écouteur, l'événement `error` devient une rejection non gérée.
 * On installe donc un écouteur inerte sur le flux avant de fermer.
 */
async function closeQuietly(client: Client): Promise<void> {
  try {
    const stream = (
      client as unknown as {
        connection?: { stream?: { on?: (event: "error", listener: () => void) => void } };
      }
    ).connection?.stream;
    stream?.on?.("error", () => {});
    client.on("error", () => {});
  } catch {
    // Ignoré : la fermeture reste best-effort.
  }
  await client.end().catch(() => {
    // Fermeture best-effort : on ne masque pas l'erreur métier éventuelle.
  });
}

/** Raccourci pour une requête unique. */
export async function query<T extends QueryResultRow = QueryResultRow>(
  env: Env,
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  return withDb(env, (client) => client.query<T>(text, params));
}
