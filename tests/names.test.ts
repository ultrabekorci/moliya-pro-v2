import { describe, expect, it } from 'vitest';
import { findNameMatch, normalizeName } from '@/shared/names';

describe('normalizeName', () => {
  it('apostrof, katta harf va bo‘shliqni e’tiborsiz qoldiradi', () => {
    expect(normalizeName("Brilog o'yinchoq")).toBe(normalizeName('BRILOG  oʻyinchoq'));
  });
});

describe('findNameMatch', () => {
  const list = ["Brilog o'yinchoq", 'Naqd', 'Kompyuter', 'Smartmiz KOREYSKIY'];
  it('aynan bir xil', () =>
    expect(findNameMatch('brilog o‘yinchoq', list)).toEqual({ kind: 'same', name: "Brilog o'yinchoq" }));
  it('oxiridagi raqam', () => expect(findNameMatch("Brilog o'yinchoq 1", list)?.kind).toBe('similar'));
  it('bitta harf xatosi', () => expect(findNameMatch('Kompyter', list)?.kind).toBe('similar'));
  it('qisqa nomlarda xato hisoblanmaydi', () => expect(findNameMatch('Naqt', list)).toBeNull());
  it('boshqa nom', () => expect(findNameMatch('Smartmiz PODVAL', list)).toBeNull());
});
