/**
 * Group savings (chamas), peer-to-peer loans, M-Pesa payment requests, receipts, category
 * suggestions, alert preferences and offline entries. Shared by the API and the client.
 * Money is integer cents; M-Pesa only moves whole shillings, so payment amounts are multiples of 100.
 */
import { z } from 'zod';
import { isoDay } from './planning.js';
import { cents, safeText, uuid } from './schemas.js';

const wholeShillings = cents.refine((n) => n > 0 && n % 100 === 0, 'Use whole shillings');

// ---------- groups ----------
export const FREQUENCIES = ['weekly', 'monthly'] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const groupInput = z
  .object({
    name: safeText(3, 60),
    contributionCents: wholeShillings.refine((n) => n >= 10_000, 'At least KSh 100'),
    frequency: z.enum(FREQUENCIES),
    loanFeePercent: z.number().min(0).max(10).multipleOf(0.5).default(0),
    startsOn: isoDay,
  })
  .strict();
export type GroupInput = z.infer<typeof groupInput>;
export const joinInput = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, 'Codes have 6 letters and digits') }).strict();

export interface GroupMember {
  userId: string; name: string; role: 'chair' | 'member'; payoutPosition: number;
  paidThisCycle: boolean; isMe: boolean;
}
export interface GroupSummary {
  id: string; name: string; joinCode: string; contributionCents: number; frequency: Frequency; loanFeePercent: number;
  startsOn: string; myRole: 'chair' | 'member'; memberCount: number;
  balanceCents: number;           // contributions + repayments - loans out - payouts
  cycleNo: number; cycleStart: string; cycleEnd: string;
  paidThisCycle: boolean;
}
export interface GroupDetail extends GroupSummary {
  members: GroupMember[];
  nextPayout: { userId: string; name: string; date: string } | null;
  collectedThisCycleCents: number;
  myContributionsCents: number;
  myLimitCents: number;           // what I could borrow now
  loans: LoanSummary[];
  pending: PaymentSummary[];      // my payments still waiting for M-Pesa
}

// ---------- loans ----------
export const LOAN_PURPOSES = ['RENT_GAP', 'COURSE_MATERIALS', 'MEDICAL', 'FOOD', 'OTHER'] as const;
export type LoanPurpose = (typeof LOAN_PURPOSES)[number];
export const LOAN_PURPOSE_LABELS: Record<LoanPurpose, string> = {
  RENT_GAP: 'Rent gap', COURSE_MATERIALS: 'Course materials', MEDICAL: 'Medical', FOOD: 'Food', OTHER: 'Other',
};
export const loanInput = z
  .object({
    principalCents: wholeShillings,
    purpose: z.enum(LOAN_PURPOSES),
    instalments: z.number().int().min(1).max(6),
    firstDueDate: isoDay,
  })
  .strict();
export type LoanInput = z.infer<typeof loanInput>;
export const voteInput = z.object({ approve: z.boolean() }).strict();

export type LoanStatus = 'voting' | 'approved' | 'rejected' | 'disbursing' | 'disbursed' | 'repaid' | 'cancelled';
export interface Instalment { id: string; seq: number; dueDate: string; amountCents: number; paidAt: string | null }
export interface LoanSummary {
  id: string; groupId: string; groupName: string; borrowerId: string; borrowerName: string; isMine: boolean;
  principalCents: number; feeCents: number; totalCents: number; purpose: LoanPurpose; status: LoanStatus;
  votesNeeded: number; approvals: number; rejections: number; memberCount: number;
  myVote: boolean | null; requestedAt: string; disbursedAt: string | null;
  instalments: Instalment[];
}

/** What the student sees before sending a loan request (WF-11). */
export interface LoanQuote {
  poolCents: number; limitCents: number; myContributionsCents: number; limitMultiplier: number;
  feePercent: number; feeCents: number; totalCents: number;
  schedule: { seq: number; dueDate: string; amountCents: number }[];
  affordability: {
    ok: boolean; reason: string | null;
    dailyBeforeCents: number | null; dailyAfterCents: number | null;
    repaymentsInPlanCents: number; remainingFlexibleCents: number | null;
  };
  allowed: boolean; problems: string[];
}

// ---------- payments ----------
export type PaymentKind = 'contribution' | 'repayment' | 'loan_payout' | 'group_payout';
export type PaymentStatus = 'pending' | 'success' | 'failed';
export interface PaymentSummary {
  id: string; kind: PaymentKind; amountCents: number; status: PaymentStatus; resultDesc: string | null;
  mpesaReceipt: string | null; simulated: boolean; createdAt: string;
}
export const contributeInput = z.object({}).strict();
export const repayInput = z.object({ instalmentId: uuid }).strict();

// ---------- receipts and category suggestions ----------
export interface ReceiptScan {
  id: string; provider: 'mindee' | 'tesseract'; merchant: string | null; totalCents: number | null; date: string | null;
  confidence: number; suggestedCategoryId: string | null; suggestedCategoryConfidence: number | null;
}
export const categoriseInput = z.object({ text: safeText(2, 200) }).strict();
export interface CategorySuggestion { categoryId: string | null; slug: string | null; name: string | null; confidence: number }

// ---------- alert preferences ----------
export const ALERT_CHANNELS = ['in_app', 'push', 'sms', 'email'] as const;
export type AlertChannel = (typeof ALERT_CHANNELS)[number];
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
export const alertPrefsInput = z
  .object({
    alertChannels: z.array(z.enum(ALERT_CHANNELS)).min(1).max(4)
      .transform((a) => [...new Set(['in_app', ...a])] as AlertChannel[]),
    quietStart: hhmm.nullable(),
    quietEnd: hhmm.nullable(),
  })
  .strict()
  .refine((p) => (p.quietStart === null) === (p.quietEnd === null), { message: 'Set both times or neither', path: ['quietEnd'] });
export type AlertPrefs = z.infer<typeof alertPrefsInput>;
export const pushSubscriptionInput = z
  .object({
    endpoint: z.string().url().max(1000).refine((u) => u.startsWith('https://'), 'Push endpoints use https'),
    keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }).strict(),
  })
  .strict();

// ---------- data protection ----------
export const deleteAccountInput = z.object({ password: z.string().min(1).max(128), confirm: z.literal('DELETE') }).strict();
