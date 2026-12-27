import { createAdminClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';

export const runtime = 'nodejs';

const NO_CACHE = { 'Cache-Control': 'no-store, private, must-revalidate' };

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function escapeLikePattern(str) {
  return str.replace(/[\\%_]/g, '\\$&');
}

export async function GET(request) {
  const authError = await requireAdmin();
  if (authError) return authError;

  try {
    const supabase = await createAdminClient();
    const { searchParams } = new URL(request.url);

    const page = parsePositiveInt(searchParams.get('page'), 1);
    const limit = Math.min(100, parsePositiveInt(searchParams.get('limit'), 25));
    const directive = searchParams.get('directive') || '';
    const blockedUri = searchParams.get('blockedUri') || '';
    const dateFrom = searchParams.get('dateFrom') || '';
    const dateTo = searchParams.get('dateTo') || '';

    const offset = (page - 1) * limit;

    let query = supabase
      .from('csp_reports')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (directive) {
      query = query.ilike('violated_directive', `%${escapeLikePattern(directive)}%`);
    }
    if (blockedUri) {
      query = query.ilike('blocked_uri', `%${escapeLikePattern(blockedUri)}%`);
    }
    if (dateFrom) {
      const fromDate = new Date(dateFrom);
      if (Number.isNaN(fromDate.getTime())) {
        return NextResponse.json({ error: 'Invalid dateFrom parameter' }, { status: 400, headers: NO_CACHE });
      }
      query = query.gte('created_at', fromDate.toISOString());
    }
    if (dateTo) {
      const toDate = new Date(dateTo);
      if (Number.isNaN(toDate.getTime())) {
        return NextResponse.json({ error: 'Invalid dateTo parameter' }, { status: 400, headers: NO_CACHE });
      }
      toDate.setHours(23, 59, 59, 999);
      query = query.lte('created_at', toDate.toISOString());
    }

    const { data, error, count } = await query;

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
    }

    return NextResponse.json({
      data: data || [],
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
    }, { headers: NO_CACHE });
  } catch (err) {
    console.error('[CSP Reports] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_CACHE });
  }
}