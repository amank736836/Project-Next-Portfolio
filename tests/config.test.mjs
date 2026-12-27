import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getAuthorizedAdminEmail,
  isAuthorizedAdmin,
  getSafeRedirectPath,
} from '../lib/config.js';

describe('lib/config', () => {
  const savedAdmin = process.env.AUTHORIZED_ADMIN_EMAIL;
  const savedLegacy = process.env.AUTHORIZED_EMAIL;

  beforeEach(() => {
    delete process.env.AUTHORIZED_ADMIN_EMAIL;
    delete process.env.AUTHORIZED_EMAIL;
  });

  afterEach(() => {
    if (savedAdmin === undefined) delete process.env.AUTHORIZED_ADMIN_EMAIL;
    else process.env.AUTHORIZED_ADMIN_EMAIL = savedAdmin;
    if (savedLegacy === undefined) delete process.env.AUTHORIZED_EMAIL;
    else process.env.AUTHORIZED_EMAIL = savedLegacy;
  });

  describe('getAuthorizedAdminEmail', () => {
    it('returns null when no env var is set', () => {
      assert.equal(getAuthorizedAdminEmail(), null);
    });

    it('prefers AUTHORIZED_ADMIN_EMAIL and normalizes casing/whitespace', () => {
      process.env.AUTHORIZED_ADMIN_EMAIL = '  Admin@Example.com ';
      process.env.AUTHORIZED_EMAIL = 'legacy@example.com';
      assert.equal(getAuthorizedAdminEmail(), 'admin@example.com');
    });

    it('falls back to legacy AUTHORIZED_EMAIL', () => {
      process.env.AUTHORIZED_EMAIL = 'Legacy@Example.com';
      assert.equal(getAuthorizedAdminEmail(), 'legacy@example.com');
    });
  });

  describe('isAuthorizedAdmin', () => {
    it('fails closed when unconfigured', () => {
      assert.equal(isAuthorizedAdmin('admin@example.com'), false);
    });

    it('matches email case-insensitively', () => {
      process.env.AUTHORIZED_ADMIN_EMAIL = 'admin@example.com';
      assert.equal(isAuthorizedAdmin('ADMIN@example.com'), true);
      assert.equal(isAuthorizedAdmin('other@example.com'), false);
    });

    it('rejects empty or non-string input', () => {
      process.env.AUTHORIZED_ADMIN_EMAIL = 'admin@example.com';
      assert.equal(isAuthorizedAdmin(''), false);
      assert.equal(isAuthorizedAdmin(null), false);
      assert.equal(isAuthorizedAdmin(undefined), false);
    });
  });

  describe('getSafeRedirectPath', () => {
    const base = 'https://amank.co.in/api/auth/login';

    it('allows relative same-origin paths with query and hash', () => {
      assert.equal(getSafeRedirectPath('/admin?tab=projects#top', base), '/admin?tab=projects#top');
    });

    it('rejects external origins and protocol-relative URLs', () => {
      assert.equal(getSafeRedirectPath('https://evil.example/phish', base), '/dashboard');
      assert.equal(getSafeRedirectPath('//evil.example/phish', base), '/dashboard');
    });

    it('uses custom fallback for missing or invalid targets', () => {
      assert.equal(getSafeRedirectPath(null, base, '/home'), '/home');
      assert.equal(getSafeRedirectPath('javascript:alert(1)', base, '/home'), '/home');
    });
  });
});
