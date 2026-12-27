import { createAdminClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { logAudit } from '@/lib/audit';

const NO_CACHE = { 'Cache-Control': 'no-store, private, must-revalidate' };
const ALLOWED_SETTING_FIELDS = ['key', 'value', 'title', 'description', 'type', 'options'];

function sanitizeSettingItem(item) {
  if (!item || typeof item !== 'object') return {};
  return Object.fromEntries(
    Object.entries(item).filter(([key]) => ALLOWED_SETTING_FIELDS.includes(key))
  );
}

export async function GET() {
  const authError = await requireAdmin();
  if (authError) return authError;

  const supabase = await createAdminClient();
  const { data, error } = await supabase
    .from('user_settings')
    .select('*')
    .order('key', { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
  return NextResponse.json(data, { headers: NO_CACHE });
}

export async function POST(request) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const supabase = await createAdminClient();
  const body = await request.json();
  const { key, title, description, type, options } = body;

  if (!key || !title) {
    return NextResponse.json({ error: 'Missing key or title' }, { status: 400, headers: NO_CACHE });
  }

  const item = {
    key,
    title,
    description: description ?? '',
    type: type ?? 'toggle',
    options: options ?? null,
  };

  const { data, error } = await supabase.from('user_settings').upsert([item]).select();
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
  await logAudit({ action: 'create', resourceType: 'user_settings', resourceId: item.key, newData: item, request });
  return NextResponse.json(data[0], { headers: NO_CACHE });
}

export async function PUT(request) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const supabase = await createAdminClient();
  const info = await request.json();
  const rawPayload = Array.isArray(info) ? info : [info];
  const payload = rawPayload.map(sanitizeSettingItem).filter((row) => Boolean(row.key));

  if (payload.length === 0) {
    return NextResponse.json({ error: 'No valid setting entries provided' }, { status: 400, headers: NO_CACHE });
  }

  const { error } = await supabase.from('user_settings').upsert(payload);
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
  await logAudit({ action: 'update', resourceType: 'user_settings', resourceId: payload[0].key, newData: payload, request });
  return NextResponse.json({ success: true }, { headers: NO_CACHE });
}

export async function DELETE(request) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const supabase = await createAdminClient();
  const { searchParams } = new URL(request.url);
  const key = searchParams.get('key');

  if (!key) {
    return NextResponse.json({ error: 'Missing key' }, { status: 400, headers: NO_CACHE });
  }

  const { error } = await supabase.from('user_settings').delete().eq('key', key);
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
  await logAudit({ action: 'delete', resourceType: 'user_settings', resourceId: key, request });
  return NextResponse.json({ success: true }, { headers: NO_CACHE });
}