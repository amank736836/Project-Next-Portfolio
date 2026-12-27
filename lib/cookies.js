import { cookies } from 'next/headers';
import { EncryptJWT, jwtDecrypt } from 'jose';

// Session cookie name
const SESSION_COOKIE_NAME = 'scalekit_session';
// OAuth state cookie name
const OAUTH_STATE_COOKIE_NAME = 'oauth_state';
// Cookie expiration for OAuth state (10 minutes)
const OAUTH_STATE_COOKIE_MAX_AGE = 60 * 10;
// Session cookie TTL (30 days)
const SESSION_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

let cachedSecretKey = null;
let cachedSecretSource = null;

/**
 * Derives a 256-bit AES-GCM key from SESSION_SECRET (or Scalekit client secret
 * fallback so existing deployments continue working). Fails closed if unset.
 */
async function getSessionSecretKey() {
  const secretSource =
    process.env.SESSION_SECRET ||
    process.env.SCALEKIT_CLIENT_SECRET_PROD ||
    process.env.SCALEKIT_CLIENT_SECRET ||
    '';

  if (!secretSource) {
    return null;
  }

  if (cachedSecretKey && cachedSecretSource === secretSource) {
    return cachedSecretKey;
  }

  const encoded = new TextEncoder().encode(`portfolio-session-v1:${secretSource}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  cachedSecretKey = new Uint8Array(hashBuffer);
  cachedSecretSource = secretSource;
  return cachedSecretKey;
}

/**
 * Encrypts and signs a session object into a compact JWE string (A256GCM).
 */
async function sealSession(session) {
  const key = await getSessionSecretKey();
  if (!key) {
    throw new Error('Missing SESSION_SECRET (or SCALEKIT_CLIENT_SECRET) for session encryption');
  }

  return new EncryptJWT(session)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime('30d')
    .encrypt(key);
}

/**
 * Decrypts and authenticates a compact JWE session string.
 * Returns null for tampered, expired, or legacy unencrypted cookies.
 */
async function unsealSession(token) {
  if (!token || typeof token !== 'string') return null;

  const key = await getSessionSecretKey();
  if (!key) {
    console.error('[Cookies] Cannot verify session: SESSION_SECRET is not configured');
    return null;
  }

  try {
    const { payload } = await jwtDecrypt(token, key);
    if (!payload || typeof payload !== 'object' || !payload.user) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Get session from encrypted cookie.
 * @returns {Promise<Object|null>} Session data or null if not found/invalid
 */
export async function getSession(customCookieStore) {
  const cookieStore = customCookieStore || await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME);

  if (!sessionCookie?.value) {
    return null;
  }

  return unsealSession(sessionCookie.value);
}

/**
 * Encrypt and store session cookie.
 * @param {Object} session - Session data to store
 */
export async function setSession(session, customCookieStore) {
  const cookieStore = customCookieStore || await cookies();
  const sealed = await sealSession(session);
  const cookieExpiresAt = new Date(Date.now() + SESSION_COOKIE_MAX_AGE_MS);

  cookieStore.set(SESSION_COOKIE_NAME, sealed, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: cookieExpiresAt,
  });
}

/**
 * Clear session cookie.
 */
export async function clearSession(customCookieStore) {
  const cookieStore = customCookieStore || await cookies();
  cookieStore.delete({
    name: SESSION_COOKIE_NAME,
    path: '/',
  });
}

/**
 * Check if token is expired or within the refresh buffer.
 * @param {Object} session - Session data
 * @returns {boolean} True if token is expired or will expire within 5 seconds
 */
export function isTokenExpired(session) {
  if (!session || !session.tokens || !session.tokens.expires_at) {
    return true;
  }

  const bufferSeconds = 5;
  const expiresAt = Number(session.tokens.expires_at);
  if (!Number.isFinite(expiresAt)) {
    return true;
  }

  const now = Math.floor(Date.now() / 1000);
  return (expiresAt - now) <= bufferSeconds;
}

/**
 * Get OAuth state cookie.
 * @returns {Promise<string|null>} OAuth state or null
 */
export async function getOAuthState(customCookieStore) {
  const cookieStore = customCookieStore || await cookies();
  const stateCookie = cookieStore.get(OAUTH_STATE_COOKIE_NAME);
  return stateCookie ? stateCookie.value : null;
}

/**
 * Set OAuth state cookie.
 * @param {string} state - OAuth state value
 */
export async function setOAuthState(state, customCookieStore) {
  const cookieStore = customCookieStore || await cookies();
  cookieStore.set(OAUTH_STATE_COOKIE_NAME, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: OAUTH_STATE_COOKIE_MAX_AGE,
  });
}

/**
 * Clear OAuth state cookie.
 */
export async function clearOAuthState(customCookieStore) {
  const cookieStore = customCookieStore || await cookies();
  cookieStore.delete({
    name: OAUTH_STATE_COOKIE_NAME,
    path: '/',
  });
}
