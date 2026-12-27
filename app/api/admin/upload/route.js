import { cloudinary } from '@/lib/cloudinary';
import { createAdminClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { logAudit } from '@/lib/audit';

const NO_CACHE = { 'Cache-Control': 'no-store, private, must-revalidate' };
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const ALLOWED_RESUME_TYPES = ['application/pdf'];
const MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

function hasPdfMagicBytes(buffer) {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

function matchesImageMagicBytes(buffer, mimeType) {
  if (buffer.length < 12) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      );
    case 'image/gif':
      return buffer.subarray(0, 4).toString('ascii') === 'GIF8';
    case 'image/webp':
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    default:
      return false;
  }
}

export async function POST(request) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const formData = await request.formData();
  const file = formData.get('file');
  const isResume = formData.get('is_resume') === 'true';
  const resumeTitle = formData.get('title') || 'Resume';

  if (!file) {
    return NextResponse.json({ error: 'No file uploaded' }, { status: 400, headers: NO_CACHE });
  }

  if (file.size > MAX_SIZE_BYTES) {
    return NextResponse.json(
      { error: 'File too large. Maximum size is 5MB.' },
      { status: 400, headers: NO_CACHE }
    );
  }

  if (isResume) {
    if (!ALLOWED_RESUME_TYPES.includes(file.type)) {
      return NextResponse.json(
        { error: 'Only PDF files allowed for resumes' },
        { status: 400, headers: NO_CACHE }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (!hasPdfMagicBytes(buffer)) {
      return NextResponse.json(
        { error: 'Invalid PDF file content' },
        { status: 400, headers: NO_CACHE }
      );
    }

    try {
      const supabase = await createAdminClient();
      const fileName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from('portfolio-resumes')
        .upload(fileName, buffer, {
          contentType: 'application/pdf',
          upsert: false,
        });

      if (uploadError) {
        console.error('Supabase Storage upload error:', uploadError);
        return NextResponse.json({ error: uploadError.message }, { status: 500, headers: NO_CACHE });
      }

      const { data: urlData } = supabase.storage
        .from('portfolio-resumes')
        .getPublicUrl(uploadData.path);

      const { data: resumeData, error: dbError } = await supabase
        .from('resumes')
        .insert({
          title: resumeTitle,
          file_url: urlData.publicUrl,
          file_name: file.name,
          file_size: file.size,
          is_active: true,
          is_favorite: false,
        })
        .select()
        .single();

      if (dbError) {
        console.error('Resume DB insert error:', dbError);
        await supabase.storage.from('portfolio-resumes').remove([uploadData.path]);
        return NextResponse.json({ error: dbError.message }, { status: 500, headers: NO_CACHE });
      }

      await logAudit({
        action: 'create',
        resourceType: 'resumes',
        resourceId: resumeData?.id,
        newData: {
          title: resumeTitle,
          file_url: urlData.publicUrl,
          file_name: file.name,
          file_size: file.size,
        },
        request,
      });

      return NextResponse.json({
        url: urlData.publicUrl,
        resume: resumeData,
        message: 'Resume uploaded successfully',
      }, { headers: NO_CACHE });
    } catch (error) {
      console.error('Resume upload error:', error);
      return NextResponse.json({ error: 'Failed to upload resume' }, { status: 500, headers: NO_CACHE });
    }
  }

  // Image upload to Cloudinary (SVG disallowed to prevent stored XSS)
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return NextResponse.json(
      { error: `Invalid file type. Allowed: ${ALLOWED_IMAGE_TYPES.join(', ')}` },
      { status: 400, headers: NO_CACHE }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (!matchesImageMagicBytes(buffer, file.type)) {
    return NextResponse.json(
      { error: 'File content does not match declared image type.' },
      { status: 400, headers: NO_CACHE }
    );
  }

  return new Promise((resolve) => {
    cloudinary.uploader.upload_stream(
      { folder: 'portfolio' },
      async (error, result) => {
        if (error) {
          resolve(NextResponse.json({ error: error.message }, { status: 500, headers: NO_CACHE }));
          return;
        }
        await logAudit({
          action: 'create',
          resourceType: 'media_upload',
          resourceId: result.public_id,
          newData: { url: result.secure_url, file_name: file.name, file_size: file.size },
          request,
        });
        resolve(NextResponse.json({ url: result.secure_url }, { headers: NO_CACHE }));
      }
    ).end(buffer);
  });
}