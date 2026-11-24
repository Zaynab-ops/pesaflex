import { dayEnd, dayStart } from './time.js';

export interface TxnFilter {
  q?: string; status?: string; type?: string; source?: string; categoryId?: string; userId?: string; from?: string; to?: string;
}

export const TXN_FROM = `transactions t JOIN users u ON u.id = t.user_id LEFT JOIN categories c ON c.id = t.category_id`;
export const TXN_COLS = `t.id, t.reference, t.user_id AS "userId", u.full_name AS "userName", u.email AS "userEmail",
  t.type, t.status, t.source, t.amount_cents AS "amountCents", c.name AS "categoryName", t.tag,
  t.mpesa_code AS "mpesaCode", t.occurred_at AS "occurredAt", t.created_at AS "createdAt"`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

/**
 * Builds a parameterised WHERE clause from validated filters. Every value is a bind
 * parameter; only fixed column names are written into the SQL text.
 */
export function txnWhere(f: TxnFilter, params: unknown[] = []) {
  const where: string[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (f.q) {
    const q = f.q.trim();
    if (UUID_RE.test(q)) {
      const x = p(q);
      where.push(`(t.id = ${x}::uuid OR t.user_id = ${x}::uuid)`);
    } else {
      const up = p(q.toUpperCase());
      const like = p(`%${likeEscape(q)}%`);
      where.push(`(t.reference = ${up} OR t.mpesa_code = ${up} OR u.email ILIKE ${like} OR u.full_name ILIKE ${like})`);
    }
  }
  if (f.status) where.push(`t.status = ${p(f.status)}::txn_status`);
  if (f.type) where.push(`t.type = ${p(f.type)}::txn_type`);
  if (f.source) where.push(`t.source = ${p(f.source)}`);
  if (f.categoryId) where.push(`t.category_id = ${p(f.categoryId)}::uuid`);
  if (f.userId) where.push(`t.user_id = ${p(f.userId)}::uuid`);
  if (f.from) where.push(`t.occurred_at >= ${dayStart(p(f.from))}`);
  if (f.to) where.push(`t.occurred_at < ${dayEnd(p(f.to))}`);
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

/** Phone numbers are masked unless the staff member may contact students: +254712•••678 */
export const maskPhone = (phone: string | null, full: boolean) =>
  !phone || full ? phone : phone.replace(/^(\+\d{6})\d+(\d{3})$/, '$1•••$2');
