import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { RESOURCE_LABELS, RESOURCE_TYPES, type ResourceType, type SupportResource } from '@shared/planning';
import { useAsync } from '../../lib/useAsync';
import { usePlatformStatus } from '../../lib/status';
import { pf } from '../data';
import { Chip, ChipRow, Empty, Icon, Label, Loading, Notice, Panel, Screen } from '../ui';

const SupportMap = lazy(() => import('../SupportMap'));
type Here = { lat: number; lng: number };

/** A contact decides the button: a phone number, a website or an e-mail. */
function contactAction(contact: string | null): { label: string; url: string } | null {
  if (!contact) return null;
  const digits = contact.replace(/[\s-]/g, '');
  if (/^\+?\d{3,15}$/.test(digits)) return { label: `Call ${contact}`, url: `tel:${digits}` };
  if (/^(https?:\/\/|www\.)/i.test(contact)) return { label: 'Open website', url: contact.startsWith('http') ? contact : `https://${contact}` };
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact)) return { label: 'Send e-mail', url: `mailto:${contact}` };
  return null;
}
/** Straight-line distance in km. */
function km(a: Here, b: Here) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** WF-13: find support (food, financial aid, counselling, emergency), plus money tips and PesaFlex help. */
export default function Support() {
  const [type, setType] = useState<ResourceType | null>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [here, setHere] = useState<Here | null>(null);
  const [locMsg, setLocMsg] = useState('');
  const data = useAsync(() => Promise.all([pf.resources(), pf.tips().catch(() => [])]), []);
  const { supportEmail } = usePlatformStatus();
  const [resources = [], tips = []] = data.data ?? [];

  function locate() {
    if (!navigator.geolocation) { setLocMsg('This browser cannot share your location.'); return; }
    setLocMsg('Finding you…');
    navigator.geolocation.getCurrentPosition(
      (p) => { setHere({ lat: p.coords.latitude, lng: p.coords.longitude }); setLocMsg(''); },
      () => setLocMsg('Location was not shared, so distances are hidden.'),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 });
  }

  const term = q.trim().toLowerCase();
  const shown = resources
    .filter((r) => !type || r.type === type)
    .filter((r) => !term || `${r.name} ${r.institution} ${r.contact ?? ''} ${RESOURCE_LABELS[r.type]}`.toLowerCase().includes(term))
    .map((r) => {
      const d = here && r.latitude !== null && r.longitude !== null ? km(here, { lat: r.latitude, lng: r.longitude }) : null;
      return { r, d: d !== null && d < 100 ? d : null }; // a distance from another country is not useful
    })
    .sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));

  return (
    <Screen title="Find support">
      <div className="mb-3 flex items-center gap-2 rounded-xl border-[1.5px] border-line bg-surface px-3 focus-within:border-leaf">
        <Icon name="search" className="text-ink-faint" />
        <label htmlFor="sup-q" className="sr-only">Search support services</label>
        <input id="sup-q" type="search" className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none placeholder:text-ink-faint" placeholder="Search food, aid, counselling…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ChipRow>
        {RESOURCE_TYPES.map((t) => <Chip key={t} label={RESOURCE_LABELS[t]} selected={type === t} onClick={() => setType(type === t ? null : t)} />)}
      </ChipRow>
      <Notice>{data.error?.message}</Notice>
      {data.loading && !data.data ? <Loading /> : (
        <>
          <div className="relative z-0 mb-2 h-56 overflow-hidden rounded-2xl border-[1.5px] border-line bg-sunken">
            <Suspense fallback={null}><SupportMap resources={shown.map((x) => x.r)} here={here} /></Suspense>
          </div>
          <div className="mb-4 flex items-center justify-between gap-2 text-sm">
            <span className="text-ink-soft">{locMsg || (here ? 'Sorted by distance from you.' : '')}</span>
            {!here && <button className="inline-flex items-center gap-1 font-semibold text-heading underline underline-offset-4" onClick={locate}><Icon name="pin" size={16} /> Show distances</button>}
          </div>
          {shown.length === 0 && <Empty title="Nothing found" body="Try another word, or clear the filter. Your university's student affairs office can also help." />}
          <ul className="divide-y divide-line border-y border-line">
            {shown.map(({ r, d }) => <ResourceItem key={r.id} r={r} d={d} expanded={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />)}
          </ul>
          <Panel variant="highlight" className="mt-4">In an emergency, call <a className="font-semibold underline" href="tel:999">999</a> or <a className="font-semibold underline" href="tel:112">112</a>. Befrienders Kenya offers free, confidential emotional support.</Panel>

          {tips.length > 0 && (
            <section className="mt-6">
              <Label>Money tips</Label>
              <ul className="space-y-3">
                {tips.slice(0, 5).map((t) => (
                  <li key={t.id} className="border-l-[3px] border-coin pl-3">
                    <p className="font-semibold text-heading">{t.title}</p>
                    <p className="text-sm text-ink-soft">{t.body}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Panel className="mt-6">
            <p className="font-semibold text-heading">Need help with PesaFlex itself?</p>
            <p className="mt-1 text-sm text-ink-soft">Ask the PesaFlex team about your account, an entry or how the plan works{supportEmail ? `, or email ${supportEmail}` : ''}.</p>
            <Link to="/help" className="btn-primary mt-3 w-full">Contact PesaFlex support</Link>
          </Panel>
        </>
      )}
    </Screen>
  );
}

function ResourceItem({ r, d, expanded, onToggle }: { r: SupportResource; d: number | null; expanded: boolean; onToggle: () => void }) {
  const action = contactAction(r.contact);
  const hasPlace = r.latitude !== null && r.longitude !== null;
  return (
    <li>
      <button className="flex w-full items-center gap-3 py-3 text-left" aria-expanded={expanded} onClick={onToggle}>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[17px] font-bold text-heading">{r.name}</span>
          <span className="block text-sm text-ink-soft">{r.institution}{r.contact && !action ? ` · ${r.contact}` : ''}</span>
        </span>
        {d !== null && <span className="num shrink-0 text-sm text-ink-soft">{d < 10 ? d.toFixed(1) : Math.round(d)} km</span>}
        <Icon name="chevron" size={18} className={`shrink-0 text-ink-faint transition-transform ${expanded ? 'rotate-90' : ''}`} />
      </button>
      {expanded && (
        <div className="flex flex-wrap gap-2 pb-4">
          {action && <a className="btn-ghost" href={action.url} target={action.url.startsWith('http') ? '_blank' : undefined} rel="noreferrer">{action.label}</a>}
          {hasPlace && <a className="btn-ghost" href={`https://www.google.com/maps/search/?api=1&query=${r.latitude},${r.longitude}`} target="_blank" rel="noreferrer">Directions</a>}
          {!action && !hasPlace && <p className="text-sm text-ink-soft">Ask at {r.institution} for details.</p>}
        </div>
      )}
    </li>
  );
}
