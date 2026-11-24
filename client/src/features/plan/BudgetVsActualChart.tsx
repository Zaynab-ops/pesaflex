import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PlanCategory } from '@shared/schemas';
import { kes, kesCompact } from '../../lib/format';

/** Budgeted vs actual spending per category. Bars over budget turn red. */
export function BudgetVsActualChart({ categories }: { categories: PlanCategory[] }) {
  const data = categories
    .filter((c) => c.budgetedCents > 0 || c.actualCents > 0)
    .map((c) => ({ name: c.name, budgeted: c.budgetedCents, actual: c.actualCents, over: c.actualCents > c.budgetedCents }));
  if (data.length === 0) return <p className="py-10 text-center text-sm text-ink-soft">Add amounts to your plan to compare them with what you spend.</p>;
  return (
    <div style={{ height: Math.max(220, data.length * 54) }} className="w-full"
      role="img" aria-label={data.map((d) => `${d.name}: spent ${kes(d.actual)} of ${kes(d.budgeted)}`).join('. ')}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid stroke="#DCE4DE" horizontal={false} />
          <XAxis type="number" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#8A9890', fontFamily: 'DM Mono' }} tickFormatter={(v: number) => kesCompact(v)} />
          <YAxis type="category" dataKey="name" width={118} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#14201B' }} />
          <Tooltip
            cursor={{ fill: '#E8F3EC' }}
            formatter={(v: number, k: string) => [kes(v), k === 'budgeted' ? 'Budgeted' : 'Spent']}
            contentStyle={{ borderRadius: 12, borderColor: '#DCE4DE', fontSize: 12 }}
          />
          <Bar dataKey="budgeted" fill="#D6EBDF" stroke="#1F7A55" strokeWidth={1} radius={[0, 6, 6, 0]} maxBarSize={14} />
          <Bar dataKey="actual" radius={[0, 6, 6, 0]} maxBarSize={14}>
            {data.map((d) => <Cell key={d.name} fill={d.over ? '#C2412D' : '#0F3D2E'} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
