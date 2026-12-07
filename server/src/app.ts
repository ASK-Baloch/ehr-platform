import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { csrf } from './middleware/security';
import { errorHandler } from './utils/http';
import { authRouter } from './routes/auth';
import { adminRouter } from './routes/admin';
import { notificationsRouter } from './routes/notifications';
import { patientsRouter, referenceRouter } from './routes/patients';
import { schedulingRouter } from './routes/appointments';
import { portalRouter } from './routes/portal';
import { clinicalRouter } from './routes/clinical';
import { labRouter } from './routes/lab';
import { pharmacyRouter } from './routes/pharmacy';
import { billingRouter } from './routes/billing';
import { financeRouter } from './routes/finance';
import { reportsRouter } from './routes/reports';
import { complianceRouter } from './routes/compliance';
import { messagesRouter } from './routes/messages';
import { audit } from './services/audit';
import { sequelize } from './db';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // behind Nginx (spec 1.7.3)
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'] } } })); // N-007
  app.use(express.json({ limit: '25mb' }));
  app.use(cookieParser());
  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }); // PHI must not be cached
  // N-010/N-011: load balancer and container health checks. 503 takes this replica out of rotation.
  app.get('/api/health', async (_req, res) => {
    try { await sequelize.query('SELECT 1'); res.json({ ok: true, db: 'up', uptime_s: Math.round(process.uptime()) }); }
    catch { res.status(503).json({ ok: false, db: 'down' }); }
  });
  app.use('/api', csrf); // N-008

  // F-077: every state-changing request is recorded, in addition to the specific audit events written by each route.
  app.use('/api', (req, res, next) => {
    const write = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    if (!req.path.startsWith('/auth/login')) {
      res.on('finish', () => {
        // Failed writes, and every refused read (403), feed the audit trail and the suspicious-access rules (F-085).
        if ((write && res.statusCode >= 400) || res.statusCode === 403) {
          void audit(req, { action: `${req.method} ${req.originalUrl.split('?')[0].slice(0, 100)}`, entityType: 'Request', success: false, details: { status: res.statusCode } });
        }
      });
    }
    next();
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/patients', patientsRouter);
  app.use('/api/reference', referenceRouter);
  app.use('/api/scheduling', schedulingRouter);
  app.use('/api/portal', portalRouter);
  app.use('/api/clinical', clinicalRouter);
  app.use('/api/lab', labRouter);
  app.use('/api/pharmacy', pharmacyRouter);
  app.use('/api/billing', billingRouter);
  app.use('/api/finance', financeRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/compliance', complianceRouter);
  app.use('/api/messages', messagesRouter);
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found' }); });
  app.use(errorHandler);
  return app;
}
