import { createAdminClient } from '@/lib/supabase/server';
import { after } from 'next/server';

function sanitizeHeaders(headers) {
  const sensitive = ['authorization', 'cookie', 'x-api-key', 'x-forwarded-for'];
  const sanitized = {};
  if (!headers) return sanitized;

  const entries = typeof headers.entries === 'function'
    ? headers.entries()
    : Object.entries(headers);

  for (const [key, value] of entries) {
    if (!sensitive.includes(String(key).toLowerCase())) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function sanitizeBody(body) {
  if (!body || typeof body !== 'object') return body;
  const sensitive = ['password', 'token', 'secret', 'api_key', 'apikey', 'authorization'];
  if (Array.isArray(body)) {
    return body.map((item) => sanitizeBody(item));
  }
  const sanitized = { ...body };
  for (const key of Object.keys(sanitized)) {
    if (sensitive.some((s) => key.toLowerCase().includes(s))) {
      sanitized[key] = '[REDACTED]';
    } else if (typeof sanitized[key] === 'object' && sanitized[key] !== null) {
      sanitized[key] = sanitizeBody(sanitized[key]);
    }
  }
  return sanitized;
}

export async function logApiRequest({
  endpoint,
  method,
  statusCode,
  requestHeaders,
  requestBody,
  responseBody,
  errorMessage,
  errorStack,
  durationMs,
  userId,
  userAgent,
  ipAddress,
}) {
  try {
    const supabase = await createAdminClient();
    await supabase.from('api_logs').insert({
      endpoint,
      method,
      status_code: statusCode,
      request_headers: sanitizeHeaders(requestHeaders),
      request_body: sanitizeBody(requestBody),
      response_body: sanitizeBody(responseBody),
      error_message: errorMessage,
      error_stack: errorStack,
      duration_ms: durationMs,
      user_id: userId,
      user_agent: userAgent,
      ip_address: ipAddress,
    });
  } catch (e) {
    console.error('Failed to log API request:', e);
  }
}

export function withApiLogging(handler) {
  return async (request, context) => {
    const startTime = Date.now();
    const endpoint = request.nextUrl?.pathname || 'unknown';
    const method = request.method;
    const userAgent = request.headers.get('user-agent') || 'unknown';
    const ipAddress =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';

    let userId = null;
    try {
      const { getCurrentUser } = await import('@/lib/auth');
      const user = await getCurrentUser();
      userId = user?.sub || user?.id || user?.email || null;
    } catch {
      // Session lookup failed; continue without userId
    }

    let statusCode = 200;
    let errorMessage = null;
    let errorStack = null;
    let responseBody = null;
    let requestBody = null;

    try {
      try {
        const clonedRequest = request.clone();
        requestBody = await clonedRequest.json();
      } catch {
        // Non-JSON or empty request body
      }

      const response = await handler(request, context);
      statusCode = response.status;

      try {
        const clonedForJson = response.clone();
        responseBody = await clonedForJson.json();
      } catch {
        try {
          const clonedForText = response.clone();
          responseBody = (await clonedForText.text()).slice(0, 4096);
        } catch {
          responseBody = null;
        }
      }

      return response;
    } catch (error) {
      statusCode = error.status || 500;
      errorMessage = error.message;
      errorStack = error.stack;
      throw error;
    } finally {
      const durationMs = Date.now() - startTime;
      const logPayload = {
        endpoint,
        method,
        statusCode,
        requestHeaders: Object.fromEntries(request.headers.entries()),
        requestBody,
        responseBody,
        errorMessage,
        errorStack,
        durationMs,
        userId,
        userAgent,
        ipAddress,
      };

      try {
        after(() => logApiRequest(logPayload));
      } catch {
        void logApiRequest(logPayload);
      }
    }
  };
}