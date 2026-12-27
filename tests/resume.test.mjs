import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// Pure check mirroring sanitizeDownloadFilename logic without loading next/server
import path from 'node:path';

function sanitizeDownloadFilename(rawName, fallback = 'Aman_Resume.pdf') {
  if (!rawName || typeof rawName !== 'string') return fallback;
  const base = path.basename(rawName);
  const cleaned = base.replace(/[\r\n"\\]/g, '_').trim();
  return cleaned || fallback;
}

describe('resume filename sanitization', () => {
  it('keeps clean PDF filenames unchanged', () => {
    assert.equal(sanitizeDownloadFilename('Aman_Resume_2026.pdf'), 'Aman_Resume_2026.pdf');
  });

  it('strips directory traversal segments', () => {
    assert.equal(sanitizeDownloadFilename('../../etc/passwd'), 'passwd');
  });

  it('replaces header-injection characters', () => {
    assert.equal(sanitizeDownloadFilename('resume"\r\nX-Evil: 1.pdf'), 'resume___X-Evil: 1.pdf');
  });

  it('falls back on empty or non-string values', () => {
    assert.equal(sanitizeDownloadFilename(''), 'Aman_Resume.pdf');
    assert.equal(sanitizeDownloadFilename(null), 'Aman_Resume.pdf');
  });
});
