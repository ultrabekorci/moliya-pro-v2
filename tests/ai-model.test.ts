import { describe, expect, it } from 'vitest';
import { ranked } from '../src/server/services/ai';

describe('ranked', () => {
  it('preview modelini chetlab o‘tadi', () => {
    // Aynan shu xato bo'lgan edi: «gemini-omni-flash-preview» tanlanib,
    // Google `limit: 0` — bepul kvotasi umuman yo‘q, deb qaytargan.
    const found = ranked(['gemini-omni-flash-preview', 'gemini-2.5-flash']);
    expect(found[0]).toBe('gemini-2.5-flash');
    expect(found).not.toContain('gemini-omni-flash-preview');
  });

  it('versiyani harf emas, raqam bo‘yicha taqqoslaydi', () => {
    // Harf bo'yicha saralanganda «omni» «2.5» dan yuqori chiqib ketardi.
    expect(ranked(['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-1.5-flash'])[0]).toBe('gemini-2.5-flash');
  });

  it('flash ni pro dan afzal ko‘radi — arzon va tez', () => {
    expect(ranked(['gemini-2.5-pro', 'gemini-2.5-flash'])[0]).toBe('gemini-2.5-flash');
  });

  it('lite ni afzal ko‘radi — bepul kvotasi ancha katta', () => {
    // Kuzatilgan chegaralar: Flash Lite kuniga 500 so'rov, oddiy Flash — 20.
    // Bizning vazifamizda model kuchi emas, kvota hal qiladi.
    const found = ranked(['gemini-3.5-flash', 'gemini-3.5-flash-lite']);
    expect(found[0]).toBe('gemini-3.5-flash-lite');
    expect(found[1]).toBe('gemini-3.5-flash');
  });

  it('haqiqiy ro‘yxatda 3.5 Flash Lite ni tanlaydi', () => {
    // Foydalanuvchining AI Studio jadvalidagi nomlar.
    const found = ranked([
      'gemini-omni-flash-preview',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-pro',
    ]);
    // Lite birinchi (kuniga 500), keyin oddiy flash'lar zaxira sifatida
    // versiya bo'yicha kamayib boradi.
    expect(found).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-3.1-pro',
    ]);
  });

  it('hammasi preview bo‘lsa ularni ham qaytaradi', () => {
    // Noiloj holat: bo'sh ro'yxat qaytarish hech narsa bermaydi.
    expect(ranked(['gemini-omni-flash-preview'])).toEqual(['gemini-omni-flash-preview']);
  });

  it('ro‘yxat bo‘sh bo‘lsa bo‘sh qaytaradi', () => {
    expect(ranked([])).toEqual([]);
  });
});
