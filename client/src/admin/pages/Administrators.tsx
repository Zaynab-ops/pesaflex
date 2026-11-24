import { useState } from 'react';
import { createStaffInput, type CreateStaffResponse, type StaffMemberRow } from '@shared/admin';
import { PERMISSIONS, ROLE_PERMISSIONS, STAFF_ROLE_LABELS, STAFF_ROLES, type Permission, type StaffRole } from '@shared/permissions';
import { api, ApiError } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { useAdmin } from '../session';
import { Badge, Card, ConfirmAction, DataTable, ErrorBox, Modal, Page, RoleBadge, Select, useToast } from '../ui';

const PERMISSION_LABELS: Record<Permission, string> = {
  'dashboard.view': 'See the dashboard', 'analytics.view': 'See analytics', 'users.view': 'View student accounts',
  'users.manage': 'Suspend, reactivate and flag students', 'users.contact': 'See full phone numbers',
  'transactions.view': 'View transactions', 'transactions.reverse': 'Reverse transactions', 'transactions.export': 'Export transactions',
  'reports.view': 'View financial reports', 'reports.export': 'Download reports', 'support.view': 'View support requests',
  'support.reply': 'Reply to support requests', 'support.assign': 'Assign requests to others', 'notifications.view': 'Receive notifications',
  'content.manage': 'Manage categories and tips', 'staff.manage': 'Manage administrators', 'audit.view': 'Read audit logs',
  'audit.verify': 'Verify audit log integrity', 'security.view': 'Review security events', 'settings.view': 'View system settings',
  'settings.manage': 'Change system settings',
};

type Act = { kind: 'role' | 'deactivate' | 'reactivate' | 'signout'; m: StaffMemberRow };

export default function Administrators() {
  const { me } = useAdmin();
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(() => api.get<{ items: StaffMemberRow[] }>('/api/admin/staff'), []);
  const [inviting, setInviting] = useState(false);
  const [act, setAct] = useState<Act | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [newRole, setNewRole] = useState<StaffRole>('admin');

  async function resend(m: StaffMemberRow) {
    try {
      const r = await api.post<{ inviteLink: string | null; emailed: boolean }>(`/api/admin/staff/${m.id}/invite`);
      if (r.inviteLink) setLink(r.inviteLink); else toast('Invite email sent');
    } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not resend', 'err'); }
  }

  return (
    <Page eyebrow="Platform" title="Administrators" description="Staff who can use this console. New staff get a single-use invite link and choose their own password; nobody ever sees it."
      actions={<button className="btn-primary" onClick={() => setInviting(true)}>Invite staff member</button>}>
      <ErrorBox error={error} onRetry={reload} />
      <Card pad={false} className="mb-4">
        <DataTable label="Staff" rows={data?.items} loading={loading} rowKey={(m) => m.id} minWidth={860}
          columns={[
            { key: 'n', header: 'Name', cell: (m) => <div><p className="font-semibold">{m.fullName}{m.id === me?.id && <span className="ml-1 text-xs font-normal text-ink-faint">(you)</span>}</p><p className="text-xs text-ink-soft">{m.email}</p></div> },
            { key: 'r', header: 'Role', cell: (m) => <RoleBadge role={m.role} /> },
            { key: 's', header: 'Status', cell: (m) => m.pendingInvite ? <Badge tone="amber">Invite pending</Badge> : <Badge tone={m.status === 'active' ? 'green' : 'red'}>{m.status === 'active' ? 'Active' : 'Access removed'}</Badge> },
            { key: 'l', header: 'Last sign-in', cell: (m) => <span className="text-xs text-ink-soft">{dateTime(m.lastLoginAt)}</span>, hideBelow: 'md' },
            { key: 'x', header: 'Sessions', className: 'text-right', cell: (m) => <span className="num">{m.activeSessions}</span>, hideBelow: 'md' },
            { key: 'a', header: <span className="sr-only">Actions</span>, className: 'text-right', cell: (m) => m.id === me?.id ? <span className="text-xs text-ink-faint">Ask another super admin</span> : (
              <div className="flex justify-end gap-1.5">
                {m.pendingInvite && <button className="btn-ghost !min-h-[32px] !px-3 !py-1 text-xs" onClick={() => void resend(m)}>Resend invite</button>}
                <button className="btn-ghost !min-h-[32px] !px-3 !py-1 text-xs" onClick={() => { setNewRole(m.role === 'admin' ? 'support' : 'admin'); setAct({ kind: 'role', m }); }}>Change role</button>
                {m.activeSessions > 0 && <button className="btn-ghost !min-h-[32px] !px-3 !py-1 text-xs" onClick={() => setAct({ kind: 'signout', m })}>Sign out</button>}
                {m.status === 'active'
                  ? <button className="btn-danger !min-h-[32px] !px-3 !py-1 text-xs" onClick={() => setAct({ kind: 'deactivate', m })}>Remove access</button>
                  : <button className="btn-ghost !min-h-[32px] !px-3 !py-1 text-xs" onClick={() => setAct({ kind: 'reactivate', m })}>Restore access</button>}
              </div>
            ) },
          ]} />
      </Card>

      <Card title="What each role can do">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr className="eyebrow"><th className="py-2 text-left font-normal">Permission</th>{STAFF_ROLES.map((r) => <th key={r} className="py-2 font-normal">{STAFF_ROLE_LABELS[r]}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {PERMISSIONS.map((p) => (
                <tr key={p}>
                  <td className="py-2 pr-4 text-ink-soft">{PERMISSION_LABELS[p]}</td>
                  {STAFF_ROLES.map((r) => <td key={r} className="py-2 text-center">{ROLE_PERMISSIONS[r].includes(p) ? <span className="text-leaf" aria-label="Yes">●</span> : <span className="text-ink-faint" aria-label="No">–</span>}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {inviting && <InviteDialog onClose={() => setInviting(false)} onDone={(r) => { setInviting(false); reload(); if (r.inviteLink) setLink(r.inviteLink); else toast('Invite email sent'); }} />}
      {link && (
        <Modal title="Share this invite link securely" onClose={() => setLink(null)} footer={<button className="btn-primary" onClick={() => setLink(null)}>Done</button>}>
          <p className="text-ink-soft">Email is not set up on this server, so send this link yourself through a private channel. It works once and expires in 72 hours. It will not be shown again.</p>
          <div className="mt-3 flex gap-2">
            <input readOnly className="field num !text-xs" value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
            <button className="btn-ghost shrink-0" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast('Link copied'))}>Copy</button>
          </div>
        </Modal>
      )}
      {act?.kind === 'role' && (
        <ConfirmAction title={`Change ${act.m.fullName}'s role`} confirmLabel="Change role" onClose={() => setAct(null)}
          description={<>
            <p>They will be signed out and get the new permissions when they next sign in.</p>
            <label className="mt-3 block text-sm font-semibold text-ink">New role
              <Select label="New role" value={newRole} onChange={setNewRole} className="mt-1 !w-full" options={STAFF_ROLES.filter((r) => r !== act.m.role).map((r) => ({ value: r, label: STAFF_ROLE_LABELS[r] }))} />
            </label>
          </>}
          onConfirm={async (reason) => { await api.patch(`/api/admin/staff/${act.m.id}/role`, { role: newRole, reason }); toast('Role changed'); reload(); }} />
      )}
      {act && act.kind !== 'role' && (
        <ConfirmAction
          title={{ deactivate: `Remove ${act.m.fullName}'s access?`, reactivate: `Restore ${act.m.fullName}'s access?`, signout: `Sign ${act.m.fullName} out everywhere?` }[act.kind]}
          confirmLabel={{ deactivate: 'Remove access', reactivate: 'Restore access', signout: 'Sign out' }[act.kind]}
          danger={act.kind === 'deactivate'}
          description={{ deactivate: 'They are signed out immediately and cannot sign in. Their past actions stay in the audit log.', reactivate: 'They can sign in again with their existing password.', signout: 'Ends every open session, for example after a lost laptop.' }[act.kind]}
          onClose={() => setAct(null)}
          onConfirm={async (reason) => {
            if (act.kind === 'signout') await api.post(`/api/admin/staff/${act.m.id}/sessions/revoke`, { reason });
            else await api.patch(`/api/admin/staff/${act.m.id}/status`, { status: act.kind === 'deactivate' ? 'suspended' : 'active', reason });
            toast('Done'); reload();
          }} />
      )}
    </Page>
  );
}

function InviteDialog({ onClose, onDone }: { onClose: () => void; onDone: (r: CreateStaffResponse) => void }) {
  const [fullName, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('support');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setErr(null);
    const check = createStaffInput.safeParse({ fullName, email, role });
    if (!check.success) return setErr('Enter their full name and a valid work email.');
    setBusy(true);
    try { onDone(await api.post<CreateStaffResponse>('/api/admin/staff', check.data)); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not create the account'); setBusy(false); }
  }
  return (
    <Modal title="Invite a staff member" onClose={onClose} footer={<>
      <button className="btn-ghost" onClick={onClose}>Cancel</button>
      <button className="btn-primary" onClick={() => void submit()} disabled={busy}>{busy ? 'Creating…' : 'Create and invite'}</button>
    </>}>
      <div className="space-y-3">
        <label className="block"><span className="text-sm font-semibold">Full name</span><input className="field mt-1" value={fullName} onChange={(e) => setName(e.target.value)} maxLength={80} /></label>
        <label className="block"><span className="text-sm font-semibold">Work email</span><input type="email" className="field mt-1" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} /></label>
        <label className="block"><span className="text-sm font-semibold">Role</span>
          <Select label="Role" value={role} onChange={setRole} className="mt-1 !w-full" options={STAFF_ROLES.map((r) => ({ value: r, label: STAFF_ROLE_LABELS[r] }))} />
        </label>
        <p className="text-xs text-ink-soft">{STAFF_ROLE_LABELS[role]}s can: {ROLE_PERMISSIONS[role].map((p) => PERMISSION_LABELS[p].toLowerCase()).join(', ')}.</p>
        {err && <p role="alert" className="text-sm text-overspend">{err}</p>}
      </div>
    </Modal>
  );
}
