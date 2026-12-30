/**
 * OVS Production-Readiness Security Regression Test Suite
 *
 * Verifies every critical production blocker remediated during the full audit:
 *  1. Centralized SESSION_SECRET resolution fails closed in production/staging.
 *  2. COOKIE_SECURE defaults to true in production/staging and respects explicit overrides.
 *  3. Prometheus /metrics enforces Bearer token or loopback-only in production/staging.
 *  4. SMTPEmailProvider fails closed and never fakes SENT delivery.
 *  5. Simulation & counting reset endpoints reject execution in production/staging.
 *  6. Health router exposes /, /live, and /ready endpoints.
 *  7. Mutating routes on counting, announcements, voter notifications, settings, and simulation mount CSRF protection.
 *  8. assertSafeTestDatabase refuses staging.
 *  9. devInspectOtp rejects staging and missing ALLOW_OTP_INSPECTION=true.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveCookieSecure,
  resolveSessionSecret,
} from '../../src/config/sessionSecret.js';
import { assertSafeTestDatabase } from '../../src/config/testDatabaseGuard.js';
import { createMetricsHandler, metricsRegistry } from '../../src/modules/observability/metrics.js';
import { SMTPEmailProvider } from '../../src/modules/notifications/email.provider.js';
import { MasterAdminSimulationService } from '../../src/modules/admin/simulation.service.js';
import { CountingService } from '../../src/modules/counting/counting.service.js';
import { createHealthRouter } from '../../src/modules/health/health.routes.js';
import { createAdminCountingRouter } from '../../src/modules/counting/admin.counting.routes.js';
import {
  createAdminAnnouncementsRouter,
  createAdminNotificationsDeliveryRouter,
} from '../../src/modules/notifications/admin.announcements.routes.js';
import { createVoterNotificationsRouter } from '../../src/modules/notifications/voter.notifications.routes.js';
import {
  createAdminSystemSettingsRouter,
  createAdminFeatureFlagsRouter,
  createAdminMaintenanceRouter,
} from '../../src/modules/system-settings/settings.routes.js';
import { createAdminSimulationRouter } from '../../src/modules/admin/simulation.routes.js';
import { AuthController } from '../../src/modules/auth/auth.controller.js';
import { ForbiddenProblemError } from '../../src/common/errors/problemDetails.js';

function getRoutes(router: any): Array<{ method: string; path: string; handlers: string[] }> {
  const routes: Array<{ method: string; path: string; handlers: string[] }> = [];
  for (const layer of router.stack ?? []) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods);
      const handlers = (layer.route.stack ?? []).map((s: any) => s.handle?.name || s.name || '');
      for (const m of methods) {
        routes.push({ method: m.toUpperCase(), path: layer.route.path, handlers });
      }
    }
  }
  return routes;
}

describe('OVS Production-Readiness Security Audit Regression Suite', () => {
  describe('1. Session Secret & Cookie Security', () => {
    test('resolveSessionSecret fails closed in production and staging when missing or placeholder', () => {
      const prev = process.env.SESSION_SECRET;
      try {
        delete process.env.SESSION_SECRET;
        assert.throws(() => resolveSessionSecret(undefined, 'production'), /required/);
        assert.throws(() => resolveSessionSecret(undefined, 'staging'), /required/);
        assert.throws(
          () => resolveSessionSecret('dev_session_secret_32_characters_long_min', 'production'),
          /forbidden/
        );
        assert.throws(
          () => resolveSessionSecret('short', 'development'),
          /32 characters/
        );
        assert.equal(
          resolveSessionSecret('a_very_strong_random_production_secret_key_64chars', 'production'),
          'a_very_strong_random_production_secret_key_64chars'
        );
        assert.ok(resolveSessionSecret(undefined, 'development').length >= 32);
      } finally {
        if (prev === undefined) delete process.env.SESSION_SECRET;
        else process.env.SESSION_SECRET = prev;
      }
    });

    test('resolveCookieSecure defaults safely per environment and honors explicit override', () => {
      assert.equal(resolveCookieSecure('production', undefined), true);
      assert.equal(resolveCookieSecure('staging', undefined), true);
      assert.equal(resolveCookieSecure('development', undefined), false);
      assert.equal(resolveCookieSecure('test', undefined), false);
      assert.equal(resolveCookieSecure('production', 'false'), false);
      assert.equal(resolveCookieSecure('development', 'true'), true);
    });

    test('assertSafeTestDatabase strictly refuses staging', () => {
      assert.throws(
        () =>
          assertSafeTestDatabase(
            'postgresql://ovs:pass@localhost:5432/ovs_test',
            'staging'
          ),
        /NODE_ENV=staging/
      );
    });
  });

  describe('2. Metrics Endpoint Protection', () => {
    function makeMockRes() {
      const res: any = {
        statusCode: 200,
        headers: {} as Record<string, string>,
        body: '',
        setHeader(k: string, v: string) {
          this.headers[k] = v;
        },
        type(t: string) {
          this.headers['Content-Type'] = t;
          return this;
        },
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        send(b: string) {
          this.body = b;
          return this;
        },
      };
      return res;
    }

    test('enforces Bearer METRICS_TOKEN when configured', async () => {
      const handler = createMetricsHandler(metricsRegistry, undefined, {
        metricsToken: 'super-secret-metrics-token-1234',
      });
      const resNoAuth = makeMockRes();
      await handler({ headers: {}, socket: { remoteAddress: '127.0.0.1' } } as any, resNoAuth);
      assert.equal(resNoAuth.statusCode, 401);

      const resWrong = makeMockRes();
      await handler(
        { headers: { authorization: 'Bearer wrong-token' }, socket: { remoteAddress: '127.0.0.1' } } as any,
        resWrong
      );
      assert.equal(resWrong.statusCode, 401);

      const resOk = makeMockRes();
      await handler(
        {
          headers: { authorization: 'Bearer super-secret-metrics-token-1234' },
          socket: { remoteAddress: '10.0.0.5' },
        } as any,
        resOk
      );
      assert.equal(resOk.statusCode, 200);
      assert.match(resOk.body, /ovs_build_info/);
    });

    test('blocks non-loopback requests in production when METRICS_TOKEN is unset', async () => {
      const prevEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'production';
        const handler = createMetricsHandler(metricsRegistry, undefined, {});
        const resExternal = makeMockRes();
        await handler({ headers: {}, socket: { remoteAddress: '203.0.113.10' } } as any, resExternal);
        assert.equal(resExternal.statusCode, 403);

        const resLocal = makeMockRes();
        await handler({ headers: {}, socket: { remoteAddress: '127.0.0.1' } } as any, resLocal);
        assert.equal(resLocal.statusCode, 200);
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });

  describe('3. Fail-Closed Email, Simulation & Counting Reset Guards', () => {
    test('SMTPEmailProvider never fakes SENT when EMAIL_DELIVERY_ENABLED=true', async () => {
      const prev = process.env.EMAIL_DELIVERY_ENABLED;
      try {
        process.env.EMAIL_DELIVERY_ENABLED = 'true';
        const provider = new SMTPEmailProvider();
        const result = await provider.sendEmail({
          to: 'voter@ovs-demo.invalid',
          subject: 'Test',
          html: '<p>Test</p>',
          text: 'Test',
        });
        assert.equal(result.success, false);
        assert.equal(result.status, 'FAILED');
        assert.match(result.error ?? '', /SMTP_TRANSPORT_NOT_CONFIGURED/);
      } finally {
        if (prev === undefined) delete process.env.EMAIL_DELIVERY_ENABLED;
        else process.env.EMAIL_DELIVERY_ENABLED = prev;
      }
    });

    test('MasterAdminSimulationService refuses run and purge in production/staging', async () => {
      const prev = process.env.NODE_ENV;
      const service = new MasterAdminSimulationService({} as any, {} as any);
      try {
        for (const env of ['production', 'staging']) {
          process.env.NODE_ENV = env;
          await assert.rejects(
            () => service.runPanIndiaSimulation(),
            (err: unknown) => err instanceof ForbiddenProblemError
          );
          await assert.rejects(
            () => service.purgeSimulatedData(),
            (err: unknown) => err instanceof ForbiddenProblemError
          );
        }
      } finally {
        process.env.NODE_ENV = prev;
      }
    });

    test('CountingService.resetCountingSession refuses execution in production/staging', async () => {
      const prev = process.env.NODE_ENV;
      const service = new CountingService({} as any, {} as any);
      try {
        for (const env of ['production', 'staging']) {
          process.env.NODE_ENV = env;
          await assert.rejects(
            () =>
              service.resetCountingSession('SESS-1', {
                id: 'a',
                userId: 'u',
                officerCode: 'SUPER',
                email: 'super@ovs-test.invalid',
                fullName: 'Super',
                designation: 'CEC',
                role: 'SUPER_ADMIN',
                status: 'ACTIVE',
                isActive: true,
                assignedStateId: null,
                assignedStateIds: [],
                assignedElectionIds: [],
                assignedConstituencyScopes: [],
              }),
            (err: unknown) => err instanceof ForbiddenProblemError
          );
        }
      } finally {
        process.env.NODE_ENV = prev;
      }
    });

    test('AuthController.devInspectOtp rejects staging and missing ALLOW_OTP_INSPECTION', async () => {
      const prevEnv = process.env.NODE_ENV;
      const prevAllow = process.env.ALLOW_OTP_INSPECTION;
      const controller = new AuthController({} as any, {} as any);
      try {
        process.env.NODE_ENV = 'staging';
        process.env.ALLOW_OTP_INSPECTION = 'true';
        let caught: unknown;
        await controller.devInspectOtp(
          { params: { identifier: 'X' }, query: {} } as any,
          {} as any,
          (e: unknown) => {
            caught = e;
          }
        );
        assert.ok(caught instanceof ForbiddenProblemError);

        process.env.NODE_ENV = 'development';
        process.env.ALLOW_OTP_INSPECTION = 'false';
        caught = undefined;
        await controller.devInspectOtp(
          { params: { identifier: 'X' }, query: {} } as any,
          {} as any,
          (e: unknown) => {
            caught = e;
          }
        );
        assert.ok(caught instanceof ForbiddenProblemError);
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevAllow === undefined) delete process.env.ALLOW_OTP_INSPECTION;
        else process.env.ALLOW_OTP_INSPECTION = prevAllow;
      }
    });
  });

  describe('4. Health Endpoint & CSRF Middleware Enforcement', () => {
    test('health router mounts /, /live, and /ready', () => {
      const routes = getRoutes(createHealthRouter());
      const paths = routes.filter((r) => r.method === 'GET').map((r) => r.path);
      assert.ok(paths.includes('/'));
      assert.ok(paths.includes('/live'));
      assert.ok(paths.includes('/ready'));
    });

    test('all mutating routes on counting, announcements, notifications, settings, and simulation mount requireCsrf', () => {
      const routers = [
        ['adminCounting', createAdminCountingRouter()],
        ['adminAnnouncements', createAdminAnnouncementsRouter()],
        ['adminDeliveries', createAdminNotificationsDeliveryRouter()],
        ['voterNotifications', createVoterNotificationsRouter()],
        ['adminSettings', createAdminSystemSettingsRouter()],
        ['adminFeatures', createAdminFeatureFlagsRouter()],
        ['adminMaintenance', createAdminMaintenanceRouter()],
        ['adminSimulation', createAdminSimulationRouter()],
      ] as const;

      for (const [name, router] of routers) {
        const mutating = getRoutes(router).filter((r) =>
          ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method)
        );
        assert.ok(mutating.length > 0, `${name} should have mutating routes`);
        for (const route of mutating) {
          assert.ok(
            route.handlers.includes('requireCsrf'),
            `${name} ${route.method} ${route.path} MUST include requireCsrf middleware (found: ${route.handlers.join(', ')})`
          );
        }
      }
    });
  });
});
