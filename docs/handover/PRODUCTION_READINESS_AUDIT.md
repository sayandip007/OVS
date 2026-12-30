# OVS Full Production-Readiness Audit & Remediation Report

**Project:** Online Voting System (OVS)  
**Audit Date:** 2026-12-31  
**Classification:** **HARDENED PROTOTYPE — PENDING LIVE INFRASTRUCTURE VERIFICATION** (Do **NOT** deploy for legally binding real-world elections; do **NOT** claim RC approval until Docker, live PostgreSQL 16, and API-backed E2E pass in CI/staging.)

---

## 1. Executive Summary

A full end-to-end source, security, container, database, CI, and test-harness audit was executed across the entire repository. The audit uncovered **multiple real production-blocking defects** that had survived earlier reviews (including unexecuted checks previously marked `PASS`).

All locally fixable code, security, container, migration, lockfile, CI, and test defects were remediated and verified with passing automated checks (**223/223** backend unit/security tests, **55/55** architecture consistency tests, clean frontend/backend TypeScript typechecks & builds, clean `prisma validate`, and 0 ESLint errors).

Items requiring unavailable local infrastructure (`docker`, live `PostgreSQL 16`, online `npm ci`) are honestly recorded as **BLOCKED** below.

---

## 2. Critical & High-Severity Findings Remediated

| ID | Severity | Finding | Root Cause | Fix Applied |
| :--- | :---: | :--- | :--- | :--- |
| **AUD-01** | **CRITICAL** | **Missing CSRF protection on 5 mutating router modules** (`admin.counting.routes.ts`, `admin.announcements.routes.ts`, `voter.notifications.routes.ts`, `settings.routes.ts`, `simulation.routes.ts`) | State-changing `POST`/`PUT`/`PATCH`/`DELETE` routes (including `publish`, `tie-break`, `correct`, `reset`, `settings`, `maintenance`, `purge`) omitted `authMiddleware.requireCsrf`. | Added `authMiddleware.requireCsrf` to every mutating endpoint across all 8 routers; verified automatically via route-stack inspection in `productionReadinessSecurity.unit.test.ts`. |
| **AUD-02** | **CRITICAL** | **Broken production Docker frontend build** (`Dockerfile.frontend`) | Copied nonexistent `tsconfig.app.json` and `tsconfig.node.json`, causing `docker build` to fail immediately. | Removed nonexistent files from `COPY` and switched to strict `npm ci`. |
| **AUD-03** | **CRITICAL** | **Broken production healthcheck causing startup deadlock** (`backend/Dockerfile`, `docker-compose.production.yml`) | Healthchecks probed `GET /api/v1/health`, which did not exist (only `/live` and `/ready` existed), keeping `backend-api` unhealthy so `frontend-proxy` never starts. | Added `GET /api/v1/health` route alias in `health.routes.ts` and updated Docker/Compose healthchecks to target `http://127.0.0.1:5000/api/v1/health/ready` (and `127.0.0.1:80/nginx-health`). |
| **AUD-04** | **CRITICAL** | **Corrupted/incomplete `backend/package-lock.json`** | Hand-derived lockfile missed 36 nested entries (including Linux `@esbuild/*` binaries, `cookie@0.7.2`, `cookie-signature@1.0.6`, `process-warning@5.1.1`), included stray `cookie@1.1.1` with no `resolved`/`integrity`, and pinned `typescript: "5.8.2"` while lockfile had `5.8.3`. | Restored all 36 missing nested entries from root `package-lock.json`, removed stray `cookie@1.1.1`, aligned `typescript` to `"~5.8.2"`. Verified 170 packages with 0 resolution/integrity issues. |
| **AUD-05** | **CRITICAL** | **Hardcoded `dev_session_secret` fallback in 15 router modules** | Every router independently fell back to `'dev_session_secret_32_characters_long_min'` when `SESSION_SECRET` was unset. | Created centralized `resolveSessionSecret()` (`backend/src/config/sessionSecret.ts`) that fails closed in `production`/`staging` on missing, short, or placeholder secrets; wired into all 15 routers. |
| **AUD-06** | **HIGH** | **Unprotected Prometheus `/metrics` & `/api/v1/metrics` + Nginx header override** | Express exposed metrics without auth/IP restriction before rate limiting. Nginx `location = /metrics` lacked `allow`/`deny`, `/api/v1/metrics` bypassed it, and `add_header` inside `location /` and `location /assets/` wiped out server-level security headers. | Added constant-time `METRICS_TOKEN` Bearer auth (or loopback-only fallback in prod/staging), escaped `node_env` label, restricted both `/metrics` and `/api/v1/metrics` in Nginx to loopback/RFC1918, added `Content-Security-Policy`, removed deprecated `X-XSS-Protection`, and repeated security headers in all `add_header` location blocks. |
| **AUD-07** | **HIGH** | **7 separate `new PrismaClient()` connection pools in routers/workers** | `simulation.routes.ts`, `admin.announcements.routes.ts` (x2), `voter.notifications.routes.ts`, `public.announcements.routes.ts`, `notifications.worker.ts`, and `settings.routes.ts` instantiated new pools instead of reusing the singleton. | Switched all 7 to the singleton `prisma` export from `backend/src/config/database.ts`. |
| **AUD-08** | **HIGH** | **Missing `trust proxy` & ignored `RATE_LIMIT_MAX`** | `server.ts` did not pass `env.RATE_LIMIT_MAX` to `createApp()`, and Express lacked `trust proxy`, causing `express-rate-limit` behind Nginx to collapse all client IPs into Nginx's single container IP. | Wired `RATE_LIMIT_MAX`, `TRUST_PROXY` (defaults to `1` in prod/staging), and `METRICS_TOKEN` through `env.ts` -> `server.ts` -> `app.ts`. |
| **AUD-09** | **HIGH** | **Prisma migration drift on `voter_profiles.is_verified`** | `schema.prisma` changed `@default(true)` to `@default(false)` without a migration; `20261101000000_init_base_schema/migration.sql` still set `DEFAULT true`. | Added `backend/prisma/migrations/20261114001000_voter_is_verified_default_false/migration.sql`. |
| **AUD-10** | **HIGH** | **Fake email success & unguarded prod destructive endpoints** | `SMTPEmailProvider.sendEmail()` returned `{ success: true, status: 'SENT' }` without sending mail. `MasterAdminSimulationService` (`runPanIndiaSimulation`, `purgeSimulatedData`) and `CountingService.resetCountingSession()` ran in production/staging without guards. | Made `SMTPEmailProvider` fail closed (`SMTP_TRANSPORT_NOT_CONFIGURED`). Blocked simulation run/purge and counting session reset with `ForbiddenProblemError` when `NODE_ENV` is `production` or `staging`. |
| **AUD-11** | **HIGH** | **CI & integration test defects** | `.github/workflows/ci.yml` lacked `ALLOW_OTP_INSPECTION: 'true'` for Step 15 and never ran `docker build`. `api.integration.test.ts` had wrong routes (`/participate`, `/participation-summary`, `/ready-for-review`, `/resolve-tie`), wrong response envelopes, wrong test passwords in Sections 16–17, and missing CSRF headers. | Updated `.github/workflows/ci.yml` (added `ALLOW_OTP_INSPECTION: 'true'` and `docker build` checks for both production images). Fixed routes, CSRF headers, passwords, and envelopes across Sections 14, 16, 17, and 18 of `api.integration.test.ts`. |
| **AUD-12** | **MEDIUM** | **Residual defense-in-depth & hygiene gaps** | `COOKIE_SECURE` wasn't configurable for HTTP localhost Docker smoke tests and `staging` wasn't defaulting `secure: true`; `devInspectOtp` checked only `production`; `assertSafeTestDatabase` checked only `production`; `settings.registry.ts` & `counting.unit.test.ts` used `@eci.gov.in`; `src/data/results.js` retained real political names; `seed-demo.ts` set `gender: 'Female'` for Rohan Deshmukh. | Added `resolveCookieSecure()`, hardened `devInspectOtp` & `assertSafeTestDatabase` for `staging`, sanitized `@eci.gov.in` and real political names, fixed `seed-demo.ts` gender field, updated stale `phase`/`version` strings (`1.0.0`), and set `docker-compose.yml` frontend default to `BACKEND_API`. |

---

## 3. Executed Verification Evidence (This Environment)

| Check / Command | Result | Details |
| :--- | :---: | :--- |
| `npm run backend:typecheck` | **PASS** | Exit code 0, 0 errors |
| `npm run backend:build` | **PASS** | Exit code 0 (`tsc -p backend/tsconfig.build.json`) |
| `npm run typecheck` | **PASS** | Exit code 0, 0 errors |
| `npm run build` | **PASS** | Exit code 0 (`vite build`, 1806 modules, 16.77s; JS bundle `2,482.70 kB`, CSS `83.20 kB`) |
| `npm run prisma:validate` | **PASS** | Exit code 0, schema valid (`prisma` 6.4.1) |
| `npm run backend:test:unit` | **PASS** | **223 / 223 passed**, 80 suites, 0 failed, 0 skipped (includes 11 new tests in `productionReadinessSecurity.unit.test.ts`) |
| `npm test` | **PASS** | All `electionArchitecture.test.mjs` + **55 / 55** `architectureConsistency.test.mjs` passed |
| `npm run lint` | **PASS (with warnings)** | 0 errors, 504 warnings (mostly unused JSX component imports under non-JSX `no-unused-vars`) |
| Static lockfile graph check (`backend/package-lock.json`) | **PASS** | 170 packages, 0 missing deps, 0 missing `resolved`/`integrity`, 0 version mismatches |
| Static grep audit (`dev_session_secret`, `new PrismaClient`, `@eci.gov.in`, real political names) | **PASS** | 0 stray secret fallbacks, 0 stray router Prisma pools, 0 `@eci.gov.in` in code/unit tests, 0 real political names in `src/data/` |

---

## 4. Blocked / Unexecuted Verification (Must Run in CI or Staging)

| Check | Status | Reason |
| :--- | :---: | :--- |
| `docker build` (backend prod, frontend prod, dev images) | **BLOCKED** | `docker` CLI is not installed in this environment. |
| `docker compose up` (dev & production-like stacks + Nginx proxy cookie/CSRF smoke test) | **BLOCKED** | `docker` CLI is not installed in this environment. |
| `npm --prefix backend ci` (online registry verification) | **BLOCKED** | No network access in sandbox; offline cache lacked `typescript`. Run online in CI or Docker build. |
| `prisma migrate deploy` on clean PostgreSQL 16 (including new `20261114001000` migration) | **BLOCKED** | `psql` / PostgreSQL 16 is not running in this environment. |
| `npm run backend:test:integration` (`api.integration.test.ts` including fixed Sections 14, 16, 17, 18) | **BLOCKED** | Requires live seeded PostgreSQL 16 database. |
| Playwright dual-mode E2E (`local-demo` and `api-backed` against real backend + PostgreSQL) | **BLOCKED / PARTIAL** | `api-backed` requires live backend + PostgreSQL; `playwright.config.js` still starts only the Vite dev server and needs dedicated orchestration for true API-backed E2E in CI. |
| `npm audit` vulnerability scan | **BLOCKED** | Requires online registry access. |

---

## 5. Remaining Known Prototype Boundaries & Recommended Next Steps Before Real Deployment

1. **No Real SMS/Email Transport:** `ProductionDisabledOtpProvider` and `SMTPEmailProvider` intentionally fail closed in production until regulated SMS (e.g., TRAI DLT) and SMTP/SES credentials + transport libraries are integrated.
2. **Distributed Rate Limiting & Metrics:** `express-rate-limit` and `MetricsRegistry` currently use in-memory stores (`REDIS_URL` is validated in `env.ts` but not wired). Multi-replica horizontal scaling requires Redis-backed rate limiting.
3. **Frontend Bundle & Data Size:** Main Vite chunk is **2.48 MB** (`431.7 kB` gzipped) and `public/data/real_candidates_2024.json` is ~8 MB. Route-level code splitting (`React.lazy`) and server-side pagination are recommended before public traffic.
4. **TLS Termination & HSTS:** `docker/nginx/nginx.conf` terminates plain HTTP on port 80; place behind a TLS-terminating load balancer / reverse proxy (or add Certbot/TLS listener + `Strict-Transport-Security`) before exposing to the public internet.
5. **Cookie Security Over Plain HTTP:** Production defaults to `COOKIE_SECURE=true`. For isolated local HTTP Docker testing on non-`localhost` hostnames, explicitly set `COOKIE_SECURE=false` only in non-public smoke tests.
6. **ESLint JSX Warnings:** Configure `eslint` or React JSX usage tracking (or clean genuinely unused imports) to reduce the 504 warnings to a clean baseline.
7. **Automated `api-backed` Playwright Bootstrapping:** Update `playwright.config.js` (or add a dedicated CI job) that actually runs PostgreSQL 16 + backend (`VITE_DATA_SOURCE_MODE=BACKEND_API`) before executing the `api-backed` project.
8. **Electoral Security Disclaimer:** OVS remains an **educational simulation prototype**, not a certified, legally binding voting system (no homomorphic tallying / end-to-end cryptographic verifiability / HSM signing).

---

## 6. Files Created / Modified in This Audit

**Added:**
- `backend/src/config/sessionSecret.ts`
- `backend/prisma/migrations/20261114001000_voter_is_verified_default_false/migration.sql`
- `backend/tests/unit/productionReadinessSecurity.unit.test.ts`
- `docs/handover/PRODUCTION_READINESS_AUDIT.md`

**Modified:**
- `backend/src/config/env.ts`
- `backend/src/config/testDatabaseGuard.ts`
- `backend/src/common/middleware/logger.ts`
- `backend/src/server.ts`
- `backend/src/app.ts`
- `backend/src/modules/health/health.routes.ts`
- `backend/src/modules/observability/metrics.ts`
- `backend/src/modules/auth/session.service.ts`
- `backend/src/modules/auth/auth.controller.ts`
- `backend/src/modules/auth/auth.routes.ts`
- `backend/src/modules/admin/admin.routes.ts`
- `backend/src/modules/admin/simulation.routes.ts`
- `backend/src/modules/admin/simulation.service.ts`
- `backend/src/modules/analytics/admin.analytics.routes.ts`
- `backend/src/modules/candidates/candidates.admin.routes.ts`
- `backend/src/modules/counting/admin.counting.routes.ts`
- `backend/src/modules/counting/counting.service.ts`
- `backend/src/modules/elections/admin.elections.routes.ts`
- `backend/src/modules/nominations/nominations.routes.ts`
- `backend/src/modules/notifications/admin.announcements.routes.ts`
- `backend/src/modules/notifications/voter.notifications.routes.ts`
- `backend/src/modules/notifications/public.announcements.routes.ts`
- `backend/src/modules/notifications/notifications.worker.ts`
- `backend/src/modules/notifications/email.provider.ts`
- `backend/src/modules/parties/parties.admin.routes.ts`
- `backend/src/modules/system-settings/settings.routes.ts`
- `backend/src/modules/system-settings/settings.registry.ts`
- `backend/src/modules/system-settings/health.diagnostics.service.ts`
- `backend/src/modules/voters/voters.routes.ts`
- `backend/src/modules/voting/voter.voting.routes.ts`
- `backend/prisma/seed-demo.ts`
- `backend/package.json`
- `backend/package-lock.json`
- `backend/Dockerfile`
- `Dockerfile.frontend`
- `docker/nginx/nginx.conf`
- `docker-compose.yml`
- `docker-compose.production.yml`
- `.github/workflows/ci.yml`
- `src/data/results.js`
- `backend/tests/integration/api.integration.test.ts`
- `backend/tests/unit/counting.unit.test.ts`
- `backend/tests/unit/otpEnvironmentSecurity.unit.test.ts`
- `backend/tests/unit/settings.unit.test.ts`
- `docs/release/RELEASE_READINESS_CHECKLIST.md`
