/**
 * Admin portal contract: query/body schemas (validated on the server, reused by the client)
 * and the response shapes the API returns.
 */
import { z } from 'zod';
import { safeText, uuid, USER_STATUSES, type UserStatus } from './schemas.js';
import { STAFF_ROLES, type Permission, type StaffRole } from './permissions.js';
import type { Settings } from './settings.js';

const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(5).max(100).default(25);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/** Date range in Nairobi calendar days, inclusive. Defaults to the last 30 days. */
export const dateRange = {
  from: isoDate.optional(),
  to: isoDate.optional(),
};
const checkRange = <T extends { from?: string; to?: string }>(v: T) => !v.from || !v.to || v.from <= v.to;
const rangeMsg = { message: 'The start date must be before the end date', path: ['from'] };

export const TXN_STATUSES = ['successful', 'pending', 'failed', 'reversed'] as const;
export type TxnStatus = (typeof TXN_STATUSES)[number];
export const TXN_TYPES = ['income', 'expense'] as const;
export const TXN_SOURCES = ['manual', 'mpesa_sms', 'provider'] as const;
export type TxnSource = (typeof TXN_SOURCES)[number];
export const TXN_SOURCE_LABELS: Record<TxnSource, string> = {
  manual: 'Typed by student', mpesa_sms: 'M-Pesa SMS import', provider: 'Payment provider',
};

// ---------- queries ----------
export const rangeQuery = z.object({ ...dateRange }).strict().refine(checkRange, rangeMsg);

export const analyticsQuery = z
  .object({ ...dateRange, interval: z.enum(['day', 'week', 'month']).default('day') })
  .strict()
  .refine(checkRange, rangeMsg);

export const staffUserQuery = z
  .object({
    q: safeText(1, 80).optional(),
    status: z.enum(USER_STATUSES).optional(),
    flagged: z.enum(['true', 'false']).optional(),
    ...dateRange,
    sort: z.enum(['newest', 'oldest', 'name', 'last_active']).default('newest'),
    page,
    pageSize,
  })
  .strict()
  .refine(checkRange, rangeMsg);

export const transactionQuery = z
  .object({
    q: safeText(1, 80).optional(),
    status: z.enum(TXN_STATUSES).optional(),
    type: z.enum(TXN_TYPES).optional(),
    source: z.enum(TXN_SOURCES).optional(),
    categoryId: uuid.optional(),
    userId: uuid.optional(),
    ...dateRange,
    page,
    pageSize,
  })
  .strict()
  .refine(checkRange, rangeMsg);
export const transactionExportQuery = z
  .object({
    q: safeText(1, 80).optional(),
    status: z.enum(TXN_STATUSES).optional(),
    type: z.enum(TXN_TYPES).optional(),
    source: z.enum(TXN_SOURCES).optional(),
    categoryId: uuid.optional(),
    userId: uuid.optional(),
    ...dateRange,
  })
  .strict()
  .refine(checkRange, rangeMsg);

export const reportQuery = z
  .object({
    ...dateRange,
    granularity: z.enum(['day', 'week', 'month']).default('day'),
    categoryId: uuid.optional(),
  })
  .strict()
  .refine(checkRange, rangeMsg);
export const REPORT_KINDS = ['periods', 'failed', 'students', 'categories'] as const;
export const reportExportQuery = z
  .object({
    ...dateRange,
    granularity: z.enum(['day', 'week', 'month']).default('day'),
    categoryId: uuid.optional(),
    kind: z.enum(REPORT_KINDS),
  })
  .strict()
  .refine(checkRange, rangeMsg);

export const AUDIT_RESULTS = ['success', 'failure', 'denied'] as const;
export const auditLogQuery = z
  .object({
    action: z.string().regex(/^[a-z_.]{2,60}$/).optional(),
    result: z.enum(AUDIT_RESULTS).optional(),
    actor: safeText(1, 254).optional(),
    target: z.string().regex(/^[A-Za-z0-9-]{1,60}$/).optional(),
    ...dateRange,
    page,
    pageSize,
  })
  .strict()
  .refine(checkRange, rangeMsg);

export const TICKET_STATUSES = ['open', 'in_progress', 'waiting_on_student', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: 'Open', in_progress: 'In progress', waiting_on_student: 'Waiting on student', resolved: 'Resolved', closed: 'Closed',
};
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const ticketQuery = z
  .object({
    q: safeText(1, 80).optional(),
    status: z.enum([...TICKET_STATUSES, 'unresolved'] as const).optional(),
    category: z.enum(['account', 'transactions', 'budgeting', 'technical', 'complaint', 'other']).optional(),
    assigned: z.union([z.literal('me'), z.literal('none'), uuid]).optional(),
    page,
    pageSize,
  })
  .strict();
export const ticketUpdateInput = z
  .object({
    status: z.enum(TICKET_STATUSES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    category: z.enum(['account', 'transactions', 'budgeting', 'technical', 'complaint', 'other']).optional(),
    assignedTo: uuid.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export const staffReplyInput = z.object({ body: safeText(1, 4000), internal: z.boolean().default(false) }).strict();

export const notificationQuery = z.object({ unread: z.enum(['true', 'false']).optional(), page, pageSize }).strict();
export const NOTIFICATION_KIND_LABELS = {
  new_user: 'New student registrations',
  failed_transaction: 'Failed transactions',
  suspicious_activity: 'Suspicious account activity',
  system_error: 'System errors',
  admin_event: 'Important administrative events',
  support_ticket: 'New support requests',
} as const;
export type NotificationKind = keyof typeof NOTIFICATION_KIND_LABELS;
export const notificationPrefsInput = z
  .object({
    prefs: z
      .array(z.object({ kind: z.enum(Object.keys(NOTIFICATION_KIND_LABELS) as [NotificationKind, ...NotificationKind[]]), inApp: z.boolean(), email: z.boolean() }).strict())
      .min(1)
      .max(10),
  })
  .strict();

// ---------- actions ----------
export const reasonInput = z.object({ reason: safeText(5, 300) }).strict();
export const userStatusChange = z.object({ status: z.enum(USER_STATUSES), reason: safeText(5, 300) }).strict();
export const reverseInput = z
  .object({
    reason: safeText(10, 300),
    /** The staff member re-types the reference to confirm which record they are reversing. */
    confirmReference: z.string().trim().toUpperCase().regex(/^PF[A-Z0-9]{10}$/, 'Type the transaction reference'),
  })
  .strict();
export const createStaffInput = z
  .object({
    fullName: safeText(3, 80),
    email: z.string().trim().toLowerCase().email().max(254),
    role: z.enum(STAFF_ROLES),
  })
  .strict();
export const staffRoleInput = z.object({ role: z.enum(STAFF_ROLES), reason: safeText(5, 300) }).strict();
export const settingsUpdateInput = z
  .object({ value: z.record(z.unknown()), confirm: z.boolean().optional() })
  .strict();

// ---------- responses ----------
export interface StaffMe {
  id: string;
  fullName: string;
  email: string;
  role: StaffRole;
  permissions: Permission[];
  idleMinutes: number;
}

export interface CountSeriesPoint { period: string; count: number }
export interface DashboardResponse {
  range: { from: string; to: string };
  users: { total: number; active30d: number; newInRange: number; suspended: number; flagged: number };
  activity: { today: number; last7d: number; last30d: number };
  transactions: {
    total: number; successful: number; pending: number; failed: number; reversed: number;
    volumeCents: number; incomeCents: number; expenseCents: number;
  };
  registrations: CountSeriesPoint[];
  volume: { period: string; incomeCents: number; expenseCents: number; count: number }[];
  statusSeries: { period: string; successful: number; failed: number; pending: number; reversed: number }[];
  openTickets: number;
  recentTransactions: StaffTransactionRow[];
}

export interface AnalyticsResponse {
  range: { from: string; to: string };
  interval: 'day' | 'week' | 'month';
  registrations: CountSeriesPoint[];
  activeUsers: CountSeriesPoint[];
  volume: { period: string; incomeCents: number; expenseCents: number; count: number }[];
  statusSeries: { period: string; successful: number; failed: number; pending: number; reversed: number }[];
  categories: { categoryId: string | null; name: string; count: number; amountCents: number }[];
  sources: { source: TxnSource; count: number; amountCents: number }[];
  tags: { tag: string; count: number; amountCents: number }[];
  planners: { withPlan: number; activeStudents: number };
}

export interface StaffUserRow {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  university: string | null;
  status: UserStatus;
  flaggedAt: string | null;
  flagReason: string | null;
  lastActiveAt: string | null;
  createdAt: string;
}
export interface StaffUserProfile extends StaffUserRow {
  lastLoginAt: string | null;
  lockedUntil: string | null;
  failedLogins: number;
  flaggedBy: string | null;
  activeSessions: number;
  stats: { transactions: number; reversed: number; lastTransactionAt: string | null; openTickets: number; daysActive30d: number };
}
export interface ActivityEntry {
  id: number;
  action: string;
  result: string;
  actorEmail: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}

export interface StaffTransactionRow {
  id: string;
  reference: string;
  userId: string;
  userName: string;
  userEmail: string;
  type: 'income' | 'expense';
  status: TxnStatus;
  source: TxnSource;
  amountCents: number;
  categoryName: string | null;
  tag: string;
  mpesaCode: string | null;
  occurredAt: string;
  createdAt: string;
}
export interface StaffTransactionDetail extends StaffTransactionRow {
  note: string;
  failureReason: string | null;
  statusChangedAt: string | null;
  reversedBy: string | null;
  reversalReason: string | null;
  history: ActivityEntry[];
}

export interface ReportResponse {
  range: { from: string; to: string };
  granularity: 'day' | 'week' | 'month';
  categoryId: string | null;
  summary: {
    recorded: { count: number; volumeCents: number; incomeCents: number; expenseCents: number };
    statuses: Record<TxnStatus, number>;
    successRate: number | null;
    /** Money PesaFlex itself moved (provider-confirmed payments). Zero until a payment provider is connected. */
    moneyMovedCents: number;
    /** Sum of students' recorded income minus expenses, all time. Self-reported; PesaFlex holds no funds. */
    studentNetBalancesCents: number;
    studentsWithActivity: number;
    paymentProviderConnected: boolean;
    mpesaMode: 'off' | 'simulate' | 'sandbox' | 'production';
  };
  periods: {
    period: string; count: number; successful: number; failed: number; pending: number; reversed: number;
    incomeCents: number; expenseCents: number; successRate: number | null;
  }[];
  failed: StaffTransactionRow[];
  students: { userId: string; fullName: string; email: string; count: number; incomeCents: number; expenseCents: number; lastAt: string }[];
  categories: { categoryId: string | null; name: string; count: number; amountCents: number }[];
}

export interface TicketRow {
  id: string;
  reference: string;
  subject: string;
  category: string;
  status: TicketStatus;
  priority: TicketPriority;
  userId: string;
  userName: string;
  userEmail: string;
  assignedTo: string | null;
  assignedName: string | null;
  messages: number;
  lastMessageFromStaff: boolean | null;
  createdAt: string;
  updatedAt: string;
}
export interface TicketDetail extends TicketRow {
  thread: { id: string; fromStaff: boolean; internal: boolean; authorName: string; body: string; createdAt: string }[];
}
export interface TicketCounts { open: number; in_progress: number; waiting_on_student: number; resolved: number; closed: number; unassigned: number; mine: number }

export interface NotificationRow {
  id: number;
  kind: NotificationKind;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  targetType: string | null;
  targetId: string | null;
  createdAt: string;
  read: boolean;
}
export interface NotificationPrefs { prefs: { kind: NotificationKind; inApp: boolean; email: boolean }[]; emailConfigured: boolean }

export interface StaffMemberRow {
  id: string;
  fullName: string;
  email: string;
  role: StaffRole;
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
  createdBy: string | null;
  activeSessions: number;
  pendingInvite: boolean;
}
export interface CreateStaffResponse {
  member: StaffMemberRow;
  /** One-time set-password link. Returned only when e-mail is not configured, so the super admin can pass it on securely. */
  inviteLink: string | null;
  emailed: boolean;
}

export interface AuditRow {
  id: number;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  result: 'success' | 'failure' | 'denied';
  metadata: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}
export interface AuditVerifyResult { ok: boolean; checked: number; firstBrokenId: number | null; verifiedAt: string }

export interface SettingsResponse {
  settings: Settings;
  updated: Record<string, { at: string; by: string | null }>;
  currencies: readonly { code: string; name: string; symbol: string }[];
  environment: { emailConfigured: boolean; paymentProviderConnected: boolean; mpesaMode: 'off' | 'simulate' | 'sandbox' | 'production'; adminIpAllowlist: boolean };
}
