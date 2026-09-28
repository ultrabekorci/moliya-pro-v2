import { describe, expect, it } from 'vitest';
import { safeRedirectPath } from '../src/shared/redirect';

describe('safeRedirectPath', () => {
  it('ilova ichidagi yo‘lni qabul qiladi', () => {
    expect(safeRedirectPath('/dashboard')).toBe('/dashboard');
    expect(safeRedirectPath('/invite?token=abc#x')).toBe('/invite?token=abc#x');
  });

  it('begona saytga olib chiquvchi manzillarni rad etadi', () => {
    for (const bad of [
      '//evil.com',
      '/\\evil.com',
      '\\\\evil.com',
      '/\\/evil.com',
      'https://evil.com',
      'javascript:alert(1)',
      '/\tevil.com',
      ' /dashboard',
      'dashboard',
      '',
    ]) {
      expect(safeRedirectPath(bad)).toBeNull();
    }
  });

  it('matn bo‘lmagan qiymatni rad etadi', () => {
    expect(safeRedirectPath(null)).toBeNull();
    expect(safeRedirectPath(undefined)).toBeNull();
    expect(safeRedirectPath(42)).toBeNull();
  });
});
