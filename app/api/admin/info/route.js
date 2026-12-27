import { createAdminClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { logAudit } from '@/lib/audit';

const NO_CACHE = { 'Cache-Control': 'no-store, private, must-revalidate' };
const ALLOWED_INFO_FIELDS = ['key', 'title', 'description', 'is_hidden'];

function sanitizeInfoItem(item) {
  if (!item || typeof item !== 'object') return {};
  return Object.fromEntries(
    Object.entries(item).filter(([key]) => ALLOWED_INFO_FIELDS.includes(key))
  );
}

export async function GET() {
  const authError = await requireAdmin();
  if (authError) return authError;

  const supabase = await createAdminClient();
  const { data, error } = await supabase
    .from('personal_info')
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
  const item = {
    key: body.key || `custom_${Date.now()}`,
    title: body.title || 'Custom Field',
    description: body.description || '',
    is_hidden: Boolean(body.is_hidden),
  };

  const { data, error } = await supabase.from('personal_info').upsert([item]).select();
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
  await logAudit({ action: 'create', resourceType: 'personal_info', resourceId: item.key, newData: item, request });
  return NextResponse.json(data[0], { headers: NO_CACHE });
}

export async function PUT(request) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const supabase = await createAdminClient();
  const info = await request.json();
  const rawPayload = Array.isArray(info) ? info : [info];
  const payload = rawPayload.map(sanitizeInfoItem).filter((row) => Boolean(row.key));

  if (payload.length === 0) {
    return NextResponse.json({ error: 'No valid personal_info entries provided' }, { status: 400, headers: NO_CACHE });
  }

  const { error } = await supabase.from('personal_info').upsert(payload);

  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
  await logAudit({ action: 'update', resourceType: 'personal_info', resourceId: payload[0].key, newData: payload, request });
  return NextResponse.json({ success: true }, { headers: NO_CACHE });
}

export async function PATCH(request) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const supabase = await createAdminClient();
  const { searchParams } = new URL(request.url);
  const key = searchParams.get('key');
  const body = await request.json();

  if (!key) {
    return NextResponse.json({ error: 'Missing key' }, { status: 400, headers: NO_CACHE });
  }

  const { error } = await supabase
    .from('personal_info')
    .update({ is_hidden: Boolean(body.is_hidden) })
    .eq('key', key);

  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
  await logAudit({ action: 'visibility_toggle', resourceType: 'personal_info', resourceId: key, newData: { is_hidden: Boolean(body.is_hidden) }, request });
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

  const { error } = await supabase.from('personal_info').delete().eq('key', key);
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE });
  await logAudit({ action: 'delete', resourceType: 'personal_info', resourceId: key, request });
  return NextResponse.json({ success: true }, { headers: NO_CACHE });
}