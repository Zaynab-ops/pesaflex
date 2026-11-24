import express from 'express';
import cookieParser from 'cookie-parser';
import { authenticateStudent } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { maintenanceGate } from './middleware/maintenance.js';
import { csrfGuard, securityHeaders, strictCors } from './middleware/security.js';
import { trackRequests } from './lib/metrics.js';
import { authRouter } from './routes/auth.js';
import { publicRouter } from './routes/public.js';
import { studentRouter } from './routes/student.js';
import { adminRouter } from './routes/admin/index.js';
import { paymentsRouter } from './routes/payments.js';
import { serveWebApp } from './lib/webapp.js';
import { env } from './config/env.js';
import './lib/payments.js'; // registers how M-Pesa results (real or simulated) are applied

export function createApp({ webApp = !env.isTest }: { webApp?: boolean } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // one reverse proxy (e.g. Nginx or Render) in front; req.ip is the real client IP
  app.use(trackRequests);
  // the built web app, when it is present (single-service hosting); the API below keeps its own headers
  if (webApp) serveWebApp(app);
  app.use(securityHeaders);
  app.use(strictCors);
  // M-Pesa callbacks come from Safaricom's servers, not a browser: no CSRF header, own body limit
  app.use('/api/payments', paymentsRouter);
  app.use(express.json({ limit: '20kb' }));
  app.use(cookieParser());
  app.use(csrfGuard);

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api', publicRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/student', authenticateStudent, maintenanceGate, studentRouter);
  app.use('/api/admin', adminRouter); // staff session + per-route permissions inside

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
