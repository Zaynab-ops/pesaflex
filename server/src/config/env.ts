import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().min(1),
  /** Comma-separated browser origins allowed to call the API, e.g. https://pesaflex.co.ke */
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  /** Public address of the web app, used in password-reset and invite links. */
  APP_URL: z.string().url().default('http://localhost:5173'),
  /** Absolute session lifetimes; idle timeouts are runtime settings. */
  STUDENT_SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  STAFF_SESSION_HOURS: z.coerce.number().int().min(1).max(24).default(12),
  /** smtp(s)://user:pass@host:port. Without it, e-mails are only logged (development) or skipped (production). */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('PesaFlex <no-reply@pesaflex.co.ke>'),
  /** Optional comma-separated IPs or CIDR prefixes allowed to use the admin API, e.g. 41.90.0.0/16 */
  ADMIN_IP_ALLOWLIST: z.string().optional(),

  // ---- M-Pesa Daraja (group contributions, loan payouts, repayments) ----
  /** off: no M-Pesa. simulate: no real calls; a fake callback confirms after DARAJA_SIM_DELAY_MS. sandbox / production: Safaricom. */
  DARAJA_MODE: z.enum(['off', 'simulate', 'sandbox', 'production']).optional(),
  DARAJA_CONSUMER_KEY: z.string().optional(),
  DARAJA_CONSUMER_SECRET: z.string().optional(),
  DARAJA_SHORTCODE: z.string().optional(),          // STK Push paybill/till (sandbox: 174379)
  DARAJA_PASSKEY: z.string().optional(),
  DARAJA_B2C_SHORTCODE: z.string().optional(),      // B2C paying shortcode (sandbox: 600xxx)
  DARAJA_B2C_INITIATOR: z.string().optional(),
  DARAJA_B2C_SECURITY_CREDENTIAL: z.string().optional(),
  /** Public https address Safaricom calls back, e.g. https://api.pesaflex.co.ke */
  DARAJA_CALLBACK_URL: z.string().url().optional(),
  /** Secret part of the callback path, so only Safaricom (who was given the URL) can confirm payments. */
  DARAJA_CALLBACK_TOKEN: z.string().min(24).optional(),
  DARAJA_SIM_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(3000),

  // ---- receipts ----
  /** base64 32-byte key for AES-256-GCM encryption of receipt images at rest. */
  RECEIPT_KEY: z.string().optional(),
  /** Mindee receipt OCR. Without it, receipts are read on the server with Tesseract (open source). */
  MINDEE_API_KEY: z.string().optional(),

  // ---- alert channels ----
  AT_USERNAME: z.string().optional(),               // Africa's Talking ('sandbox' for testing)
  AT_API_KEY: z.string().optional(),
  AT_SENDER_ID: z.string().optional(),
  VAPID_PUBLIC_KEY: z.string().optional(),          // web push: npx web-push generate-vapid-keys
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:support@pesaflex.co.ke'),
  /** Run background jobs (alert delivery, daily recalculation). Off in tests. */
  JOBS: z.enum(['on', 'off']).optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  adminIpAllowlist: (parsed.data.ADMIN_IP_ALLOWLIST ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  darajaMode: parsed.data.DARAJA_MODE ?? (parsed.data.NODE_ENV === 'production' ? 'off' : 'simulate'),
  jobs: (parsed.data.JOBS ?? (parsed.data.NODE_ENV === 'test' ? 'off' : 'on')) === 'on',
};
if (env.isProd && env.darajaMode === 'simulate') {
  console.error('DARAJA_MODE=simulate is not allowed in production');
  process.exit(1);
}
if (['sandbox', 'production'].includes(env.darajaMode)) {
  const need = ['DARAJA_CONSUMER_KEY', 'DARAJA_CONSUMER_SECRET', 'DARAJA_SHORTCODE', 'DARAJA_PASSKEY', 'DARAJA_CALLBACK_URL', 'DARAJA_CALLBACK_TOKEN'] as const;
  const missing = need.filter((k) => !parsed.data[k]);
  if (missing.length) { console.error(`DARAJA_MODE=${env.darajaMode} needs: ${missing.join(', ')}`); process.exit(1); }
}
if (env.isProd && !env.APP_URL.startsWith('https://')) {
  console.error('APP_URL must use https:// in production');
  process.exit(1);
}
