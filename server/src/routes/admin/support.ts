import { Router } from 'express';
import { query } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { badRequest, HttpError, notFound } from '../../lib/http.js';
import { sendMail } from '../../lib/mailer.js';
import { likeEscape } from '../../lib/txnFilters.js';
import { env } from '../../config/env.js';
import { requirePermission } from '../../middleware/auth.js';
import { adminWriteLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { can, isStaffRole } from '../../../../shared/permissions.js';
import { idParam, type Paged } from '../../../../shared/schemas.js';
import {
  staffReplyInput, ticketQuery, ticketUpdateInput,
  type TicketCounts, type TicketDetail, type TicketRow,
} from '../../../../shared/admin.js';

/** Support requests from students: triage, assign, reply (or leave internal notes), and close. */
export const supportRouter = Router();

const TICKET_COLS = `k.id, k.reference, k.subject, k.category, k.status, k.priority, k.user_id AS "userId",
  u.full_name AS "userName", u.email AS "userEmail", k.assigned_to AS "assignedTo", a.full_name AS "assignedName",
  (SELECT count(*)::int FROM support_messages m WHERE m.ticket_id = k.id AND NOT m.internal) AS messages,
  (SELECT m.from_staff FROM support_messages m WHERE m.ticket_id = k.id AND NOT m.internal ORDER BY m.created_at DESC LIMIT 1) AS "lastMessageFromStaff",
  k.created_at AS "createdAt", k.updated_at AS "updatedAt"`;
const TICKET_FROM = `support_tickets k JOIN users u ON u.id = k.user_id LEFT JOIN users a ON a.id = k.assigned_to`;

supportRouter.get('/tickets', requirePermission('support.view'), validate({ query: ticketQuery }), async (req, res, next) => {
  try {
    const f = req.query as unknown as { q?: string; status?: string; category?: string; assigned?: string; page: number; pageSize: number };
    const params: unknown[] = [];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const where: string[] = [];
    if (f.q) {
      const like = p(`%${likeEscape(f.q)}%`);
      where.push(`(k.reference ILIKE ${like} OR k.subject ILIKE ${like} OR u.email ILIKE ${like} OR u.full_name ILIKE ${like})`);
    }
    if (f.status === 'unresolved') where.push(`k.status IN ('open', 'in_progress', 'waiting_on_student')`);
    else if (f.status) where.push(`k.status = ${p(f.status)}`);
    if (f.category) where.push(`k.category = ${p(f.category)}`);
    if (f.assigned === 'me') where.push(`k.assigned_to = ${p(req.user!.id)}::uuid`);
    else if (f.assigned === 'none') where.push('k.assigned_to IS NULL');
    else if (f.assigned) where.push(`k.assigned_to = ${p(f.assigned)}::uuid`);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const { rows: [cnt] } = await query<{ n: number }>(`SELECT count(*)::int AS n FROM ${TICKET_FROM} ${w}`, params);
    // unresolved first, then urgent-to-low, then oldest waiting first
    const { rows } = await query<TicketRow>(
      `SELECT ${TICKET_COLS} FROM ${TICKET_FROM} ${w}
        ORDER BY (k.status IN ('resolved', 'closed')), array_position(ARRAY['urgent','high','normal','low'], k.priority), k.updated_at
        LIMIT ${p(f.pageSize)} OFFSET ${p((f.page - 1) * f.pageSize)}`, params);
    const { rows: [counts] } = await query<TicketCounts>(
      `SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
              count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
              count(*) FILTER (WHERE status = 'waiting_on_student')::int AS waiting_on_student,
              count(*) FILTER (WHERE status = 'resolved')::int AS resolved,
              count(*) FILTER (WHERE status = 'closed')::int AS closed,
              count(*) FILTER (WHERE assigned_to IS NULL AND status NOT IN ('resolved', 'closed'))::int AS unassigned,
              count(*) FILTER (WHERE assigned_to = $1 AND status NOT IN ('resolved', 'closed'))::int AS mine
         FROM support_tickets`, [req.user!.id]);
    const body: Paged<TicketRow> & { counts: TicketCounts } = { items: rows, total: cnt!.n, page: f.page, pageSize: f.pageSize, counts: counts! };
    res.json(body);
  } catch (e) { next(e); }
});

/** Staff who can be assigned tickets. */
supportRouter.get('/agents', requirePermission('support.view'), async (_req, res, next) => {
  try {
    const { rows } = await query<{ id: string; fullName: string }>(
      `SELECT id, full_name AS "fullName" FROM users WHERE role IN ('super_admin', 'admin', 'support') AND status = 'active' ORDER BY full_name`);
    res.json({ agents: rows });
  } catch (e) { next(e); }
});

async function loadTicket(id: string): Promise<TicketDetail | null> {
  const { rows: [t] } = await query<TicketRow>(`SELECT ${TICKET_COLS} FROM ${TICKET_FROM} WHERE k.id = $1`, [id]);
  if (!t) return null;
  const { rows: thread } = await query<TicketDetail['thread'][number]>(
    `SELECT m.id, m.from_staff AS "fromStaff", m.internal, u.full_name AS "authorName", m.body, m.created_at AS "createdAt"
       FROM support_messages m JOIN users u ON u.id = m.author_id WHERE m.ticket_id = $1 ORDER BY m.created_at`, [id]);
  return { ...t, thread };
}

supportRouter.get('/tickets/:id', requirePermission('support.view'), validate({ params: idParam }), async (req, res, next) => {
  try {
    const t = await loadTicket(req.params.id!);
    if (!t) throw notFound('Support request');
    res.json({ ticket: t });
  } catch (e) { next(e); }
});

supportRouter.post('/tickets/:id/messages', requirePermission('support.reply'), adminWriteLimiter,
  validate({ params: idParam, body: staffReplyInput }), async (req, res, next) => {
    try {
      const { body, internal } = req.body as { body: string; internal: boolean };
      const { rows: [t] } = await query<{ id: string; reference: string; status: string; email: string; subject: string }>(
        `SELECT k.id, k.reference, k.status, u.email, k.subject FROM support_tickets k JOIN users u ON u.id = k.user_id WHERE k.id = $1`,
        [req.params.id]);
      if (!t) throw notFound('Support request');
      if (t.status === 'closed') throw badRequest('Re-open the request before replying');
      await query(`INSERT INTO support_messages (ticket_id, author_id, from_staff, internal, body) VALUES ($1, $2, true, $3, $4)`,
        [t.id, req.user!.id, internal, body]);
      // a public reply means the ball is in the student's court; picking up an open ticket assigns it
      await query(
        `UPDATE support_tickets SET updated_at = now(),
           status = CASE WHEN $2::boolean THEN status ELSE 'waiting_on_student' END,
           assigned_to = coalesce(assigned_to, $3::uuid)
         WHERE id = $1`, [t.id, internal, req.user!.id]);
      if (!internal) {
        await sendMail({
          to: t.email, subject: `Reply to your PesaFlex support request ${t.reference}`,
          text: `PesaFlex Support replied to "${t.subject}".\n\nRead the reply and answer in the app: ${env.APP_URL}/help`,
        });
      }
      await audit(req, internal ? 'support.note' : 'support.reply', { type: 'ticket', id: t.id }, { reference: t.reference });
      res.status(201).json({ ticket: await loadTicket(t.id) });
    } catch (e) { next(e); }
  });

supportRouter.patch('/tickets/:id', requirePermission('support.reply'), adminWriteLimiter,
  validate({ params: idParam, body: ticketUpdateInput }), async (req, res, next) => {
    try {
      const p = req.body as { status?: string; priority?: string; category?: string; assignedTo?: string | null };
      // assigning to someone else needs support.assign; anyone who can reply may take a ticket themselves
      if ('assignedTo' in p && p.assignedTo !== req.user!.id && !can(req.user!.role, 'support.assign')) {
        throw new HttpError(403, 'forbidden', 'You can only assign tickets to yourself');
      }
      if (p.assignedTo) {
        const { rows: [a] } = await query<{ role: string }>(`SELECT role FROM users WHERE id = $1 AND status = 'active'`, [p.assignedTo]);
        if (!a || !isStaffRole(a.role)) throw badRequest('Tickets can only be assigned to active staff');
      }
      const map = { status: 'status', priority: 'priority', category: 'category', assignedTo: 'assigned_to' } as const;
      const sets = ['updated_at = now()'];
      const vals: unknown[] = [req.params.id];
      for (const [k, col] of Object.entries(map)) {
        if (k in p) { vals.push(p[k as keyof typeof p]); sets.push(`${col} = $${vals.length}`); }
      }
      if (p.status) sets.push(`resolved_at = ${['resolved', 'closed'].includes(p.status) ? 'now()' : 'NULL'}`);
      const { rows: [before] } = await query<{ status: string; priority: string; category: string; assigned_to: string | null }>(
        'SELECT status, priority, category, assigned_to FROM support_tickets WHERE id = $1', [req.params.id]);
      if (!before) throw notFound('Support request');
      await query(`UPDATE support_tickets SET ${sets.join(', ')} WHERE id = $1`, vals);
      await audit(req, 'support.update', { type: 'ticket', id: req.params.id }, { changes: p, before });
      res.json({ ticket: await loadTicket(req.params.id!) });
    } catch (e) { next(e); }
  });
