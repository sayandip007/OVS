/**
 * Centralized SESSION_SECRET resolution.
 * Fails closed in production and staging if missing, too short, or a known dev placeholder.
 * Only permits a safe local fallback in development/test when callers omit options.
 */
const DEV_FALLBACK_SESSION_SECRET = 'dev_session_secret_32_characters_long_min';

const FORBIDDEN_SECRET_SUBSTRINGS = [
  'replace-with',
  'dev-secret',
  'dev_session_secret',
  'changeme',
];

export function resolveSessionSecret(
  explicitSecret?: string,
  nodeEnv: string = process.env.NODE_ENV ?? 'development'
): string {
  const candidate = explicitSecret ?? process.env.SESSION_SECRET;
  const isStrictEnv = nodeEnv === 'production' || nodeEnv === 'staging';

  if (!candidate || candidate.trim().length === 0) {
    if (isStrictEnv) {
      throw new Error(
        `SESSION_SECRET is required when NODE_ENV=${nodeEnv} and cannot fall back to a default secret.`
      );
    }
    return DEV_FALLBACK_SESSION_SECRET;
  }

  if (candidate.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters long.');
  }

  if (isStrictEnv) {
    const lower = candidate.toLowerCase();
    if (FORBIDDEN_SECRET_SUBSTRINGS.some((bad) => lower.includes(bad))) {
      throw new Error(
        `Insecure placeholder SESSION_SECRET is strictly forbidden when NODE_ENV=${nodeEnv}.`
      );
    }
  }

  return candidate;
}

/**
 * Resolves whether session cookies should carry the Secure attribute.
 * Defaults to true in production and staging; may be explicitly overridden via COOKIE_SECURE
 * (for example, COOKIE_SECURE=false only on an isolated local HTTP Docker smoke test).
 */
export function resolveCookieSecure(
  nodeEnv: string = process.env.NODE_ENV ?? 'development',
  explicitCookieSecure: string | boolean | undefined = process.env.COOKIE_SECURE
): boolean {
  if (explicitCookieSecure === true || explicitCookieSecure === 'true') {
    return true;
  }
  if (explicitCookieSecure === false || explicitCookieSecure === 'false') {
    return false;
  }
  return nodeEnv === 'production' || nodeEnv === 'staging';
}
