import { describe, expect, it } from 'vitest';
import { describeAudit } from '../src/shared/audit-text';
import type { AuditEntry } from '../src/shared/types';

function entry(partial: Partial<AuditEntry> & Pick<AuditEntry, 'action'>): AuditEntry {
  return {
    id: 'a1',
    at: '2026-08-30T00:55:09.000Z',
    userId: 'u1',
    userLogin: 'dostonbek@example.com',
    entity: '',
    entityId: '',
    details: '',
    ...partial,
  };
}

const money = (minor: number): string => `${Math.round(minor / 100)} so'm`;

describe('describeAudit', () => {
  it('yangi yozuvni «qo‘shildi» deydi', () => {
    // `id: null` — bu yangi yozuv, tahrir emas.
    const text = describeAudit(entry({ action: 'catalog.saveCategory', details: '{"id":null,"name":"Ijara"}' }));
    expect(text).toBe('Kategoriya «Ijara» qo‘shildi');
  });

  it('mavjud yozuvni «o‘zgartirildi» deydi', () => {
    const text = describeAudit(
      entry({ action: 'catalog.saveCategory', details: '{"id":"02f36541","name":"Ijara"}' }),
    );
    expect(text).toBe('Kategoriya «Ijara» o‘zgartirildi');
  });

  it('hisobni «to‘lov turi» deb ataydi', () => {
    const text = describeAudit(entry({ action: 'catalog.saveAccount', details: '{"id":null,"name":"Humo"}' }));
    expect(text).toBe('To‘lov turi «Humo» qo‘shildi');
  });

  it('o‘chirilgan yozuvning nomini ko‘rsatadi', () => {
    expect(describeAudit(entry({ action: 'catalog.deletePoint', details: '{"name":"Podval"}' }))).toBe(
      'Savdo nuqtasi «Podval» o‘chirildi',
    );
  });

  it('nomi bo‘lmasa ham jumla to‘g‘ri qoladi', () => {
    // Eski yozuvlarda nom saqlanmagan — «undefined» chiqmasligi kerak.
    expect(describeAudit(entry({ action: 'catalog.deleteFirm' }))).toBe('Firma o‘chirildi');
  });

  it('tranzaksiya o‘chirilishida satr sonini aytadi', () => {
    expect(describeAudit(entry({ action: 'transaction.delete', details: '{"rows":3}' }))).toBe(
      'Tranzaksiya o‘chirildi (3 satr)',
    );
    // Bitta satr bo‘lsa qavs ortiqcha.
    expect(describeAudit(entry({ action: 'transaction.delete', details: '{"rows":1}' }))).toBe(
      'Tranzaksiya o‘chirildi',
    );
  });

  it('oylik to‘lovini summasi bilan yozadi', () => {
    const text = describeAudit(entry({ action: 'payroll.pay', details: '{"amountMinor":500000}' }), { money });
    expect(text).toBe('Oylik to‘landi — 5000 so\'m');
  });

  it('importni turi bilan aytadi', () => {
    expect(describeAudit(entry({ action: 'import.apply', entityId: 'payroll' }))).toContain('oylik jadvallari');
    expect(describeAudit(entry({ action: 'import.apply', entityId: 'transactions' }))).toContain('kirim/chiqim');
  });

  it('buzilgan JSON dan yiqilmaydi', () => {
    expect(describeAudit(entry({ action: 'catalog.saveFirm', details: '{buzilgan' }))).toBe('Firma qo‘shildi');
  });

  it('tanilmagan amal texnik nomi bilan qoladi', () => {
    // Yolg'on jumla yozgandan ko'ra shunisi to'g'ri.
    expect(describeAudit(entry({ action: 'nimadir.yangi' }))).toBe('nimadir.yangi');
  });
});
