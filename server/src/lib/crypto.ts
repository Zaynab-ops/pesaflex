import { createHash, randomBytes } from 'node:crypto';

/** 256-bit random token for cookies and one-time links. */
export const newToken = () => randomBytes(32).toString('base64url');
/** Only the hash is stored, so a database leak does not reveal live sessions or reset links. */
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
