import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchFromCbuOnce } from '../src/server/services/fx';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fetchFromCbuOnce', () => {
  it('bir xil valyuta/sana uchun cbu.uz ga faqat BIR marta murojaat qiladi', async () => {
    // Dam olish kuni: so'ralgan sana uchun oldingi kun kursi qaytadi.
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify([{ Ccy: 'USD', Rate: '12500.5', Date: '26.09.2026' }])),
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const first = await fetchFromCbuOnce('2026-09-28', 'USD');
    const second = await fetchFromCbuOnce('2026-09-28', 'USD');

    expect(first).toEqual({ currency: 'USD', rate: 12500.5, effectiveDate: '2026-09-26', source: 'cbu.uz' });
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('javob bermagan urinishni ham eslab qoladi — har so‘rovda kutib o‘tirmaydi', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('timeout');
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await fetchFromCbuOnce('2026-09-27', 'EUR')).toBeNull();
    expect(await fetchFromCbuOnce('2026-09-27', 'EUR')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
