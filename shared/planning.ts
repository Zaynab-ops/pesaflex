/**
 * Survival planning (from the SFSP app): funding events, survival plans,
 * savings goals, student alerts and support resources. Shared by API and client.
 * Money is integer cents; calendar days are 'YYYY-MM-DD' in Nairobi time.
 */
import { z } from 'zod';
import { cents, kePhone, positiveCents, safeText, uuid } from './schemas.js';

export const isoDay = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Use YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Not a real date');

// ---------- funding ----------
export const FUNDING_SOURCES = ['FAMILY', 'HELB_LOAN', 'BURSARY', 'SCHOLARSHIP', 'PART_TIME_JOB', 'OTHER'] as const;
export type FundingSource = (typeof FUNDING_SOURCES)[number];
export const FUNDING_LABELS: Record<FundingSource, string> = {
  FAMILY: 'Family', HELB_LOAN: 'HELB loan', BURSARY: 'Bursary', SCHOLARSHIP: 'Scholarship', PART_TIME_JOB: 'Part-time job', OTHER: 'Other',
};
export const fundingInput = z
  .object({
    source: z.enum(FUNDING_SOURCES),
    amountCents: positiveCents,
    receivedOn: isoDay,
    periodEnd: isoDay,
    note: safeText(0, 300).default(''),
  })
  .strict()
  .refine((f) => f.periodEnd > f.receivedOn, { message: 'Must be after the day you received it', path: ['periodEnd'] });
export type FundingInput = z.infer<typeof fundingInput>;

// ---------- plans ----------
export const essentialInput = z
  .object({
    name: safeText(2, 60),
    amountCents: positiveCents,
    categoryId: uuid.nullable().default(null),
    dueDate: isoDay.nullable().default(null),
  })
  .strict();
export const planInput = z
  .object({
    fundingId: uuid,
    essentials: z.array(essentialInput).max(30),
    goalContributions: z.array(z.object({ goalId: uuid, amountCents: positiveCents }).strict()).max(10),
  })
  .strict()
  .refine((p) => new Set(p.goalContributions.map((g) => g.goalId)).size === p.goalContributions.length, {
    message: 'Each goal can only appear once', path: ['goalContributions'],
  });
export type PlanInput = z.infer<typeof planInput>;
export const essentialPaidInput = z.object({ isPaid: z.boolean() }).strict();

export type Level = 'ON_TRACK' | 'WARNING' | 'OVER' | 'CRITICAL';
export interface PlanTotals { fundingCents: number; essentialsCents: number; bufferCents: number; goalsCents: number; flexibleCents: number }
export interface Envelope { weekNo: number; startDate: string; endDate: string; days: number; allocatedCents: number }
export interface PlanPreview {
  startDate: string; endDate: string; planningDays: number; bufferPercent: number;
  totals: PlanTotals; dailyLimitCents: number; envelopes: Envelope[];
}
export interface PlanEssential { id: string; name: string; amountCents: number; categoryId: string | null; dueDate: string | null; isPaid: boolean }
export interface SurvivalPlan {
  id: string;
  status: 'active' | 'completed' | 'abandoned';
  startDate: string;
  endDate: string;
  planningDays: number;
  bufferPercent: number;
  totals: PlanTotals;
  dailyLimitCents: number;
  funding: { source: FundingSource; receivedOn: string; note: string };
  essentials: PlanEssential[];
  /** Live position; null once the plan is closed. */
  status_: null | {
    today: string;
    dayNo: number;
    daysLeft: number;
    ended: boolean;
    safeToSpendCents: number;
    spentTodayCents: number;
    leftTodayCents: number;
    spentTotalCents: number;
    remainingFlexibleCents: number;
    avgDailyCents: number;
    /** null: no recent spending, so the money outlasts the plan */
    runwayDays: number | null;
    runsOutEarly: boolean;
    level: Level;
    currentWeek: number | null;
    weekPercentUsed: number;
    envelopes: (Envelope & { spentCents: number; remainingCents: number })[];
    /** spending by category inside the plan period */
    byCategory: { categoryId: string | null; name: string; spentCents: number }[];
  };
}

// ---------- goals ----------
export const goalInput = z
  .object({ name: safeText(2, 60), targetCents: positiveCents, deadline: isoDay.nullable().default(null) })
  .strict();
export const depositInput = z.object({ amountCents: positiveCents }).strict();
export interface Goal { id: string; name: string; targetCents: number; savedCents: number; percent: number; deadline: string | null }

// ---------- alerts ----------
export type AlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL';
export type AlertType = 'RUNWAY_SHORT' | 'OVERSPEND' | 'ESSENTIAL_DUE' | 'SUPPORT_SUGGESTION' | 'LOAN_VOTE' | 'LOAN_UPDATE' | 'REPAYMENT_DUE' | 'PAYMENT';
export interface StudentAlert { id: string; type: AlertType; severity: AlertSeverity; message: string; isRead: boolean; createdAt: string }

// ---------- support directory ----------
export const RESOURCE_TYPES = ['FOOD_SUPPORT', 'FINANCIAL_AID', 'COUNSELLING', 'EMERGENCY'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];
export const RESOURCE_LABELS: Record<ResourceType, string> = {
  FOOD_SUPPORT: 'Food support', FINANCIAL_AID: 'Financial aid', COUNSELLING: 'Counselling', EMERGENCY: 'Emergency',
};
export interface SupportResource {
  id: string; name: string; type: ResourceType; institution: string; contact: string | null;
  latitude: number | null; longitude: number | null; isActive?: boolean;
}
const coord = (min: number, max: number) => z.number().min(min).max(max).nullable().default(null);
export const resourceInput = z
  .object({
    name: safeText(3, 120),
    type: z.enum(RESOURCE_TYPES),
    institution: safeText(2, 120),
    contact: safeText(3, 120).nullable().default(null),
    latitude: coord(-90, 90),
    longitude: coord(-180, 180),
    isActive: z.boolean().default(true),
  })
  .strict()
  .refine((r) => (r.latitude === null) === (r.longitude === null), { message: 'Give both latitude and longitude, or neither', path: ['longitude'] });
export const resourcePatch = z
  .object({
    name: safeText(3, 120).optional(),
    type: z.enum(RESOURCE_TYPES).optional(),
    institution: safeText(2, 120).optional(),
    contact: safeText(3, 120).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

// ---------- expenses list and profile ----------
export const expenseListQuery = z
  .object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(30),
    from: isoDay.optional(),
  })
  .strict();
export interface ExpenseRow {
  id: string; reference: string; type: 'income' | 'expense'; amountCents: number; note: string; tag: string;
  category: { id: string; name: string } | null; occurredAt: string; source: string; mpesaCode: string | null;
}
export const removeEntryInput = z.object({ reason: safeText(0, 140).default('') }).strict();

/** Profile fields a student can change. Email and role are never editable here. */
export const profileInput = z
  .object({
    fullName: safeText(3, 80).optional(),
    university: safeText(2, 80).nullable().optional(),
    phone: kePhone.nullable().optional(),
  })
  .strict();

export { cents };
