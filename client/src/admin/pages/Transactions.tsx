import { useState } from 'react';
import { Link } from 'react-router-dom';
import { TXN_SOURCE_LABELS, type StaffTransactionDetail, type StaffTransactionRow } from '@shared/admin';
import type { Category, Paged } from '@shared/schemas';
import { api, download, qs } from '../../lib/api';
import { dateTime, kes } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { useAdmin } from '../session';
import {
  Card, ConfirmAction, DataTable, DateRange, Drawer, EmptyState, ErrorBox, Field, Page, Pagination, presetRange, Ref, SearchBox, Select,
  TxnStatusBadge, useToast, useUrlFilters,
} from '../ui';

export default function Transactions() {
  const { can } = useAdmin();
  const toast = useToast();
  const def = presetRange('30d');
  const [f, set] = useUrlFilters({ q: '', status: '', type: '', source: '', categoryId: '', from: def.from, to: def.to, page: '1' });
  const page = Number(f.page) || 1;
  const filters = { q: f.q || undefined, status: f.status || undefined, type: f.type || undefined, source: f.source || undefined, categoryId: f.categoryId || undefined, from: f.from, to: f.to };
  const list = useAsync(() => api.get<Paged<StaffTransactionRow> & { volumeCents: number }>(`/api/admin/transactions${qs({ ...filters, page, pageSize: 25 })}`),
    [f.q, f.status, f.type, f.source, f.categoryId, f.from, f.to, page]);
  const cats = useAsync(() => api.get<{ categories: Pick<Category, 'id' | 'name'>[] }>('/api/admin/transactions/categories'), []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  async function exportCsv() {
    setExporting(true);
    try { await download(`/api/admin/transactions/export.csv${qs(filters)}`); toast('Export downloaded'); }
    catch (e) { toast((e as Error).message, 'err'); }
    finally { setExporting(false); }
  }

  return (
    <Page eyebrow="Operations" title="Transactions"
      description="Every record students have logged. Records cannot be edited or deleted; a wrong record is corrected with an audited reversal."
      actions={can('transactions.export') && <button className="btn-ghost" onClick={() => void exportCsv()} disabled={exporting}>{exporting ? 'Preparing…' : 'Export CSV'}</button>}>
      <ErrorBox error={list.error} onRetry={list.reload} />
      <div className="mb-3"><DateRange from={f.from} to={f.to} onChange={(r) => set(r)} /></div>
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
          <SearchBox label="Search transactions" placeholder="Reference, M-Pesa code, student or ID" value={f.q} onChange={(q) => set({ q })} />
          <Select label="Status" value={f.status} onChange={(status) => set({ status })} options={[
            { value: '', label: 'Any status' }, { value: 'successful', label: 'Successful' }, { value: 'pending', label: 'Pending' },
            { value: 'failed', label: 'Failed' }, { value: 'reversed', label: 'Reversed' }]} />
          <Select label="Type" value={f.type} onChange={(type) => set({ type })} options={[{ value: '', label: 'Income and expenses' }, { value: 'income', label: 'Income' }, { value: 'expense', label: 'Expenses' }]} />
          <Select label="Source" value={f.source} onChange={(source) => set({ source })} options={[{ value: '', label: 'Any source' },
            ...Object.entries(TXN_SOURCE_LABELS).map(([value, label]) => ({ value, label }))]} />
          {!!cats.data?.categories.length && (
            <Select label="Category" value={f.categoryId} onChange={(categoryId) => set({ categoryId })}
              options={[{ value: '', label: 'Any category' }, ...cats.data.categories.map((c) => ({ value: c.id, label: c.name }))]} />
          )}
          {list.data && <p className="ml-auto text-xs text-ink-soft">Successful volume in view <span className="num font-semibold text-ink">{kes(list.data.volumeCents)}</span></p>}
        </div>
        <DataTable label="Transactions" rows={list.data?.items} loading={list.loading} rowKey={(t) => t.id} onRowClick={(t) => setOpenId(t.id)} minWidth={900}
          empty={<EmptyState title="No transactions match">Widen the date range or clear a filter.</EmptyState>}
          columns={[
            { key: 'ref', header: 'Reference', cell: (t) => <Ref value={t.reference} /> },
            { key: 'when', header: 'Date', cell: (t) => <span className="whitespace-nowrap text-xs text-ink-soft">{dateTime(t.occurredAt)}</span> },
            { key: 'who', header: 'Student', cell: (t) => <div className="min-w-0"><p className="max-w-[180px] truncate">{t.userName}</p><p className="max-w-[180px] truncate text-xs text-ink-faint">{t.userEmail}</p></div> },
            { key: 'what', header: 'Category', cell: (t) => t.categoryName ?? <span className="text-ink-soft">{t.tag.replace(/_/g, ' ').toLowerCase()}</span>, hideBelow: 'md' },
            { key: 'src', header: 'Source', cell: (t) => <span className="text-xs text-ink-soft">{TXN_SOURCE_LABELS[t.source]}</span>, hideBelow: 'lg' },
            { key: 'amt', header: 'Amount', className: 'text-right', cell: (t) => <span className={`num whitespace-nowrap ${t.type === 'income' ? 'text-leaf' : ''} ${t.status === 'reversed' ? 'line-through opacity-60' : ''}`}>{t.type === 'income' ? '+' : '−'}{kes(t.amountCents)}</span> },
            { key: 'st', header: 'Status', cell: (t) => <TxnStatusBadge status={t.status} /> },
          ]} />
        {list.data && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => set({ page: String(p) }, false)} />}
      </Card>
      {openId && <TransactionDrawer id={openId} onClose={() => setOpenId(null)} onChanged={list.reload} />}
    </Page>
  );
}

function TransactionDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { can } = useAdmin();
  const toast = useToast();
  const { data, error, reload } = useAsync(() => api.get<{ transaction: StaffTransactionDetail }>(`/api/admin/transactions/${id}`), [id]);
  const [reversing, setReversing] = useState(false);
  const t = data?.transaction;
  return (
    <Drawer title={t ? `Transaction ${t.reference}` : 'Transaction'} onClose={onClose}>
      <ErrorBox error={error} />
      {t && (
        <>
          <div className="mb-5 flex items-start justify-between gap-3">
            <div>
              <p className={`num text-3xl ${t.type === 'income' ? 'text-leaf' : 'text-heading'} ${t.status === 'reversed' ? 'line-through opacity-60' : ''}`}>{t.type === 'income' ? '+' : '−'}{kes(t.amountCents, true)}</p>
              <p className="mt-1 text-sm text-ink-soft">{t.type === 'income' ? 'Income' : 'Expense'} · {t.categoryName ?? t.tag.replace(/_/g, ' ').toLowerCase()}</p>
            </div>
            <TxnStatusBadge status={t.status} />
          </div>
          {t.status === 'reversed' && (
            <p className="mb-4 rounded-xl bg-slate-soft px-3 py-2 text-sm text-slate">
              Reversed {dateTime(t.statusChangedAt)} by {t.reversedBy}: {t.reversalReason}. It no longer counts toward the student's balance or platform volume.
            </p>
          )}
          {t.failureReason && <p className="mb-4 rounded-xl bg-overspend-soft px-3 py-2 text-sm text-overspend">Failure: {t.failureReason}</p>}
          <dl>
            <Field label="Reference"><Ref value={t.reference} /></Field>
            <Field label="Transaction ID"><Ref value={t.id} short /></Field>
            <Field label="Student"><Link className="font-semibold text-leaf hover:underline" to={`/admin/users/${t.userId}`}>{t.userName}</Link><p className="text-xs text-ink-faint">{t.userEmail}</p></Field>
            <Field label="When it happened">{dateTime(t.occurredAt)}</Field>
            <Field label="Recorded in PesaFlex">{dateTime(t.createdAt)}</Field>
            <Field label="Source">{TXN_SOURCE_LABELS[t.source]}</Field>
            <Field label="M-Pesa code">{t.mpesaCode ? <Ref value={t.mpesaCode} /> : '—'}</Field>
            <Field label="Note">{t.note ? <span className="break-words">{t.note}</span> : '—'}</Field>
          </dl>
          <h3 className="mb-2 mt-6 text-sm font-semibold text-heading">History</h3>
          {t.history.length === 0 ? <p className="text-sm text-ink-soft">No staff actions on this record.</p> : (
            <ol className="space-y-2 border-l-2 border-line pl-4 text-sm">
              {t.history.map((h) => (
                <li key={h.id}><span className="font-semibold">{h.action.replace('transaction.', '').replace('_', ' ')}</span> · {h.actorEmail} <span className="text-xs text-ink-faint">{dateTime(h.createdAt)}</span>
                  {typeof h.metadata.reason === 'string' && <p className="text-xs text-ink-soft">{String(h.metadata.reason)}</p>}</li>
              ))}
            </ol>
          )}
          {can('transactions.reverse') && t.status === 'successful' && (
            <div className="mt-8 rounded-2xl border border-line p-4">
              <p className="text-sm font-semibold text-heading">Correct this record</p>
              <p className="mt-1 text-sm text-ink-soft">The amount can never be edited. If this record is wrong, reverse it: it stays in the history, stops counting, and the reversal is logged with your name.</p>
              <button className="btn-danger mt-3" onClick={() => setReversing(true)}>Reverse transaction</button>
            </div>
          )}
        </>
      )}
      {reversing && t && (
        <ConfirmAction title={`Reverse ${t.reference}?`} danger confirmLabel="Reverse transaction" typeToConfirm={t.reference}
          description={<>This marks <span className="num">{kes(t.amountCents, true)}</span> as reversed for {t.userName}. It cannot be undone. Give a reason of at least 10 characters.</>}
          onClose={() => setReversing(false)}
          onConfirm={async (reason, typed) => {
            if (reason.length < 10) throw new Error('Give a reason of at least 10 characters');
            await api.post(`/api/admin/transactions/${t.id}/reverse`, { reason, confirmReference: typed });
            toast(`${t.reference} reversed`); reload(); onChanged();
          }} />
      )}
    </Drawer>
  );
}
