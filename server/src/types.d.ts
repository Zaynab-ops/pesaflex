import type { Role } from '../../shared/permissions.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by the auth middleware from the database, never from client input. */
      user?: { id: string; role: Role; fullName: string; email: string; sessionId: string };
    }
  }
}
export {};
