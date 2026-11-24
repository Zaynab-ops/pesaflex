import type { Request } from 'express';
import { query } from '../db/pool.js';

export type AuditResult = 'success' | 'failure' | 'denied';

/**
 * Append an entry to the hash-chained audit trail. Metadata must never contain passwords,
 * tokens, reset links or a student's financial details: ids, reasons and changed field names only.
 */
export async function audit(
  req: Request | null,   // null for system actions such as an M-Pesa callback

  action: string,
  target: { type?: string; id?: string | null } = {},
  metadata: Record<string, unknown> = {},
  result: AuditResult = 'success',
) {
  await query(
    `INSERT INTO audit_logs (actor_id, actor_email, actor_role, action, target_type, target_id, metadata, ip, result)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [req?.user?.id ?? null, req?.user?.email ?? null, req?.user?.role ?? (req ? null : 'system'), action, target.type ?? null,
     target.id ?? null, JSON.stringify(metadata), req?.ip ?? null, result],
  );
}
