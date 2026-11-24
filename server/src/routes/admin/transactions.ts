import { Router } from 'express';
import { pool, query } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { kesValue, toCsv } from '../../lib/csv.js';
import { HttpError, notFound } from '../../lib/http.js';
import { notify } from '../../lib/notify.js';
import { resolveRange } from '../../lib/range.js';
import { TXN_COLS, TXN_FROM, txnWhere, type TxnFilter } from '../../lib/txnFilters.js';
import { requirePermission } from '../../middleware/auth.js';
import { adminWriteLimiter, exportLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { idParam, type Paged } from '../../../../shared/schemas.js';
import {
  reverseInput, transactionExportQuery, transactionQuery, TXN_SOURCE_LABELS,
  type ActivityEntry, type StaffTransactionDetail, type StaffTransactionRow,
} from '../../../../shared/admin.js';

/**
 * Transactions are read-only for staff. The only change allowed is an auditable reversal of
 * a successful record; the database trigger blocks every other edit and all deletes.
 */
export const transactionsRouter = Router();
const EXPORT_MAX = 50_000;

transactionsRouter.get('/', requirePermission('transactions.view'), validate({ query: transactionQuery }), async (req, res, next) => {
  try {
    const f = req.query as unknown as TxnFilter & { page: number; pageSize: number };
    const { sql, params } = txnWhere(f);
    const { rows: [agg] } = await query<{ n: number; volume: number }>(
      `SELECT count(*)::int AS n, coalesce(sum(t.amount_cents) FILTER (WHERE t.status = 'successful'), 0) AS volume FROM ${TXN_FROM} ${sql}`, params);
    const { rows } = await query<StaffTransactionRow>(
      `SELECT ${TXN_COLS} FROM ${TXN_FROM} ${sql} ORDER BY t.occurred_at DESC, t.id
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, f.pageSize, (f.page - 1) * f.pageSize]);
    const body: Paged<StaffTransactionRow> & { volumeCents: number } = {
      items: rows, total: agg!.n, page: f.page, pageSize: f.pageSize, volumeCents: Number(agg!.volume),
    };
    res.json(body);
  } catch (e) { next(e); }
});

transactionsRouter.get('/export.csv', requirePermission('transactions.export'), exportLimiter,
  validate({ query: transactionExportQuery }), async (req, res, next) => {
    try {
      const f = req.query as unknown as TxnFilter;
      const range = resolveRange(f, 31);
      const { sql, params } = txnWhere({ ...f, ...range });
      const { rows } = await query<StaffTransactionRow & { note: string }>(
        `SELECT ${TXN_COLS}, t.note FROM ${TXN_FROM} ${sql} ORDER BY t.occurred_at DESC LIMIT ${EXPORT_MAX + 1}`, params);
      if (rows.length > EXPORT_MAX) throw new HttpError(413, 'too_many_rows', `More than ${EXPORT_MAX.toLocaleString()} rows. Narrow the date range or filters.`);
      const csv = toCsv(rows, [
        { header: 'Reference', value: (r) => r.reference },
        { header: 'Date (UTC)', value: (r) => new Date(r.occurredAt).toISOString() },
        { header: 'Recorded (UTC)', value: (r) => new Date(r.createdAt).toISOString() },
        { header: 'Status', value: (r) => r.status },
        { header: 'Type', value: (r) => r.type },
        { header: 'Amount (KES)', value: (r) => kesValue(r.amountCents) },
        { header: 'Category', value: (r) => r.categoryName ?? '' },
        { header: 'Tag', value: (r) => r.tag },
        { header: 'Source', value: (r) => TXN_SOURCE_LABELS[r.source] },
        { header: 'M-Pesa code', value: (r) => r.mpesaCode ?? '' },
        { header: 'Student ID', value: (r) => r.userId },
        { header: 'Student email', value: (r) => r.userEmail },
        { header: 'Note', value: (r) => r.note },
      ]);
      await audit(req, 'transactions.export', {}, { filters: { ...f, ...range }, rows: rows.length });
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="pesaflex-transactions-${range.from}-to-${range.to}.csv"`,
      }).send(csv);
    } catch (e) { next(e); }
  });

/** Category list for filters (any staff who can see transactions or reports). */
transactionsRouter.get('/categories', requirePermission('transactions.view'), async (_req, res, next) => {
  try {
    const { rows } = await query<{ id: string; name: string }>('SELECT id, name FROM categories ORDER BY sort_order, name');
    res.json({ categories: rows });
  } catch (e) { next(e); }
});

transactionsRouter.get('/:id', requirePermission('transactions.view'), validate({ params: idParam }), async (req, res, next) => {
  try {
    const { rows: [t] } = await query<StaffTransactionDetail>(
      `SELECT ${TXN_COLS}, t.note, t.failure_reason AS "failureReason", t.status_changed_at AS "statusChangedAt",
              rb.email AS "reversedBy", t.reversal_reason AS "reversalReason"
         FROM ${TXN_FROM} LEFT JOIN users rb ON rb.id = t.reversed_by
        WHERE t.id = $1`, [req.params.id]);
    if (!t) throw notFound('Transaction');
    const { rows: history } = await query<ActivityEntry>(
      `SELECT id::int, action, result, actor_email AS "actorEmail", metadata, host(ip) AS ip, created_at AS "createdAt"
         FROM audit_logs WHERE target_type = 'transaction' AND target_id = $1 ORDER BY id DESC LIMIT 50`, [t.id]);
    res.json({ transaction: { ...t, history } });
  } catch (e) { next(e); }
});

/**
 * Reversal: the record keeps its amount, owner and date, moves to status "reversed" and stops
 * counting toward the student's balance and platform volume. The staff member must re-type the
 * reference and give a reason; both are kept in the audit log.
 */
transactionsRouter.post('/:id/reverse', requirePermission('transactions.reverse'), adminWriteLimiter,
  validate({ params: idParam, body: reverseInput }), async (req, res, next) => {
    const client = await pool.connect();
    try {
      const { reason, confirmReference } = req.body as { reason: string; confirmReference: string };
      await client.query('BEGIN');
      const { rows: [t] } = await client.query<{ id: string; reference: string; status: string; amount_cents: number; user_id: string }>(
        'SELECT id, reference, status, amount_cents, user_id FROM transactions WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!t) throw notFound('Transaction');
      if (t.reference !== confirmReference) throw new HttpError(400, 'reference_mismatch', 'The reference you typed does not match this transaction');
      if (t.status !== 'successful') throw new HttpError(409, 'not_reversible', `Only successful transactions can be reversed (this one is ${t.status})`);
      await client.query(
        `UPDATE transactions SET status = 'reversed', reversed_by = $2, reversal_reason = $3 WHERE id = $1`,
        [t.id, req.user!.id, reason]);
      await client.query('COMMIT');
      await audit(req, 'transaction.reverse', { type: 'transaction', id: t.id }, { reference: t.reference, reason, studentId: t.user_id });
      await notify({ kind: 'admin_event', title: `Transaction ${t.reference} reversed`, body: `By ${req.user!.email}: ${reason}`, target: { type: 'transaction', id: t.id } });
      res.json({ id: t.id, status: 'reversed' });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      if (!(e instanceof HttpError)) {
        await audit(req, 'transaction.reverse', { type: 'transaction', id: req.params.id }, {}, 'failure').catch(() => {});
      }
      next(e);
    } finally { client.release(); }
  });
