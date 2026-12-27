import { getScalekitClient } from './scalekit.js';
import { getSession, setSession, clearSession, isTokenExpired } from './cookies.js';
import { isAuthorizedAdmin } from './config.js';
import { decodeJwt } from 'jose';
import { NextResponse } from 'next/server';

// Track in-flight refreshes per refresh token so concurrent requests don't
// collide across different sessions/users.
const activeRefreshes = new Map();

const NO_CACHE = { 'Cache-Control': 'no-store, private, must-revalidate' };

/**
 * Resolve the current valid session, refreshing if expired.
 * @returns {Promise<Object|null>}
 */
async function getValidSession() {
  const session = await getSession();
  if (!session) return null;
  if (!isTokenExpired(session)) return session;

  return refreshAccessToken();
}

/**
 * Check if user is authenticated AND authorized as the admin operator.
 * @returns {Promise<boolean>} True if authenticated and authorized
 */
export async function isAuthenticated() {
  const session = await getValidSession();
  if (!session) return false;
  return isAuthorizedAdmin(session.user?.email);
}

/**
 * Defense-in-depth authorization guard for /api/admin/* route handlers.
 * Returns null when authorized, or a 401/403 NextResponse to return immediately.
 * @returns {Promise<NextResponse|null>}
 */
export async function requireAdmin() {
  const session = await getValidSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_CACHE });
  }
  if (!isAuthorizedAdmin(session.user?.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_CACHE });
  }
  return null;
}

/**
 * Get current user from session.
 * @returns {Promise<Object|null>} User object or null
 */
export async function getCurrentUser() {
  const session = await getSession();
  return session ? session.user : null;
}

/**
 * Build a safe, client-consumable auth validation payload.
 * @returns {Promise<{authenticated: boolean, user?: Object, sessionStartedAt?: number | null}>}
 */
export async function getValidationSummary() {
  const session = await getSession();

  if (!session || isTokenExpired(session) || !isAuthorizedAdmin(session.user?.email)) {
    return { authenticated: false };
  }

  const expiresAt = Number(session?.tokens?.expires_at);
  const expiresIn = Number(session?.tokens?.expires_in);
  const sessionStartedAt = Number.isFinite(expiresAt) && Number.isFinite(expiresIn)
    ? Math.max(0, expiresAt - expiresIn)
    : null;

  return {
    authenticated: true,
    user: session.user,
    sessionStartedAt,
  };
}

/**
 * Get access token from session.
 * @returns {Promise<string|null>} Access token or null
 */
export async function getAccessToken() {
  const session = await getSession();
  return session ? session.tokens?.access_token ?? null : null;
}

/**
 * Get refresh token from session.
 * @returns {Promise<string|null>} Refresh token or null
 */
export async function getRefreshToken() {
  const session = await getSession();
  return session ? session.tokens?.refresh_token ?? null : null;
}

/**
 * Check if user has specific permission.
 * @param {string} permission - Permission to check (e.g., 'read:data')
 * @returns {Promise<boolean>} True if user has permission
 */
export async function hasPermission(permission) {
  const session = await getSession();
  if (!session || isTokenExpired(session)) {
    return false;
  }

  const userPermissions = session.permissions || [];
  return userPermissions.includes(permission);
}

/**
 * Refresh access token using refresh token (deduplicated per refresh token).
 * @returns {Promise<Object|null>} New session data or null if failed
 */
export async function refreshAccessToken() {
  const session = await getSession();
  const refreshToken = session?.tokens?.refresh_token;
  if (!session || !refreshToken) return null;

  const existing = activeRefreshes.get(refreshToken);
  if (existing) return existing;

  const promise = performAccessTokenRefresh(session);
  activeRefreshes.set(refreshToken, promise);

  try {
    return await promise;
  } finally {
    activeRefreshes.delete(refreshToken);
  }
}

async function performAccessTokenRefresh(session) {
  try {
    const scalekit = getScalekitClient();
    const raw = await scalekit.refreshAccessToken(session.tokens.refresh_token);

    let accessToken = raw?.accessToken || raw?.access_token || raw?.data?.access_token || raw?.data?.accessToken;
    let refreshToken = raw?.refreshToken || raw?.refresh_token || raw?.data?.refresh_token || raw?.data?.refreshToken;
    let expiresIn = raw?.expires_in || raw?.expiresIn || raw?.data?.expires_in || raw?.data?.expiresIn || 3600;

    if (!accessToken) {
      const maybeTokens = raw?.tokens || raw?.data?.tokens;
      accessToken = maybeTokens?.access_token || maybeTokens?.accessToken;
      refreshToken = refreshToken || maybeTokens?.refresh_token || maybeTokens?.refreshToken;
      expiresIn = expiresIn || maybeTokens?.expires_in || maybeTokens?.expiresIn;
    }

    if (!accessToken) {
      throw new Error('No access token returned from Scalekit refresh');
    }

    const decodedToken = decodeJwt(accessToken);
    const expiresAt = decodedToken?.exp || Math.floor(Date.now() / 1000) + (expiresIn || 3600);

    const updatedSession = {
      ...session,
      tokens: {
        ...session.tokens,
        access_token: accessToken,
        refresh_token: refreshToken || session.tokens.refresh_token,
        expires_at: expiresAt,
        expires_in: expiresIn,
      },
    };

    await setSession(updatedSession);
    return updatedSession;
  } catch (error) {
    console.error('Failed to refresh access token:', error);

    const message = error?.message || '';
    const status = error?.response?.status || error?.status;
    if (message.includes('invalid_grant') || status === 400 || status === 401) {
      await clearSession();
    }

    return null;
  }
}
