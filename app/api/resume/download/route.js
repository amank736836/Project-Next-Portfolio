import { NextResponse } from 'next/server';
import { buildResumePdfResponse } from '@/lib/resume';

export async function GET() {
  try {
    return await buildResumePdfResponse({ disposition: 'attachment' });
  } catch (error) {
    console.error('Resume download error:', error);
    return NextResponse.json({ error: 'Failed to fetch resume' }, { status: 500 });
  }
}