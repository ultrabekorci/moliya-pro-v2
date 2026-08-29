import { describe, expect, it } from 'vitest';
import { normalizeName, similarNames, similarity } from '../src/shared/match';

describe('normalizeName', () => {
  it('registr, tinish belgisi va apostrof farqini yo‘qotadi', () => {
    expect(normalizeName("Do'kon")).toBe('dokon');
    expect(normalizeName('Doʻkon')).toBe('dokon');
    expect(normalizeName('  DO‘KON  ')).toBe('dokon');
    expect(normalizeName('Chorsu — do‘kon #2')).toBe('chorsu dokon 2');
  });

  it('bo‘sh yoki faqat belgidan iborat nomni bo‘sh qiladi', () => {
    expect(normalizeName('   ')).toBe('');
    expect(normalizeName('—')).toBe('');
  });
});

describe('similarity', () => {
  it('bir xil nomga 1 beradi', () => {
    expect(similarity('Naqd', 'naqd')).toBe(1);
    expect(similarity("Do'kon", 'Dokon')).toBe(1);
  });

  it('bir-ikki harf farqini yuqori baholaydi', () => {
    // Aynan shu juftlik uchun kerak edi: eski faylda oxiri boshqacha yozilgan.
    expect(similarity('Perechislenie', 'Perechisleniya')).toBeGreaterThan(0.8);
  });

  it('biri ikkinchisining ichida butun so‘z bo‘lsa hisobga oladi', () => {
    expect(similarity('Naqd', 'Naqd pul')).toBeGreaterThan(0.72);
  });

  it('tasodifiy bo‘lakka aldanmaydi', () => {
    // «miz» ikkalasida bor, lekin bular boshqa-boshqa narsa.
    expect(similarity('Smartmiz', 'Miz kafe')).toBeLessThan(0.5);
    expect(similarity('Ijara', 'Kommunal')).toBeLessThan(0.5);
  });

  it('bo‘sh nomga 0 beradi', () => {
    expect(similarity('', 'Naqd')).toBe(0);
    expect(similarity('—', 'Naqd')).toBe(0);
  });
});

describe('similarNames', () => {
  const rows = [
    { id: 'a', name: 'Perechisleniya' },
    { id: 'b', name: 'Naqd' },
    { id: 'c', name: 'Bank' },
    { id: 'd', name: 'Perechisleniye' },
  ];

  it('eng yaqinini birinchi qaytaradi', () => {
    const found = similarNames('Perechislenie', rows).map((row) => row.id);
    expect(found[0]).toBe('d');
    expect(found).toContain('a');
    expect(found).not.toContain('b');
  });

  it('o‘xshashi bo‘lmasa bo‘sh ro‘yxat', () => {
    expect(similarNames('Terminal', rows)).toEqual([]);
  });

  it('sonini cheklaydi', () => {
    const many = Array.from({ length: 10 }, (_, index) => ({ id: String(index), name: 'Naqd' }));
    expect(similarNames('Naqd', many)).toHaveLength(3);
  });
});
