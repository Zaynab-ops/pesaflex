import argon2 from 'argon2';

// OWASP-recommended argon2id parameters (19 MiB, 2 passes)
const OPTS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = (pw: string) => argon2.hash(pw, OPTS);
export const verifyPassword = (hash: string, pw: string) => argon2.verify(hash, pw);

const COMMON = new Set([
  'password1234', 'password123', '1234567890', 'qwertyuiop', 'pesaflex123', 'iloveyou123', 'admin12345', 'welcome123',
  'nairobi2024', 'nairobi2025', 'nairobi2026', 'kenya12345', 'letmein123',
]);

/** Returns a message describing what is wrong, or null if the password is acceptable. */
export function passwordProblem(pw: string, opts: { minLength: number; email?: string; name?: string }): string | null {
  if (pw.length < opts.minLength) return `Use at least ${opts.minLength} characters`;
  if (pw.length > 128) return 'Use at most 128 characters';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use both letters and numbers';
  const lower = pw.toLowerCase();
  if (COMMON.has(lower)) return 'That password is too common';
  const local = opts.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return 'Do not include your email address';
  const first = opts.name?.split(' ')[0]?.toLowerCase();
  if (first && first.length >= 4 && lower.includes(first)) return 'Do not include your name';
  return null;
}
