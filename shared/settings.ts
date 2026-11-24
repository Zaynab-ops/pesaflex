/**
 * Platform settings that authorised staff can change at runtime. Each group is
 * validated with its own schema on read and write; defaults apply until changed.
 */
import { z } from 'zod';

const text = (max: number) =>
  z.string().trim().max(max).refine((s) => !/[\u0000-\u001F\u007F]/.test(s), 'Invalid characters');

export const settingsSchemas = {
  platform: z
    .object({
      supportEmail: z.string().trim().toLowerCase().email().max(254),
      supportPhone: z.string().trim().regex(/^\+?[0-9 ]{7,16}$/, 'Use digits, e.g. +254 700 000 000').or(z.literal('')),
      announcement: text(200),
    })
    .strict(),
  accounts: z
    .object({
      registrationOpen: z.boolean(),
      passwordMinLength: z.number().int().min(10).max(64),
      maxFailedLogins: z.number().int().min(3).max(10),
      lockoutMinutes: z.number().int().min(5).max(1440),
      studentIdleMinutes: z.number().int().min(15).max(43_200),
      staffIdleMinutes: z.number().int().min(5).max(60),
    })
    .strict(),
  transactions: z
    .object({
      maxEntryCents: z.number().int().min(10_000).max(1_000_000_000),
      mpesaImportEnabled: z.boolean(),
    })
    .strict(),
  planning: z
    .object({
      bufferPercent: z.number().int().min(0).max(30),
      criticalRunwayDays: z.number().int().min(1).max(30),
      overspendWarningPercent: z.number().int().min(50).max(100),
      essentialDueDays: z.number().int().min(1).max(14),
    })
    .strict(),
  lending: z
    .object({
      enabled: z.boolean(),
      limitMultiplier: z.number().min(1).max(5).multipleOf(0.5),
      maxLoanCents: z.number().int().min(10_000).max(10_000_000),
      maxGroupExposurePercent: z.number().int().min(10).max(90),
      maxInstalments: z.number().int().min(1).max(6),
      maxRepayDays: z.number().int().min(7).max(180),
      affordabilityPercent: z.number().int().min(5).max(80),
    })
    .strict(),
  maintenance: z
    .object({
      enabled: z.boolean(),
      message: text(240),
    })
    .strict(),
};
export type SettingsKey = keyof typeof settingsSchemas;
export const SETTINGS_KEYS = Object.keys(settingsSchemas) as SettingsKey[];
export type Settings = { [K in SettingsKey]: z.infer<(typeof settingsSchemas)[K]> };

export const DEFAULT_SETTINGS: Settings = {
  platform: { supportEmail: 'support@pesaflex.co.ke', supportPhone: '', announcement: '' },
  accounts: {
    registrationOpen: true,
    passwordMinLength: 10,
    maxFailedLogins: 5,
    lockoutMinutes: 15,
    studentIdleMinutes: 10_080, // 7 days, so the phone app stays signed in for a week of use
    staffIdleMinutes: 15,
  },
  transactions: { maxEntryCents: 50_000_000, mpesaImportEnabled: true }, // KSh 500,000 per entry
  // the survival engine's rules from the SFSP design (Chapter Five)
  planning: { bufferPercent: 10, criticalRunwayDays: 7, overspendWarningPercent: 80, essentialDueDays: 3 },
  // peer-to-peer lending rules from the SFSP design (FR17, NFR11)
  lending: {
    enabled: true,
    limitMultiplier: 2,              // a member may borrow up to 2 x what they have contributed
    maxLoanCents: 1_000_000,         // and never more than KSh 10,000
    maxGroupExposurePercent: 50,     // at most half of a group's pool may be lent out at once
    maxInstalments: 4,
    maxRepayDays: 90,
    affordabilityPercent: 30,        // repayments inside the plan may use at most 30% of the flexible money left
  },
  maintenance: { enabled: false, message: 'PesaFlex is being updated. Please check back shortly.' },
};

/** Groups that affect every user or account security: they need settings.manage and an explicit confirmation. */
export const SENSITIVE_SETTINGS: SettingsKey[] = ['accounts', 'maintenance', 'transactions', 'planning', 'lending'];

/** Currency is fixed: the student app only handles Kenyan shillings. */
export const SUPPORTED_CURRENCIES = [{ code: 'KES', name: 'Kenyan shilling', symbol: 'KSh' }] as const;
