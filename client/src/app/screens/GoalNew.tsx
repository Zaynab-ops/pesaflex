import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { addDaysIso, pf, todayIso } from '../data';
import { AmountBox, Field, Notice, Screen, readCents } from '../ui';

export default function GoalNew() {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [deadline, setDeadline] = useState('');
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const nameId = useId(); const dateId = useId();
  async function save() {
    setError(''); setFields({}); setBusy(true);
    try {
      await pf.addGoal({ name: name.trim(), targetCents: readCents(target), deadline: deadline || null });
      nav('/goals', { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.details) setFields(Object.fromEntries(e.details.map((d) => [d.path, d.message])));
      setError(e instanceof Error ? e.message : 'Could not create the goal');
    } finally { setBusy(false); }
  }
  return (
    <Screen title="New goal" back="/goals">
      <Notice>{error}</Notice>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
        <Field label="Goal name" htmlFor={nameId} error={fields.name}>
          <input id={nameId} className="field !py-3 text-base" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Laptop fund" />
        </Field>
        <AmountBox label="Target amount" value={target} onChange={setTarget} error={fields.targetCents} />
        <Field label="Target date (optional)" htmlFor={dateId} error={fields.deadline}>
          <input id={dateId} type="date" className="field !py-3 text-base" min={addDaysIso(todayIso(), 1)} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>
        <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy || name.trim().length < 2 || !(readCents(target) > 0)}>{busy ? 'Creating…' : 'Create goal'}</button>
      </form>
    </Screen>
  );
}
