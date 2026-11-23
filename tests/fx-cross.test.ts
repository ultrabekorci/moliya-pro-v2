import { describe, expect, it } from 'vitest';
import { crossRate } from '../src/server/services/fx';
import { convertMinor } from '../src/shared/money';

describe('crossRate', () => {
  it('so‘mdagi CBU kurslaridan hisobot valyutasidagi kursni chiqaradi', () => {
    // 1 EUR = 13 500 UZS, 1 USD = 12 500 UZS → 1 EUR = 1.08 USD.
    expect(crossRate(13_500, 12_500)).toBeCloseTo(1.08, 10);
    // 100 EUR (minor 10 000) → 108 USD (minor 10 800), 12 500 marta emas.
    expect(convertMinor(10_000, 'EUR', 'USD', crossRate(13_500, 12_500))).toBe(10_800);
  });

  it('so‘mning o‘zi hisobot valyutasiga teskari kurs bilan o‘tadi', () => {
    // 1 UZS = 1 / 12 500 USD: 1 250 000 so'm = 100 $.
    expect(convertMinor(125_000_000, 'UZS', 'USD', crossRate(1, 12_500))).toBe(10_000);
  });

  it('noto‘g‘ri kursni rad etadi', () => {
    expect(() => crossRate(0, 12_500)).toThrow(RangeError);
    expect(() => crossRate(13_500, Number.NaN)).toThrow(RangeError);
  });
});
