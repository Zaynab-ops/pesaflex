import type {
  ExpenseRow, FundingInput, Goal, PlanInput, PlanPreview, StudentAlert, SupportResource, SurvivalPlan,
} from '@shared/planning';
import type { MpesaDraft } from '@shared/schemas';
import type {
  AlertPrefs, CategorySuggestion, GroupDetail, GroupInput, GroupSummary, LoanInput, LoanQuote, LoanSummary, PaymentSummary, ReceiptScan,
} from '@shared/groups';
import { api, upload } from '../lib/api';

export interface StudentCategory { id: string; name: string; slug: string; icon: string | null; kind: 'essential' | 'flexible' }
export interface Capabilities {
  mpesa: 'off' | 'simulate' | 'sandbox' | 'production'; receipts: 'mindee' | 'tesseract'; push: boolean; sms: boolean;
  model: { version: number; testAccuracy: number; classes: string[] };
}
export interface Profile { fullName: string; email: string; phone: string | null; university: string | null; createdAt: string }

/** Typed calls to the student API used by the app screens. */
export const pf = {
  currentPlan: () => api.get<{ plan: SurvivalPlan | null }>('/api/student/plans/current').then((r) => r.plan),
  previewPlan: (input: PlanInput) => api.post<{ preview: PlanPreview }>('/api/student/plans/preview', input).then((r) => r.preview),
  createPlan: (input: PlanInput) => api.post<{ plan: SurvivalPlan }>('/api/student/plans', input).then((r) => r.plan),
  closePlan: (id: string) => api.post<{ plan: SurvivalPlan }>(`/api/student/plans/${id}/close`).then((r) => r.plan),
  setEssentialPaid: (planId: string, essentialId: string, isPaid: boolean) =>
    api.patch<{ plan: SurvivalPlan }>(`/api/student/plans/${planId}/essentials/${essentialId}`, { isPaid }).then((r) => r.plan),
  createFunding: (body: FundingInput) => api.post<{ fundingEvent: { id: string } }>('/api/student/funding', body).then((r) => r.fundingEvent),
  updateFunding: (id: string, body: FundingInput) => api.patch<{ fundingEvent: { id: string } }>(`/api/student/funding/${id}`, body).then((r) => r.fundingEvent),

  categories: () => api.get<{ categories: StudentCategory[] }>('/api/student/categories').then((r) => r.categories),
  entries: (page = 1, pageSize = 30, from?: string) =>
    api.get<{ items: ExpenseRow[]; total: number; page: number; pageSize: number }>(
      `/api/student/expenses?page=${page}&pageSize=${pageSize}${from ? `&from=${from}` : ''}`),
  addEntry: (body: Record<string, unknown>) =>
    api.post<{ id: string; reference: string; plan: { safeToSpendCents: number; leftTodayCents: number } | null }>('/api/student/transactions', body),
  removeEntry: (id: string, reason = '') => api.post<{ removed: string }>(`/api/student/transactions/${id}/remove`, { reason }),
  parseSms: (sms: string) => api.post<{ draft: MpesaDraft }>('/api/student/transactions/mpesa/parse', { sms }).then((r) => r.draft),

  goals: () => api.get<{ goals: Goal[] }>('/api/student/goals').then((r) => r.goals),
  addGoal: (body: { name: string; targetCents: number; deadline: string | null }) => api.post<{ goal: Goal }>('/api/student/goals', body).then((r) => r.goal),
  deposit: (id: string, amountCents: number) => api.post<{ goal: Goal }>(`/api/student/goals/${id}/deposits`, { amountCents }).then((r) => r.goal),
  deleteGoal: (id: string) => api.del<void>(`/api/student/goals/${id}`),

  alerts: () => api.get<{ alerts: StudentAlert[]; unreadCount: number }>('/api/student/alerts'),
  unread: () => api.get<{ unreadCount: number }>('/api/student/alerts?unread=true').then((r) => r.unreadCount),
  markRead: (id: string) => api.patch<void>(`/api/student/alerts/${id}/read`, {}),
  markAllRead: () => api.post<{ marked: number }>('/api/student/alerts/read-all'),

  resources: () => api.get<{ resources: SupportResource[] }>('/api/student/resources').then((r) => r.resources),
  tips: () => api.get<{ tips: { id: string; title: string; body: string }[] }>('/api/student/tips').then((r) => r.tips),

  // group savings and peer loans
  groups: () => api.get<{ groups: GroupSummary[] }>('/api/student/groups').then((r) => r.groups),
  group: (id: string) => api.get<{ group: GroupDetail }>(`/api/student/groups/${id}`).then((r) => r.group),
  createGroup: (body: GroupInput) => api.post<{ group: GroupSummary }>('/api/student/groups', body).then((r) => r.group),
  joinGroup: (code: string) => api.post<{ group: GroupSummary }>('/api/student/groups/join', { code }).then((r) => r.group),
  leaveGroup: (id: string) => api.post<void>(`/api/student/groups/${id}/leave`),
  contribute: (id: string) => api.post<{ paymentId: string }>(`/api/student/groups/${id}/contribute`).then((r) => r.paymentId),
  payout: (id: string) => api.post<{ paymentId: string }>(`/api/student/groups/${id}/payout`).then((r) => r.paymentId),
  loanQuote: (groupId: string, q: { principalCents: number; instalments: number; firstDueDate: string }) =>
    api.get<{ quote: LoanQuote }>(`/api/student/groups/${groupId}/loans/quote?principalCents=${q.principalCents}&instalments=${q.instalments}&firstDueDate=${q.firstDueDate}`).then((r) => r.quote),
  requestLoan: (groupId: string, body: LoanInput) => api.post<{ loan: LoanSummary }>(`/api/student/groups/${groupId}/loans`, body).then((r) => r.loan),
  loans: () => api.get<{ loans: LoanSummary[] }>('/api/student/loans').then((r) => r.loans),
  vote: (loanId: string, approve: boolean) => api.post<{ loan: LoanSummary }>(`/api/student/loans/${loanId}/vote`, { approve }).then((r) => r.loan),
  cancelLoan: (loanId: string) => api.post<void>(`/api/student/loans/${loanId}/cancel`),
  retryPayout: (loanId: string) => api.post<{ ok: true }>(`/api/student/loans/${loanId}/disburse`),
  repay: (loanId: string, instalmentId: string) => api.post<{ paymentId: string }>(`/api/student/loans/${loanId}/repay`, { instalmentId }).then((r) => r.paymentId),
  payment: (id: string) => api.get<{ payment: PaymentSummary }>(`/api/student/payments/${id}`).then((r) => r.payment),

  // receipts, suggestions, alerts, privacy
  scanReceipt: (file: Blob) => { const f = new FormData(); f.append('image', file, 'receipt.jpg'); return upload<{ receipt: ReceiptScan }>('/api/student/receipts', f).then((r) => r.receipt); },
  categorise: (text: string) => api.post<{ suggestion: CategorySuggestion }>('/api/student/categorise', { text }).then((r) => r.suggestion),
  capabilities: () => api.get<Capabilities>('/api/student/capabilities'),
  alertPrefs: () => api.get<{ preferences: AlertPrefs; available: { push: boolean; sms: boolean; email: boolean; hasPhone: boolean } }>('/api/student/alert-preferences'),
  saveAlertPrefs: (p: AlertPrefs) => api.put<{ preferences: AlertPrefs }>('/api/student/alert-preferences', p).then((r) => r.preferences),
  pushKey: () => api.get<{ publicKey: string | null }>('/api/student/push/key').then((r) => r.publicKey),
  pushSubscribe: (s: PushSubscriptionJSON) => api.post<{ ok: true }>('/api/student/push/subscribe', { endpoint: s.endpoint, keys: s.keys }),
  pushUnsubscribe: (endpoint: string) => api.post<void>('/api/student/push/unsubscribe', { endpoint }),
  deleteAccount: (password: string) => api.post<void>('/api/student/account/delete', { password, confirm: 'DELETE' }),

  profile: () => api.get<{ profile: Profile }>('/api/student/profile').then((r) => r.profile),
  updateProfile: (body: Partial<Pick<Profile, 'fullName' | 'phone' | 'university'>>) =>
    api.patch<{ profile: Profile }>('/api/student/profile', body).then((r) => r.profile),
};

// ---------- dates (calendar days are 'YYYY-MM-DD' in Nairobi) ----------
export const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
export const addDaysIso = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const spanDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
/** "14 Nov" */
export const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** "Apr 2027" */
export const monthYear = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "KSh 1,250" without decimals; negative numbers keep their sign. */
export const ksh = (cents: number) => `KSh ${Math.round(cents / 100).toLocaleString('en-KE')}`;
/** "1,250" */
export const whole = (cents: number) => Math.round(cents / 100).toLocaleString('en-KE');

/** A fresh id for each entry, so an entry saved offline and uploaded twice is recorded once. */
export const newRef = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16)));
