import { Router } from 'express';
import { env } from '../../config/env.js';
import { adminIpGuard, authenticateStaff } from '../../middleware/auth.js';
import { adminLimiter } from '../../middleware/security.js';
import { adminAuthRouter } from './auth.js';
import { auditRouter } from './audit.js';
import { contentRouter } from './content.js';
import { dashboardRouter } from './dashboard.js';
import { notificationsRouter } from './notifications.js';
import { reportsRouter } from './reports.js';
import { settingsRouter } from './settings.js';
import { staffRouter } from './staff.js';
import { supportRouter } from './support.js';
import { transactionsRouter } from './transactions.js';
import { usersRouter } from './users.js';
import { groupsAdminRouter } from './groups.js';

/**
 * /api/admin. Order matters:
 *  1. optional IP allow-list (answers 404 to everyone else)
 *  2. the public sign-in endpoints
 *  3. the staff-session gate: 401 without a staff session, 403 for a signed-in student
 *  4. per-staff rate limit, then each section, where every route checks its own permission
 */
export const adminRouter = Router();
adminRouter.use(adminIpGuard(env.adminIpAllowlist));
adminRouter.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
adminRouter.use('/auth', adminAuthRouter);
adminRouter.use(authenticateStaff, adminLimiter);
adminRouter.use(dashboardRouter);
adminRouter.use('/users', usersRouter);
adminRouter.use('/transactions', transactionsRouter);
adminRouter.use('/reports', reportsRouter);
adminRouter.use('/support', supportRouter);
adminRouter.use('/notifications', notificationsRouter);
adminRouter.use('/staff', staffRouter);
adminRouter.use('/audit-logs', auditRouter);
adminRouter.use('/settings', settingsRouter);
adminRouter.use('/content', contentRouter);
adminRouter.use('/groups', groupsAdminRouter);
