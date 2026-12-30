import { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { AuthRepository } from '../auth/auth.repository.js';
import { AuthService } from '../auth/auth.service.js';
import { OtpService } from '../auth/otp.service.js';
import { SessionService } from '../auth/session.service.js';
import { createAuthMiddleware } from '../auth/auth.middleware.js';
import { prisma as defaultPrisma } from '../../config/database.js';
import { resolveSessionSecret } from '../../config/sessionSecret.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

export interface CreateVoterNotificationsRouterOptions {
  service?: NotificationsService;
  authService?: AuthService;
  sessionService?: SessionService;
  prisma?: PrismaClient;
}

export function createVoterNotificationsRouter(
  options: CreateVoterNotificationsRouterOptions = {}
): Router {
  const router = Router();

  const sessionSecret = resolveSessionSecret();

  const sessionService =
    options.sessionService ?? new SessionService(sessionSecret);

  const authService =
    options.authService ??
    new AuthService(
      new AuthRepository(),
      new OtpService(),
      sessionService,
      sessionSecret
    );

  const authMiddleware = createAuthMiddleware(authService, sessionService);

  const prisma = options.prisma ?? defaultPrisma;
  const service = options.service ?? new NotificationsService(prisma);
  const controller = new NotificationsController(service);

  // Authentication & baseline voter authorization
  router.use(authMiddleware.authenticate);
  router.use(authMiddleware.requireAuthentication);
  router.use(authMiddleware.requireActiveAccount);
  router.use(authMiddleware.requireRole('VOTER'));

  // Voter Notification Endpoints
  router.get('/', controller.getVoterNotifications);
  router.get('/unread-count', controller.getVoterUnreadCount);
  router.get('/preferences', controller.getUserPreferences);
  router.patch('/preferences', authMiddleware.requireCsrf, controller.updateUserPreferences);
  router.patch('/:notificationId/read', authMiddleware.requireCsrf, controller.markVoterNotificationRead);
  router.post('/read-all', authMiddleware.requireCsrf, controller.markAllVoterNotificationsRead);
  router.delete('/:notificationId', authMiddleware.requireCsrf, controller.deleteVoterNotification);

  return router;
}
