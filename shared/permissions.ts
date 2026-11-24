/**
 * Staff roles and what each one may do. The server enforces these on every admin
 * endpoint (`requirePermission`); the client only uses them to hide what would be refused.
 */
export const STAFF_ROLES = ['super_admin', 'admin', 'support'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const ALL_ROLES = ['student', ...STAFF_ROLES] as const;
export type Role = (typeof ALL_ROLES)[number];
export const isStaffRole = (r: string): r is StaffRole => (STAFF_ROLES as readonly string[]).includes(r);

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  super_admin: 'Super administrator',
  admin: 'Administrator',
  support: 'Support administrator',
};

export const PERMISSIONS = [
  'dashboard.view',
  'analytics.view',
  'users.view', // list and open student profiles
  'users.manage', // suspend, reactivate, flag, sign out
  'users.contact', // see full phone numbers
  'transactions.view',
  'transactions.reverse',
  'transactions.export',
  'reports.view',
  'reports.export',
  'support.view',
  'support.reply',
  'support.assign',
  'notifications.view',
  'content.manage', // budget categories and money tips
  'staff.manage', // create staff, change roles, deactivate
  'audit.view',
  'audit.verify',
  'security.view', // login attempts, blocked access
  'settings.view',
  'settings.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  admin: [
    'dashboard.view', 'analytics.view',
    'users.view', 'users.manage', 'users.contact',
    'transactions.view', 'transactions.reverse', 'transactions.export',
    'reports.view', 'reports.export',
    'support.view', 'support.reply', 'support.assign',
    'notifications.view', 'content.manage', 'settings.view',
  ],
  support: [
    'dashboard.view',
    'users.view',
    'transactions.view',
    'support.view', 'support.reply',
    'notifications.view',
  ],
};

export const can = (role: Role | undefined, p: Permission) =>
  !!role && isStaffRole(role) && ROLE_PERMISSIONS[role].includes(p);
