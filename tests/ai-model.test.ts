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

  it('lite ni oxiriga suradi', () => {
    const found = ranked(['gemini-2.5-flash-lite', 'gemini-2.5-flash']);
    expect(found[0]).toBe('gemini-2.5-flash');
    expect(found[1]).toBe('gemini-2.5-flash-lite');
  });

  it('hammasi preview bo‘lsa ularni ham qaytaradi', () => {
    // Noiloj holat: bo'sh ro'yxat qaytarish hech narsa bermaydi.
    expect(ranked(['gemini-omni-flash-preview'])).toEqual(['gemini-omni-flash-preview']);
  });

  it('ro‘yxat bo‘sh bo‘lsa bo‘sh qaytaradi', () => {
    expect(ranked([])).toEqual([]);
  });
});
