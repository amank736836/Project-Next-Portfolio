import { createAdminClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_RESUME_FILENAME = 'Aman_Resume.pdf';

/**
 * Strips CR/LF, quotes, and path separators to prevent Content-Disposition injection.
 */
export function sanitizeDownloadFilename(rawName, fallback = DEFAULT_RESUME_FILENAME) {
  if (!rawName || typeof rawName !== 'string') return fallback;
  const base = path.basename(rawName);
  const cleaned = base.replace(/[\r\n"\\]/g, '_').trim();
  return cleaned || fallback;
}

async function fetchPdfFromSupabase(supabase, fileUrl) {
  if (!fileUrl || typeof fileUrl !== 'string') return null;

  let parsedUrl;
  try {
    parsedUrl = new URL(fileUrl);
  } catch {
    return null;
  }

  const pathParts = parsedUrl.pathname.split('/portfolio-resumes/');
  if (pathParts.length < 2 || !pathParts[1]) return null;

  const filePath = pathParts[1];
  const { data, error } = await supabase.storage
    .from('portfolio-resumes')
    .createSignedUrl(filePath, 3600);

  if (error || !data?.signedUrl) {
    console.error('Signed URL error:', error);
    return null;
  }

  const response = await fetch(data.signedUrl);
  if (!response.ok) return null;

  return Buffer.from(await response.arrayBuffer());
}

function readLocalFallbackPdf() {
  const filePath = path.join(process.cwd(), 'public', 'resume.pdf');
  if (!fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath);
}

/**
 * Loads the active resume PDF from Supabase Storage (falling back to public/resume.pdf)
 * and builds a hardened NextResponse with the requested disposition.
 */
export async function buildResumePdfResponse({ disposition = 'inline' } = {}) {
  const supabase = await createAdminClient();

  const { data: resume } = await supabase
    .from('resumes')
    .select('file_url, file_name')
    .eq('is_active', true)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  let pdfBuffer = null;
  let fileName = DEFAULT_RESUME_FILENAME;

  if (resume?.file_url) {
    pdfBuffer = await fetchPdfFromSupabase(supabase, resume.file_url);
    fileName = sanitizeDownloadFilename(resume.file_name, DEFAULT_RESUME_FILENAME);
  }

  if (!pdfBuffer) {
    pdfBuffer = readLocalFallbackPdf();
  }

  if (!pdfBuffer) {
    return NextResponse.json({ error: 'Resume not found' }, { status: 404 });
  }

  const safeDisposition = disposition === 'attachment' ? 'attachment' : 'inline';
  const headers = {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `${safeDisposition}; filename="${fileName}"`,
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
  };

  if (safeDisposition === 'inline') {
    headers['Content-Security-Policy'] = "frame-ancestors 'self';";
  }

  return new NextResponse(pdfBuffer, { headers });
}
