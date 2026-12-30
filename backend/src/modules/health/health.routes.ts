import { Router } from 'express';
import {
  checkDatabaseReadiness,
  type DatabaseReadinessResult,
} from '../../config/database.js';
import { sendSuccess } from '../../common/utils/response.js';
import { ServiceUnavailableProblemError } from '../../common/errors/problemDetails.js';

export interface HealthRouterOptions {
  readinessCheck?: () => Promise<DatabaseReadinessResult>;
}

export function createHealthRouter(options: HealthRouterOptions = {}): Router {
  const router = Router();
  const runReadinessCheck = options.readinessCheck ?? checkDatabaseReadiness;

  const sendLive = (req: import('express').Request, res: import('express').Response) => {
    sendSuccess(req, res, {
      status: 'UP',
      service: 'ovs-backend',
      version: '1.0.0',
      uptimeSeconds: Math.floor(process.uptime()),
    });
  };

  router.get('/', sendLive);
  router.get('/live', sendLive);

  router.get('/ready', async (req, res, next) => {
    try {
      const dbCheck = await runReadinessCheck();
      if (!dbCheck.connected) {
        next(
          new ServiceUnavailableProblemError(
            dbCheck.error ??
              'PostgreSQL database connectivity check failed during readiness probe.'
          )
        );
        return;
      }

      sendSuccess(req, res, {
        status: 'READY',
        service: 'ovs-backend',
        version: '1.0.0',
        database: {
          status: 'UP',
          latencyMs: dbCheck.latencyMs,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
