import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { seed } from '../src/db/seed.js';
import { testOutbox } from '../src/lib/mailer.js';
import { clearSettingsCache } from '../src/lib/settings.js';

const app = createApp();
const H = { 'X-Requested-With': 'pesaflex-web', Origin: 'http://localhost:5173' };
const PW = 'Passw0rd!demo';
type Cookies = string[];

async function studentLogin(email: string, password = PW): Promise<Cookies> {
  const res = await request(app).post('/api/auth/login').set(H).send({ email, password });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as Cookies;
}
async function staffLogin(email: string, password = PW): Promise<Cookies> {
  const res = await request(app).post('/api/admin/auth/login').set(H).send({ email, password });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as Cookies;
}
const get = (url: string, c?: Cookies) => (c ? request(app).get(url).set('Cookie', c) : request(app).get(url));
const send = (method: 'post' | 'patch' | 'put', url: string, c: Cookies | undefined, body: unknown = {}) => {
  const r = request(app)[method](url).set(H);
  return (c ? r.set('Cookie', c) : r).send(body as object);
};
const idOf = async (email: string) => (await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]!.id;
const linkToken = (text: string) => /#token=([A-Za-z0-9_-]+)/.exec(text)![1]!;

let superC: Cookies, adminC: Cookies, supportC: Cookies, wanjikuC: Cookies;

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await seed({ demo: true });
  clearSettingsCache();
  superC = await staffLogin('super@pesaflex.test');
  adminC = await staffLogin('admin@pesaflex.test');
  supportC = await staffLogin('support@pesaflex.test');
  wanjikuC = await studentLogin('wanjiku@pesaflex.test');
});
afterAll(() => pool.end());

describe('student accounts', () => {
  it('reports public status before sign-in', async () => {
    const res = await get('/api/status');
    expect(res.body).toMatchObject({ registrationOpen: true, maintenance: { enabled: false }, passwordMinLength: 10 });
  });
  it('rejects a weak password at sign-up', async () => {
    const res = await send('post', '/api/auth/register', undefined, { consent: true, fullName: 'Kevin Ochieng', email: 'kevin@pesaflex.test', password: 'abcdefghij' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/letters and numbers/);
  });
  it('refuses sign-up without consent to the privacy notice', async () => {
    const res = await send('post', '/api/auth/register', undefined, { fullName: 'No Consent', email: 'noconsent@pesaflex.test', password: 'good-pass-2026x' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/privacy notice/);
  });

  it('registers a student, signs them in and notifies staff', async () => {
    const res = await send('post', '/api/auth/register', undefined, {
      consent: true,
      fullName: 'Kevin Ochieng', email: 'Kevin@PesaFlex.test', phone: '0711 222 333', university: 'Strathmore', password: 'mango-river-42',
    });
    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({ id: expect.any(String), role: 'student', fullName: 'Kevin Ochieng', email: 'kevin@pesaflex.test' });
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect((await get('/api/auth/me', [cookie])).status).toBe(200);
    const { rows } = await pool.query(`SELECT phone FROM users WHERE email = 'kevin@pesaflex.test'`);
    expect(rows[0].phone).toBe('+254711222333');
    const { rows: n } = await pool.query(`SELECT 1 FROM admin_notifications WHERE kind = 'new_user'`);
    expect(n.length).toBe(1);
  });
  it('refuses a second account with the same email', async () => {
    const res = await send('post', '/api/auth/register', undefined, { consent: true, fullName: 'Someone Else', email: 'kevin@pesaflex.test', password: 'another-pass-77' });
    expect(res.status).toBe(409);
  });
  it('resets a forgotten password with a single-use link and ends old sessions', async () => {
    const old = await studentLogin('otieno@pesaflex.test');
    testOutbox.length = 0;
    expect((await send('post', '/api/auth/password/forgot', undefined, { email: 'otieno@pesaflex.test' })).status).toBe(202);
    expect((await send('post', '/api/auth/password/forgot', undefined, { email: 'nobody@pesaflex.test' })).status).toBe(202); // same answer
    expect(testOutbox).toHaveLength(1);
    const token = linkToken(testOutbox[0]!.text);
    expect(testOutbox[0]!.text).toContain('http://localhost:5173/reset-password#token=');
    expect((await send('post', '/api/auth/password/reset', undefined, { token, password: 'new-secret-2026' })).status).toBe(204);
    expect((await send('post', '/api/auth/password/reset', undefined, { token, password: 'again-secret-2026' })).status).toBe(400); // used
    expect((await get('/api/auth/me', old)).status).toBe(401);
    await studentLogin('otieno@pesaflex.test', 'new-secret-2026');
  });
  it('logout ends the session on the server, not just the cookie', async () => {
    const c = await studentLogin('kevin@pesaflex.test', 'mango-river-42');
    expect((await send('post', '/api/auth/logout', c)).status).toBe(204);
    expect((await get('/api/auth/me', c)).status).toBe(401);
  });
});

describe('hidden admin access', () => {
  it('admin API answers 401 without a staff session', async () => {
    expect((await get('/api/admin/dashboard')).status).toBe(401);
    expect((await get('/api/admin/users')).status).toBe(401);
  });
  it('a signed-in student gets 403 on every admin route, and it is logged and raised', async () => {
    for (const url of ['/api/admin/dashboard', '/api/admin/users', '/api/admin/transactions', '/api/admin/staff', '/api/admin/settings']) {
      expect((await get(url, wanjikuC)).status, url).toBe(403);
    }
    expect((await send('put', '/api/admin/settings/maintenance', wanjikuC, { value: { enabled: true, message: 'x' }, confirm: true })).status).toBe(403);
    const { rows } = await pool.query(`SELECT result FROM audit_logs WHERE action = 'security.forbidden'`);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].result).toBe('denied');
    const { rows: n } = await pool.query(`SELECT count(*)::int AS n FROM admin_notifications WHERE kind = 'suspicious_activity'`);
    expect(n[0].n).toBe(1); // throttled to one alert per student per hour
  });
  it('student credentials are refused at the admin sign-in, staff credentials at the student sign-in', async () => {
    expect((await send('post', '/api/admin/auth/login', undefined, { email: 'wanjiku@pesaflex.test', password: PW })).status).toBe(401);
    expect((await send('post', '/api/auth/login', undefined, { email: 'super@pesaflex.test', password: PW })).status).toBe(401);
  });
  it('the staff cookie is HttpOnly, scoped to /api/admin and ends with the browser', async () => {
    const res = await send('post', '/api/admin/auth/login', undefined, { email: 'admin@pesaflex.test', password: PW });
    const c = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/Path=\/api\/admin/);
    expect(c).toMatch(/SameSite=Strict/);
    expect(c).not.toMatch(/Max-Age|Expires/);
    expect(res.body.user.permissions).toContain('users.manage');
    expect(res.body.user.permissions).not.toContain('staff.manage');
  });
  it('a forged or random session cookie is rejected', async () => {
    expect((await get('/api/admin/dashboard', ['pesaflex_staff=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'])).status).toBe(401);
  });
  it('an idle staff session expires', async () => {
    const c = await staffLogin('support@pesaflex.test');
    await pool.query(`UPDATE sessions SET last_seen_at = now() - interval '20 minutes' WHERE kind = 'staff' AND id = (SELECT id FROM sessions ORDER BY created_at DESC LIMIT 1)`);
    const res = await get('/api/admin/dashboard', c);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('session_expired');
  });
  it('state-changing calls without the CSRF header are blocked', async () => {
    const res = await request(app).post('/api/admin/notifications/read-all').set('Cookie', superC).send({});
    expect(res.status).toBe(403);
  });
});

describe('role permissions', () => {
  const matrix: [string, string, Record<'super' | 'admin' | 'support', number>][] = [
    ['get', '/api/admin/dashboard', { super: 200, admin: 200, support: 200 }],
    ['get', '/api/admin/analytics', { super: 200, admin: 200, support: 403 }],
    ['get', '/api/admin/users', { super: 200, admin: 200, support: 200 }],
    ['get', '/api/admin/transactions', { super: 200, admin: 200, support: 200 }],
    ['get', '/api/admin/transactions/export.csv', { super: 200, admin: 200, support: 403 }],
    ['get', '/api/admin/reports', { super: 200, admin: 200, support: 403 }],
    ['get', '/api/admin/support/tickets', { super: 200, admin: 200, support: 200 }],
    ['get', '/api/admin/staff', { super: 200, admin: 403, support: 403 }],
    ['get', '/api/admin/audit-logs', { super: 200, admin: 403, support: 403 }],
    ['get', '/api/admin/audit-logs/security', { super: 200, admin: 403, support: 403 }],
    ['get', '/api/admin/settings', { super: 200, admin: 200, support: 403 }],
    ['get', '/api/admin/content/categories', { super: 200, admin: 200, support: 403 }],
  ];
  for (const [, url, expected] of matrix) {
    it(`${url}`, async () => {
      expect((await get(url, superC)).status, 'super').toBe(expected.super);
      expect((await get(url, adminC)).status, 'admin').toBe(expected.admin);
      expect((await get(url, supportC)).status, 'support').toBe(expected.support);
    });
  }
  it('support cannot suspend accounts or change settings; admin cannot change settings or staff', async () => {
    const id = await idOf('otieno@pesaflex.test');
    expect((await send('patch', `/api/admin/users/${id}/status`, supportC, { status: 'suspended', reason: 'Testing access' })).status).toBe(403);
    expect((await send('put', '/api/admin/settings/platform', adminC, { value: { supportEmail: 'x@y.co', supportPhone: '', announcement: '' } })).status).toBe(403);
    expect((await send('post', '/api/admin/staff', adminC, { fullName: 'New Person', email: 'new@pesaflex.test', role: 'admin' })).status).toBe(403);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'security.permission_denied'`);
    expect(rows[0].n).toBeGreaterThanOrEqual(3);
  });
});

describe('dashboard and analytics use real records', () => {
  it('dashboard figures match the database', async () => {
    const res = await get('/api/admin/dashboard?from=2020-01-01&to=2030-12-31', adminC);
    expect(res.status).toBe(200);
    const { rows: [db] } = await pool.query(`SELECT count(*)::int AS n FROM transactions`);
    const { rows: [st] } = await pool.query(`SELECT count(*)::int AS n FROM users WHERE role = 'student'`);
    expect(res.body.transactions.total).toBe(db.n);
    expect(res.body.users.total).toBe(st.n);
    expect(res.body.transactions.volumeCents).toBe(res.body.transactions.incomeCents + res.body.transactions.expenseCents);
    expect(res.body.registrations.length).toBeGreaterThan(0);
  });
  it('rejects a reversed date range and unknown parameters', async () => {
    expect((await get('/api/admin/dashboard?from=2026-02-01&to=2026-01-01', adminC)).status).toBe(400);
    expect((await get('/api/admin/dashboard?evil=1', adminC)).status).toBe(400);
  });
  it('analytics breaks volume down by category and source', async () => {
    const res = await get('/api/admin/analytics?interval=week', superC);
    expect(res.status).toBe(200);
    expect(res.body.categories.length).toBeGreaterThan(0);
    expect(res.body.sources.map((s: { source: string }) => s.source)).toEqual(expect.arrayContaining(['manual', 'mpesa_sms']));
  });
});

describe('user management', () => {
  it('lists students without passwords; phones are masked for support only', async () => {
    const asSupport = await get('/api/admin/users?q=wanjiku', supportC);
    const asAdmin = await get('/api/admin/users?q=wanjiku', adminC);
    expect(JSON.stringify(asAdmin.body)).not.toMatch(/password|argon2|token/i);
    expect(asAdmin.body.items[0].phone).toBe('+254712345678');
    expect(asSupport.body.items[0].phone).toBe('+254712•••678');
  });
  it('finds students by phone number, email, name or id', async () => {
    const id = await idOf('wanjiku@pesaflex.test');
    for (const q of ['0712345678', '712 345 678', 'WANJIKU@pesaflex', 'Kamau', id]) {
      const res = await get(`/api/admin/users?q=${encodeURIComponent(q)}`, adminC);
      expect(res.body.items.map((u: { id: string }) => u.id), q).toContain(id);
    }
  });
  it('treats SQL in the search box as text', async () => {
    const res = await get(`/api/admin/users?q=${encodeURIComponent("' OR 1=1 --")}`, adminC);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
  });
  it('opening a profile is audited', async () => {
    const id = await idOf('wanjiku@pesaflex.test');
    const res = await get(`/api/admin/users/${id}`, supportC);
    expect(res.status).toBe(200);
    expect(res.body.user.stats.transactions).toBeGreaterThan(10);
    const { rows } = await pool.query(`SELECT actor_role FROM audit_logs WHERE action = 'user.view' AND target_id = $1`, [id]);
    expect(rows[0].actor_role).toBe('support');
  });
  it('suspension ends the student’s sessions at once; reactivation restores access', async () => {
    const id = await idOf('kevin@pesaflex.test');
    const c = await studentLogin('kevin@pesaflex.test', 'mango-river-42');
    expect((await send('patch', `/api/admin/users/${id}/status`, adminC, { status: 'suspended', reason: 'Fraud investigation' })).status).toBe(200);
    expect((await get('/api/student/categories', c)).status).toBe(401);
    expect((await send('post', '/api/auth/login', undefined, { email: 'kevin@pesaflex.test', password: 'mango-river-42' })).status).toBe(401);
    expect((await send('patch', `/api/admin/users/${id}/status`, adminC, { status: 'active', reason: 'Investigation closed' })).status).toBe(200);
    await studentLogin('kevin@pesaflex.test', 'mango-river-42');
    const activity = await get(`/api/admin/users/${id}/activity`, adminC);
    expect(activity.body.items.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['user.suspend', 'user.reactivate', 'auth.register']));
  });
  it('flags and clears a flag with reasons', async () => {
    const id = await idOf('otieno@pesaflex.test');
    expect((await send('post', `/api/admin/users/${id}/flag`, adminC, { reason: 'Unusual M-Pesa imports' })).status).toBe(200);
    expect((await get(`/api/admin/users?flagged=true`, adminC)).body.items.map((u: { id: string }) => u.id)).toContain(id);
    expect((await send('post', `/api/admin/users/${id}/unflag`, adminC, { reason: 'Checked with the student' })).status).toBe(200);
  });
});

describe('transactions', () => {
  let txnId: string, reference: string;
  it('records the student entry with a reference and the right source', async () => {
    const res = await send('post', '/api/student/transactions', wanjikuC, {
      type: 'income', amountCents: 123_400, tag: 'SIDE_HUSTLE', note: '=HYPERLINK("http://evil")', occurredAt: new Date().toISOString(),
    });
    expect(res.status).toBe(201);
    expect(res.body.reference).toMatch(/^PF[A-Z0-9]{10}$/);
    txnId = res.body.id; reference = res.body.reference;
  });
  it('searches by reference and filters by status and type', async () => {
    const byRef = await get(`/api/admin/transactions?q=${reference.toLowerCase()}`, supportC);
    expect(byRef.body.items).toHaveLength(1);
    const income = await get('/api/admin/transactions?type=income&status=successful&pageSize=50', adminC);
    expect(income.body.items.every((t: { type: string; status: string }) => t.type === 'income' && t.status === 'successful')).toBe(true);
  });
  it('the database refuses to edit an amount or delete a record', async () => {
    await expect(pool.query('UPDATE transactions SET amount_cents = 1 WHERE id = $1', [txnId])).rejects.toThrow(/immutable/);
    await expect(pool.query('DELETE FROM transactions WHERE id = $1', [txnId])).rejects.toThrow(/cannot be deleted/);
  });
  it('a reversal needs the typed reference and a reason, and is recorded', async () => {
    const before = (await get(`/api/student/plan/${new Date().toISOString().slice(0, 7)}`, wanjikuC)).body.overview.balanceCents;
    expect((await send('post', `/api/admin/transactions/${txnId}/reverse`, supportC, { reason: 'Duplicate entry by student', confirmReference: reference })).status).toBe(403);
    expect((await send('post', `/api/admin/transactions/${txnId}/reverse`, adminC, { reason: 'Duplicate entry by student', confirmReference: 'PF0000000000' })).status).toBe(400);
    const ok = await send('post', `/api/admin/transactions/${txnId}/reverse`, adminC, { reason: 'Duplicate entry by student', confirmReference: reference });
    expect(ok.status).toBe(200);
    expect((await send('post', `/api/admin/transactions/${txnId}/reverse`, adminC, { reason: 'Duplicate entry by student', confirmReference: reference })).status).toBe(409);
    const detail = (await get(`/api/admin/transactions/${txnId}`, adminC)).body.transaction;
    expect(detail).toMatchObject({ status: 'reversed', amountCents: 123_400, reversedBy: 'admin@pesaflex.test', reversalReason: 'Duplicate entry by student' });
    expect(detail.history[0].action).toBe('transaction.reverse');
    const after = (await get(`/api/student/plan/${new Date().toISOString().slice(0, 7)}`, wanjikuC)).body.overview.balanceCents;
    expect(before - after).toBe(123_400); // reversed records no longer count
  });
  it('exports CSV with formula injection neutralised, and logs the export', async () => {
    const res = await get(`/api/admin/transactions/export.csv?q=${reference}`, adminC);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text).toContain('"Reference","Date (UTC)"');
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil"")"`);
    const { rows } = await pool.query(`SELECT metadata FROM audit_logs WHERE action = 'transactions.export' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata.rows).toBe(1);
  });
});

describe('financial reports', () => {
  it('daily periods are Nairobi calendar days, ending today', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
    const res = await get('/api/admin/reports?granularity=day', adminC);
    expect(res.status).toBe(200);
    const periods = (res.body.periods as { period: string }[]).map((p) => p.period).sort();
    expect(periods.at(-1)).toBe(today);
    expect(periods.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p))).toBe(true);
  });
  it('keeps recorded volume, money moved and student balances apart', async () => {
    const res = await get('/api/admin/reports?granularity=month&from=2020-01-01&to=2030-12-31', adminC);
    expect(res.status).toBe(200);
    const s = res.body.summary;
    expect(s.recorded.volumeCents).toBe(s.recorded.incomeCents + s.recorded.expenseCents);
    expect(s.moneyMovedCents).toBe(0);
    expect(s.paymentProviderConnected).toBe(false);
    expect(s.statuses.reversed).toBe(1);
    expect(typeof s.studentNetBalancesCents).toBe('number');
    expect(res.body.periods.length).toBeGreaterThan(1);
  });
  it('filters by category', async () => {
    const { rows: [c] } = await pool.query(`SELECT id FROM categories WHERE slug = 'groceries'`);
    const res = await get(`/api/admin/reports?categoryId=${c.id}&from=2020-01-01&to=2030-12-31`, adminC);
    expect(res.body.categories.every((x: { name: string }) => x.name === 'Groceries / Sukuma')).toBe(true);
  });
  it('downloads each report as CSV', async () => {
    for (const kind of ['periods', 'failed', 'students', 'categories']) {
      const res = await get(`/api/admin/reports/export.csv?kind=${kind}`, adminC);
      expect(res.status, kind).toBe(200);
      expect(res.headers['content-disposition']).toContain(`pesaflex-${kind}-`);
    }
  });
});

describe('support', () => {
  let ticketId: string;
  it('a student opens a request and staff are notified', async () => {
    const res = await send('post', '/api/student/support/tickets', wanjikuC, { subject: 'Cannot see my HELB entry', category: 'transactions', body: 'I added HELB yesterday but it is missing.' });
    expect(res.status).toBe(201);
    ticketId = res.body.id;
    const { rows } = await pool.query(`SELECT 1 FROM admin_notifications WHERE kind = 'support_ticket' AND target_id = $1`, [ticketId]);
    expect(rows).toHaveLength(1);
  });
  it('a student cannot read another student’s request', async () => {
    const other = await studentLogin('otieno@pesaflex.test', 'new-secret-2026');
    expect((await get(`/api/student/support/tickets/${ticketId}`, other)).status).toBe(404);
  });
  it('staff reply publicly and leave internal notes the student never sees', async () => {
    expect((await send('post', `/api/admin/support/tickets/${ticketId}/messages`, supportC, { body: 'Checking with the team', internal: true })).status).toBe(201);
    const reply = await send('post', `/api/admin/support/tickets/${ticketId}/messages`, supportC, { body: 'It was saved under October. Change the month filter.' });
    expect(reply.body.ticket.status).toBe('waiting_on_student');
    const mine = await get(`/api/student/support/tickets/${ticketId}`, wanjikuC);
    expect(mine.body.ticket.messages.map((m: { body: string }) => m.body)).not.toContain('Checking with the team');
    expect(mine.body.ticket.messages.at(-1).authorName).toBe('PesaFlex Support');
  });
  it('support can take a ticket but only admins assign it to someone else', async () => {
    const supportId = await idOf('support@pesaflex.test');
    const adminId = await idOf('admin@pesaflex.test');
    expect((await send('patch', `/api/admin/support/tickets/${ticketId}`, supportC, { assignedTo: adminId })).status).toBe(403);
    expect((await send('patch', `/api/admin/support/tickets/${ticketId}`, supportC, { assignedTo: supportId, status: 'resolved' })).status).toBe(200);
    expect((await send('patch', `/api/admin/support/tickets/${ticketId}`, adminC, { assignedTo: adminId, priority: 'high' })).status).toBe(200);
    const list = await get('/api/admin/support/tickets?status=unresolved', adminC);
    expect(list.body.counts.resolved).toBeGreaterThanOrEqual(1);
  });
});

describe('notifications', () => {
  it('counts unread notifications per staff member and marks them read', async () => {
    const before = (await get('/api/admin/notifications/unread-count', adminC)).body.unread;
    expect(before).toBeGreaterThan(0);
    expect((await send('post', '/api/admin/notifications/read-all', adminC)).status).toBe(204);
    expect((await get('/api/admin/notifications/unread-count', adminC)).body.unread).toBe(0);
    expect((await get('/api/admin/notifications/unread-count', superC)).body.unread).toBeGreaterThan(0); // read state is per person
  });
  it('support staff do not receive security alerts', async () => {
    const res = await get('/api/admin/notifications?pageSize=100', supportC);
    expect(res.body.items.some((n: { kind: string }) => n.kind === 'suspicious_activity')).toBe(false);
  });
  it('saves preferences', async () => {
    const prefs = (await get('/api/admin/notifications/preferences', adminC)).body;
    expect(prefs.emailConfigured).toBe(false);
    const res = await send('put', '/api/admin/notifications/preferences', adminC, { prefs: [{ kind: 'new_user', inApp: false, email: false }] });
    expect(res.status).toBe(204);
    const list = await get('/api/admin/notifications?pageSize=100', adminC);
    expect(list.body.items.some((n: { kind: string }) => n.kind === 'new_user')).toBe(false);
  });
});

describe('administrator management', () => {
  let newId: string;
  it('a super admin invites staff; the new member sets their own password', async () => {
    const res = await send('post', '/api/admin/staff', superC, { fullName: 'Grace Wambui', email: 'grace@pesaflex.test', role: 'support' });
    expect(res.status).toBe(201);
    expect(res.body.member.pendingInvite).toBe(true);
    expect(res.body.inviteLink).toContain('/admin/reset-password#token=');
    newId = res.body.member.id;
    const token = linkToken(res.body.inviteLink);
    expect((await send('post', '/api/admin/auth/password/reset', undefined, { token, password: 'shortpass1' })).status).toBe(400);
    expect((await send('post', '/api/admin/auth/password/reset', undefined, { token, password: 'blue-acacia-tree-9' })).status).toBe(204);
    const c = await staffLogin('grace@pesaflex.test', 'blue-acacia-tree-9');
    expect((await get('/api/admin/auth/me', c)).body.user.role).toBe('support');
  });
  it('changes a role and ends that person’s sessions', async () => {
    const c = await staffLogin('grace@pesaflex.test', 'blue-acacia-tree-9');
    const res = await send('patch', `/api/admin/staff/${newId}/role`, superC, { role: 'admin', reason: 'Joined operations team' });
    expect(res.body.member.role).toBe('admin');
    expect((await get('/api/admin/dashboard', c)).status).toBe(401);
  });
  it('never leaves the platform without a super admin, and nobody edits their own role', async () => {
    const me = await idOf('super@pesaflex.test');
    expect((await send('patch', `/api/admin/staff/${me}/role`, superC, { role: 'admin', reason: 'Testing self change' })).status).toBe(400);
    expect((await send('patch', `/api/admin/staff/${me}/status`, superC, { status: 'suspended', reason: 'Testing self change' })).status).toBe(400);
    const c2 = await staffLogin('grace@pesaflex.test', 'blue-acacia-tree-9');
    void c2;
    await pool.query(`UPDATE users SET role = 'super_admin' WHERE id = $1`, [newId]);
    const graceSuper = await staffLogin('grace@pesaflex.test', 'blue-acacia-tree-9');
    expect((await send('patch', `/api/admin/staff/${me}/status`, graceSuper, { status: 'suspended', reason: 'Leaving the company' })).status).toBe(200);
    expect((await send('patch', `/api/admin/staff/${newId}/role`, superC, { role: 'admin', reason: 'x'.repeat(10) })).status).toBe(401); // super was deactivated
    expect((await send('patch', `/api/admin/staff/${me}/status`, graceSuper, { status: 'active', reason: 'Came back' })).status).toBe(200);
    superC = await staffLogin('super@pesaflex.test');
  });
});

describe('settings and maintenance mode', () => {
  it('sensitive changes need explicit confirmation', async () => {
    const value = { enabled: true, message: 'Upgrading the database. Back by 10 pm.' };
    expect((await send('put', '/api/admin/settings/maintenance', superC, { value })).status).toBe(428);
    expect((await send('put', '/api/admin/settings/maintenance', superC, { value, confirm: true })).status).toBe(200);
  });
  it('maintenance blocks the student app but not staff', async () => {
    clearSettingsCache();
    const res = await get('/api/student/categories', wanjikuC);
    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain('Back by 10 pm');
    expect((await send('post', '/api/auth/login', undefined, { email: 'wanjiku@pesaflex.test', password: PW })).status).toBe(503);
    expect((await get('/api/admin/dashboard', adminC)).status).toBe(200);
    await send('put', '/api/admin/settings/maintenance', superC, { value: { enabled: false, message: 'Done' }, confirm: true });
    clearSettingsCache();
    expect((await get('/api/student/categories', wanjikuC)).status).toBe(200);
  });
  it('validates values and enforces limits on students', async () => {
    const bad = await send('put', '/api/admin/settings/transactions', superC, { value: { maxEntryCents: 5, mpesaImportEnabled: true }, confirm: true });
    expect(bad.status).toBe(400);
    await send('put', '/api/admin/settings/transactions', superC, { value: { maxEntryCents: 100_000, mpesaImportEnabled: false }, confirm: true });
    clearSettingsCache();
    const tooBig = await send('post', '/api/student/transactions', wanjikuC, { type: 'income', amountCents: 200_000, occurredAt: new Date().toISOString() });
    expect(tooBig.status).toBe(400);
    expect((await send('post', '/api/student/transactions/mpesa/parse', wanjikuC, { sms: 'TKB3XY7Q2P Confirmed. You have received Ksh2,500.00 from JOHN KAMAU' })).status).toBe(400);
    await send('put', '/api/admin/settings/transactions', superC, { value: { maxEntryCents: 50_000_000, mpesaImportEnabled: true }, confirm: true });
    clearSettingsCache();
  });
  it('closing registration stops sign-ups', async () => {
    const { settings } = (await get('/api/admin/settings', superC)).body;
    await send('put', '/api/admin/settings/accounts', superC, { value: { ...settings.accounts, registrationOpen: false }, confirm: true });
    clearSettingsCache();
    expect((await send('post', '/api/auth/register', undefined, { consent: true, fullName: 'Late Comer', email: 'late@pesaflex.test', password: 'lateness-is-ok-1' })).status).toBe(403);
    await send('put', '/api/admin/settings/accounts', superC, { value: settings.accounts, confirm: true });
    clearSettingsCache();
  });
});

describe('sign-in protection', () => {
  it('locks an account after repeated failures and alerts staff', async () => {
    for (let i = 0; i < 5; i++) await send('post', '/api/auth/login', undefined, { email: 'demo1-0@pesaflex.test', password: 'wrong-password' });
    expect((await send('post', '/api/auth/login', undefined, { email: 'demo1-0@pesaflex.test', password: PW })).status).toBe(401);
    const { rows } = await pool.query(`SELECT title FROM admin_notifications WHERE kind = 'suspicious_activity' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].title).toMatch(/locked/);
  });
  it('rate-limits the admin sign-in', async () => {
    process.env.RATE_LIMITS = 'on';
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await send('post', '/api/admin/auth/login', undefined, { email: 'nobody@pesaflex.test', password: 'whatever-1' })).status);
    process.env.RATE_LIMITS = '';
    expect(codes.slice(0, 5).every((c) => c === 401)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });
});

describe('audit log', () => {
  it('records actor, role, result and IP for admin actions', async () => {
    const res = await get('/api/admin/audit-logs?action=user.suspend', superC);
    expect(res.body.items[0]).toMatchObject({ actorEmail: 'admin@pesaflex.test', actorRole: 'admin', result: 'success', targetType: 'user' });
    expect(JSON.stringify(res.body)).not.toMatch(/password_hash|argon2|#token=/);
  });
  it('cannot be changed through the database', async () => {
    await expect(pool.query('DELETE FROM audit_logs')).rejects.toThrow(/append-only/);
    await expect(pool.query(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/append-only/);
    await expect(pool.query('TRUNCATE audit_logs')).rejects.toThrow(/append-only/);
  });
  it('verifies the hash chain and detects tampering by a database superuser', async () => {
    const ok = await send('post', '/api/admin/audit-logs/verify', superC);
    expect(ok.body).toMatchObject({ ok: true, firstBrokenId: null });
    const { rows: [victim] } = await pool.query(`SELECT id FROM audit_logs WHERE action = 'user.suspend' LIMIT 1`);
    await pool.query('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only');
    await pool.query(`UPDATE audit_logs SET metadata = '{"reason":"nothing to see"}' WHERE id = $1`, [victim.id]);
    await pool.query('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only');
    const bad = await send('post', '/api/admin/audit-logs/verify', superC);
    expect(bad.body).toMatchObject({ ok: false, firstBrokenId: victim.id });
  });
});

describe('session checks', () => {
  it('report "nobody signed in" without an error, for both areas', async () => {
    const s = await request(app).get('/api/auth/session');
    expect(s.status).toBe(200);
    expect(s.body.user).toBeNull();
    const a = await request(app).get('/api/admin/auth/session');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ user: null, expired: false });
  });
  it('a student session is never accepted as a staff session', async () => {
    const res = await request(app).post('/api/auth/login').set(H).send({ email: 'wanjiku@pesaflex.test', password: PW });
    const cookie = res.headers['set-cookie'] as unknown as string[];
    const a = await request(app).get('/api/admin/auth/session').set('Cookie', cookie);
    expect(a.body.user).toBeNull();
    const s = await request(app).get('/api/auth/session').set('Cookie', cookie);
    expect(s.body.user.email).toBe('wanjiku@pesaflex.test');
  });
});
