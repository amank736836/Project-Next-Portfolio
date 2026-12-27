import { NextResponse } from 'next/server';
import { getSession } from '@/lib/cookies';
import { isAuthorizedAdmin } from '@/lib/config';

const PROTECTED_PATHS = ['/admin', '/dashboard'];
const PUBLIC_API_PATHS = ['/api/auth'];
const PROTECTED_WRITE_API_PATHS = ['/api/admin', '/api/auth/logout', '/api/auth/refresh'];

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const RATE_LIMIT_PRUNE_THRESHOLD = 500;

const rateLimitStore = new Map();

function pruneExpiredRateLimits(now) {
  if (rateLimitStore.size < RATE_LIMIT_PRUNE_THRESHOLD) return;
  for (const [entryKey, entry] of rateLimitStore.entries()) {
    if (now > entry.resetAt) {
      rateLimitStore.delete(entryKey);
    }
  }
}

function getClientIp(request) {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip') || 'unknown';
}

function isMutatingMethod(method) {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
}

function isProtectedWriteApi(pathname) {
  return PROTECTED_WRITE_API_PATHS.some((path) => pathname.startsWith(path));
}

function getExpectedOrigin(request) {
  const host = request.headers.get('host');
  if (!host) return null;
  const forwardedProto = request.headers.get('x-forwarded-proto');
  const protocol = forwardedProto || request.nextUrl.protocol.replace(':', '');
  return `${protocol}://${host}`;
}

function hasValidSameOrigin(request) {
  const expectedOrigin = getExpectedOrigin(request);
  if (!expectedOrigin) return false;

  const origin = request.headers.get('origin');
  if (origin) {
    return origin === expectedOrigin;
  }

  const referer = request.headers.get('referer');
  if (!referer) {
    return false;
  }

  try {
    const refererOrigin = new URL(referer).origin;
    return refererOrigin === expectedOrigin;
  } catch {
    return false;
  }
}

function tooManyRequests(retryAfterSeconds) {
  return NextResponse.json(
    { error: 'Too many requests. Please slow down.' },
    {
      status: 429,
      headers: {
        'Retry-After': String(Math.max(1, retryAfterSeconds)),
      },
    }
  );
}

/**
 * In-memory fixed-window limiter (per-process fallback).
 */
function enforceRateLimitInMemory(key) {
  const now = Date.now();
  pruneExpiredRateLimits(now);

  const current = rateLimitStore.get(key);
  if (!current || now > current.resetAt) {
    rateLimitStore.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return null;
  }

  current.count += 1;
  if (current.count > RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSeconds = Math.ceil((current.resetAt - now) / 1000);
    return tooManyRequests(retryAfterSeconds);
  }

  return null;
}

/**
 * Upstash Redis fixed-window limiter (shared across instances).
 * Uses the Upstash REST API directly so no extra dependency is required.
 * Falls back to the in-memory limiter if Upstash is unreachable.
 */
async function enforceRateLimitUpstash(key) {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL.replace(/\/$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  const now = Date.now();
  const windowStart = Math.floor(now / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;
  const redisKey = `ratelimit:${key}:${windowStart}`;
  const headers = { Authorization: `Bearer ${token}` };

  try {
    const incrRes = await fetch(`${baseUrl}/incr/${encodeURIComponent(redisKey)}`, { headers });
    if (!incrRes.ok) throw new Error(`Upstash INCR failed: ${incrRes.status}`);
    const { result } = await incrRes.json();
    const count = Number(result);

    if (count === 1) {
      // First hit in this window — make sure the key expires with the window.
      await fetch(
        `${baseUrl}/expire/${encodeURIComponent(redisKey)}/${Math.ceil(RATE_LIMIT_WINDOW_MS / 1000)}`,
        { headers }
      ).catch(() => {});
    }

    if (count > RATE_LIMIT_MAX_REQUESTS) {
      const retryAfterSeconds = Math.ceil((windowStart + RATE_LIMIT_WINDOW_MS - now) / 1000);
      return tooManyRequests(retryAfterSeconds);
    }

    return null;
  } catch (error) {
    console.error('[RateLimit] Upstash unavailable, falling back to in-memory limiter:', error?.message);
    return enforceRateLimitInMemory(key);
  }
}

async function enforceRateLimit(request) {
  const pathname = request.nextUrl.pathname;
  const ip = getClientIp(request);
  const key = `${ip}:${pathname}:${request.method}`;

  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    return enforceRateLimitUpstash(key);
  }

  return enforceRateLimitInMemory(key);
}

export async function proxy(request) {
  const { pathname } = request.nextUrl;
  const { method } = request;

  const shouldRateLimit =
    (isProtectedWriteApi(pathname) && isMutatingMethod(method)) ||
    (pathname === '/api/csp-report' && method === 'POST');

  if (shouldRateLimit) {
    const limited = await enforceRateLimit(request);
    if (limited) {
      return limited;
    }
  }

  const shouldProtectWriteApi = isProtectedWriteApi(pathname) && isMutatingMethod(method);
  if (shouldProtectWriteApi && !hasValidSameOrigin(request)) {
    return NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 });
  }

  const isApiAdminRoute = pathname.startsWith('/api/admin');
  const isPublicApiRoute = PUBLIC_API_PATHS.some(path => pathname.startsWith(path));
  const isProtectedPage = PROTECTED_PATHS.some(path => pathname.startsWith(path));

  const needsAuth = isApiAdminRoute || isProtectedPage;

  if (needsAuth && !isPublicApiRoute) {
    const session = await getSession(request.cookies);
    
    // We do NOT check isTokenExpired here because the Edge proxy cannot reliably refresh tokens.
    // If they have a session, we let the request through. 
    // The underlying page/API running on Node will handle refreshing the token.
    if (!session) {
      const loginUrl = new URL('/api/auth/login', request.url);
      loginUrl.searchParams.set('next', pathname);
      
      if (isApiAdminRoute) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      
      return NextResponse.redirect(loginUrl);
    }

    const userEmail = session.user?.email;

    if (!isAuthorizedAdmin(userEmail)) {
      if (isApiAdminRoute) {
        return NextResponse.json({ error: 'Forbidden: Unauthorized Email' }, { status: 403 });
      }
      
      const unauthorizedUrl = new URL('/', request.url);
      unauthorizedUrl.searchParams.set('error', 'unauthorized_email');
      return NextResponse.redirect(unauthorizedUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|ico|css|js)$).*)'],
};