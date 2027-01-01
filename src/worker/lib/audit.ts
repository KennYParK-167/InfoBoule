import type { Client } from "pg";

export type AuditCategory = "auth" | "security" | "content" | "premium" | "moderation" | "admin";

export interface AuditInput {
  category: AuditCategory;
  action: string;
  actorUserId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  ipHash?: Uint8Array | null;
}

/** Écrit une entrée du journal d'audit (rétention 180 jours, IP uniquement hachée). */
export async function audit(client: Client, input: AuditInput): Promise<void> {
  await client.query(
    `INSERT INTO infoboule.audit_logs
       (category, action, actor_user_id, target_type, target_id, metadata, ip_hash)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [
      input.category,
      input.action,
      input.actorUserId ?? null,
      input.targetType ?? null,
      input.targetId ?? null,
      JSON.stringify(input.metadata ?? {}),
      input.ipHash ?? null,
    ],
  );
}
