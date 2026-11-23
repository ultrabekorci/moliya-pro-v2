import { describe, expect, it } from 'vitest';
import { migrationSkipReason } from '@/db/migrate-policy';

describe('migrationSkipReason', () => {
  it('qo‘lda ishga tushirilganda hech qachon to‘xtatmaydi', () => {
    expect(migrationSkipReason({ VERCEL_ENV: 'preview' }, false)).toBeNull();
  });

  it('Vercel tashqarisida (lokal, boshqa hosting) migratsiya qiladi', () => {
    expect(migrationSkipReason({}, true)).toBeNull();
  });

  it('production deployda migratsiya qiladi', () => {
    expect(migrationSkipReason({ VERCEL_ENV: 'production' }, true)).toBeNull();
  });

  it('preview va development deployda o‘tkazib yuboradi', () => {
    expect(migrationSkipReason({ VERCEL_ENV: 'preview' }, true)).toMatch(/preview/);
    expect(migrationSkipReason({ VERCEL_ENV: 'development' }, true)).toMatch(/development/);
  });

  it('MIGRATE_ON_PREVIEW=1 bilan preview ham migratsiya qiladi', () => {
    expect(migrationSkipReason({ VERCEL_ENV: 'preview', MIGRATE_ON_PREVIEW: '1' }, true)).toBeNull();
  });
});
