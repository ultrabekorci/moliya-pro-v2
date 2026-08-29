import { describe, expect, it } from 'vitest';
import { preferred } from '../src/server/services/ai';

describe('preferred', () => {
  it('flash modelini afzal ko‘radi — arzon va tez', () => {
    expect(preferred(['gemini-2.5-pro', 'gemini-2.5-flash'])).toBe('gemini-2.5-flash');
  });

  it('bir xil turdagilardan yangirog‘ini oladi', () => {
    expect(preferred(['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-1.5-flash'])).toBe('gemini-2.5-flash');
  });

  it('flash bo‘lmasa ham nom qaytaradi', () => {
    expect(preferred(['gemini-2.5-pro'])).toBe('gemini-2.5-pro');
  });

  it('ro‘yxat bo‘sh bo‘lsa null', () => {
    expect(preferred([])).toBeNull();
  });
});
