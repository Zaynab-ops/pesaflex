/**
 * Validation schemas shared by the React client and the Express API.
 * The server always re-validates: client-side checks are for UX only.
 *
 * Money is stored and sent as integer cents (KES x 100) to avoid float errors.
 * Every object schema is .strict(), so unknown keys (e.g. "role", "userId")
 * are rejected instead of silently passed on (mass-assignment protection).
 */
import { z } from 'zod';

// ---------- primitives ----------
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** Plain text: trimmed, length-bounded, no control characters. Rendered as text, never as HTML. */
export const safeText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !CONTROL_CHARS.test(s), 'Contains invalid characters');

export const uuid = z.string().uuid();
export const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
/** KES 0 – 10,000,000 in cents. */
export const cents = z.number().int().min(0).max(1_000_000_000);
export const positiveCents = cents.refine((n) => n > 0, 'Amount must be more than zero');
export const mpesaCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{10}$/, 'M-Pesa codes have 10 letters/digits');

const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(5).max(100).default(20);

export { type Role, type StaffRole } from './permissions.js';
import type { Role } from './permissions.js';
export const USER_STATUSES = ['active', 'suspended', 'deleted'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

// ---------- auth ----------
export const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
/** Kenyan mobile number, stored as +2547XXXXXXXX or +2541XXXXXXXX. */
export const kePhone = z
  .string()
  .trim()
  .transform((s) => s.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^(?:\+?254|0)(7|1)\d{8}$/, 'Use a Kenyan mobile number, e.g. 0712 345 678'))
  .transform((s) => '+254' + s.replace(/^(?:\+?254|0)/, ''));

export const loginInput = z
  .object({
    email,
    password: z.string().min(1, 'Enter your password').max(128),
  })
  .strict();

/** Strength rules (length from settings, letters + numbers, not common) are checked on the server. */
export const newPassword = z.string().min(10, 'Use at least 10 characters').max(128);

export const registerInput = z
  .object({
    fullName: safeText(3, 80),
    email,
    phone: kePhone.optional(),
    university: safeText(2, 80).optional(),
    password: newPassword,
    /** Data Protection Act 2019: an account is only created once the privacy notice is accepted. */
    consent: z.literal(true, { errorMap: () => ({ message: 'Please accept the privacy notice to continue' }) }),
    alertChannels: z.array(z.enum(['in_app', 'push', 'sms', 'email'])).max(4).optional(),
  })
  .strict();

export const forgotPasswordInput = z.object({ email }).strict();
export const resetPasswordInput = z
  .object({ token: z.string().regex(/^[A-Za-z0-9_-]{30,100}$/, 'This link is not valid'), password: newPassword })
  .strict();

// ---------- student: support ----------
export const TICKET_CATEGORIES = ['account', 'transactions', 'budgeting', 'technical', 'complaint', 'other'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  account: 'Account and sign-in', transactions: 'Transactions', budgeting: 'Budgeting and plans',
  technical: 'App not working', complaint: 'Complaint', other: 'Something else',
};
export const newTicketInput = z
  .object({ subject: safeText(5, 120), category: z.enum(TICKET_CATEGORIES), body: safeText(10, 4000) })
  .strict();
export const ticketReplyInput = z.object({ body: safeText(1, 4000) }).strict();

// ---------- student: plan & transactions ----------
export const allocationsInput = z
  .object({
    allocations: z
      .array(z.object({ categoryId: uuid, amountCents: cents }).strict())
      .min(1)
      .max(30)
      .refine((a) => new Set(a.map((x) => x.categoryId)).size === a.length, 'Each category can appear once'),
  })
  .strict();

export const QUICK_TAGS = ['HELB_DISBURSEMENT', 'PARENT_ALLOWANCE', 'SIDE_HUSTLE', 'MPESA', 'MANUAL'] as const;
export type QuickTag = (typeof QUICK_TAGS)[number];
export const QUICK_TAG_LABELS: Record<QuickTag, string> = {
  HELB_DISBURSEMENT: 'HELB Disbursement',
  PARENT_ALLOWANCE: 'Parent Allowance',
  SIDE_HUSTLE: 'Side Hustle',
  MPESA: 'M-Pesa',
  MANUAL: 'Manual entry',
};

export const transactionInput = z
  .object({
    type: z.enum(['income', 'expense']),
    amountCents: positiveCents,
    categoryId: uuid.nullable().default(null),
    tag: z.enum(QUICK_TAGS).default('MANUAL'),
    note: safeText(0, 140).default(''),
    occurredAt: z.string().datetime({ offset: true }),
    mpesaCode: mpesaCode.nullable().default(null),
    /** Set by the app for every entry; makes a retried upload of an offline entry safe. */
    clientRef: uuid.optional(),
    /** The entry was saved on the phone while offline and uploaded later. */
    queuedOffline: z.boolean().optional(),
    /** The category the model suggested, kept with the student's choice to retrain the model. */
    suggestedSlug: z.string().regex(/^[a-z-]{2,40}$/).nullable().optional(),
    /** The scanned receipt this entry came from. */
    receiptId: uuid.optional(),
  })
  .strict()
  .refine((t) => t.type === 'income' || t.categoryId !== null, {
    message: 'Pick a category for an expense',
    path: ['categoryId'],
  })
  .refine((t) => t.type === 'expense' || t.categoryId === null, {
    message: 'Income has no spending category',
    path: ['categoryId'],
  })
  .refine((t) => new Date(t.occurredAt).getTime() <= Date.now() + 5 * 60_000, {
    message: 'Date cannot be in the future',
    path: ['occurredAt'],
  });
export type TransactionInput = z.infer<typeof transactionInput>;

export const mpesaSmsInput = z.object({ sms: safeText(20, 1000) }).strict();

// ---------- admin ----------
export const adminUserQuery = z
  .object({
    q: safeText(1, 80).optional(),
    status: z.enum(USER_STATUSES).optional(),
    page,
    pageSize,
  })
  .strict();

export const userStatusInput = z
  .object({
    status: z.enum(USER_STATUSES),
    reason: safeText(5, 300),
  })
  .strict();

const categoryName = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[\p{L}\p{N} &/'-]+$/u, "Letters, numbers, spaces and & / ' - only");
const categoryIcon = z.string().regex(/^[a-z0-9-]{1,32}$/).nullable();
export const categoryInput = z
  .object({
    name: categoryName,
    icon: categoryIcon.default(null),
    sortOrder: z.number().int().min(0).max(999).default(100),
    isActive: z.boolean().default(true),
    kind: z.enum(['essential', 'flexible']).default('flexible'),
  })
  .strict();
/** PATCH body: every field optional, no defaults (so omitted fields are left unchanged). */
export const categoryPatch = z
  .object({
    name: categoryName.optional(),
    icon: categoryIcon.optional(),
    sortOrder: z.number().int().min(0).max(999).optional(),
    isActive: z.boolean().optional(),
    kind: z.enum(['essential', 'flexible']).optional(),
  })
  .strict();

export const tipInput = z
  .object({
    title: safeText(3, 120),
    body: safeText(10, 2000),
    isPublished: z.boolean().default(false),
  })
  .strict();
export const tipPatch = z
  .object({ title: safeText(3, 120).optional(), body: safeText(10, 2000).optional(), isPublished: z.boolean().optional() })
  .strict();

export const auditQuery = z
  .object({
    action: z.string().regex(/^[a-z_.]{2,60}$/).optional(),
    actorId: uuid.optional(),
    page,
    pageSize,
  })
  .strict();

export const growthQuery = z.object({ months: z.coerce.number().int().min(3).max(24).default(12) }).strict();

export const idParam = z.object({ id: uuid }).strict();
export const monthParam = z.object({ month }).strict();

// ---------- response shapes (typed contract for the client) ----------
export interface PlanCategory {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  budgetedCents: number;
  actualCents: number;
}
export interface PlanResponse {
  month: string;
  daysInMonth: number;
  /** Day of month "today" in Nairobi, or null if the month is not the current one. */
  today: number | null;
  categories: PlanCategory[];
  daily: { day: number; spentCents: number }[];
  overview: {
    balanceCents: number;
    monthlySpentCents: number;
    totalSavedCents: number;
    budgetLimitCents: number;
  };
}
export interface MpesaDraft {
  type: 'income' | 'expense';
  amountCents: number;
  mpesaCode: string;
  occurredAt: string;
  counterparty: string | null;
  tag: 'MPESA';
}
export interface AdminMetrics {
  activeStudents: number;
  monthlyVolumeCents: number;
  flaggedAccounts: number;
  errorRate: number; // 0..1 over the last 15 minutes
  requestsLast15m: number;
  uptimeSeconds: number;
}
export interface GrowthPoint {
  month: string;
  newStudents: number;
  activePlanners: number;
}
export interface AdminUserRow {
  id: string;
  fullName: string;
  email: string;
  university: string | null;
  status: UserStatus;
  flaggedAt: string | null;
  flagReason: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}
export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface AuditEntry {
  id: number;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}
export interface Category {
  id: string;
  name: string;
  slug: string;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
  /** essential: protected in a survival plan (rent, fare, food); flexible: day-to-day spending */
  kind?: 'essential' | 'flexible';
}
export interface Tip {
  id: string;
  title: string;
  body: string;
  isPublished: boolean;
  updatedAt: string;
}
export interface SessionUser {
  id: string;
  role: Role;
  fullName: string;
  email: string;
}
export interface PublicStatus {
  maintenance: { enabled: boolean; message: string };
  registrationOpen: boolean;
  passwordMinLength: number;
  supportEmail: string;
  announcement: string;
  mpesaImportEnabled: boolean;
  maxEntryCents: number;
}
export interface StudentTicket {
  id: string;
  reference: string;
  subject: string;
  category: TicketCategory;
  status: string;
  createdAt: string;
  updatedAt: string;
  messages?: { id: string; fromStaff: boolean; authorName: string; body: string; createdAt: string }[];
}
