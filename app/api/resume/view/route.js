import { NextResponse } from 'next/server';
import { buildResumePdfResponse } from '@/lib/resume';

export async function GET() {
  try {
    return await buildResumePdfResponse({ disposition: 'inline' });
  } catch (error) {
    console.error('Resume view error:', error);
    return NextResponse.json({ error: 'Failed to fetch resume' }, { status: 500 });
  }
}