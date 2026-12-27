import type { Pool, PoolClient } from "pg";

export interface AuditEntry {
  actorUserId: number;
  action: string;
  targetType: "user" | "contest" | "problem" | "contest_problem";
  targetId?: string | number | null;
  details?: Record<string, unknown>;
}

/** Append one admin action to the audit trail (inside the caller's transaction when given a client). */
export async function logAdminAction(
  db: Pick<Pool | PoolClient, "query">,
  entry: AuditEntry,
): Promise<void> {
  await db.query(
    `INSERT INTO admin_audit_log (actor_user_id, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      entry.actorUserId,
      entry.action,
      entry.targetType,
      entry.targetId === undefined || entry.targetId === null ? null : String(entry.targetId),
      JSON.stringify(entry.details ?? {}),
    ],
  );
}
