// Centralized application configuration helper

export const isProd = process.env.NODE_ENV === 'production';

export function getSiteUrl() {
  const isProd = process.env.NODE_ENV === 'production';
  return isProd
    ? (process.env.NEXT_PUBLIC_APP_URL_PROD || process.env.NEXT_PUBLIC_APP_URL || "https://amank.co.in")
    : (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000");
}

export function getAuthCallbackUrl() {
  const isProd = process.env.NODE_ENV === 'production';
  return isProd
    ? (process.env.AUTH_CALLBACK_URL_PROD || "https://amank.co.in/api/auth/callback")
    : (process.env.AUTH_CALLBACK_URL || "http://localhost:3000/api/auth/callback");
}

/**
 * Returns the single authorized admin email from environment variables.
 * Supports both AUTHORIZED_ADMIN_EMAIL (preferred) and legacy AUTHORIZED_EMAIL.
 */
export function getAuthorizedAdminEmail() {
  const email = (process.env.AUTHORIZED_ADMIN_EMAIL || process.env.AUTHORIZED_EMAIL || '').trim().toLowerCase();
  return email || null;
}

/**
 * Checks whether the provided email matches the configured authorized admin email.
 * Fails closed when no authorized email is configured in production.
 */
export function isAuthorizedAdmin(email) {
  if (!email || typeof email !== 'string') return false;
  const authorized = getAuthorizedAdminEmail();
  if (!authorized) return false;
  return email.trim().toLowerCase() === authorized;
}

/**
 * Validates that a redirect target is a relative same-origin path.
 */
export function getSafeRedirectPath(target, requestUrl, fallback = '/dashboard') {
  if (!target || typeof target !== 'string') return fallback;
  try {
    const base = new URL(requestUrl);
    const resolved = new URL(target, base);
    if (resolved.origin === base.origin && resolved.pathname.startsWith('/')) {
      return `${resolved.pathname}${resolved.search}${resolved.hash}`;
    }
  } catch {
    // Invalid URL — fall back to safe default
  }
  return fallback;
}

