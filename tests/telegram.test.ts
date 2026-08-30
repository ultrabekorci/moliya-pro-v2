import { afterEach, describe, expect, it } from 'vitest';
import { telegramBotUsername } from '../src/server/auth/oauth';
import { startPayload, webhookSecret, webhookSecretMatches } from '../src/server/auth/telegram-bot';

const BOT_TOKEN = '123456:AAExampleTokenForTests';

describe('startPayload', () => {
  it('`/start` yukini ajratadi', () => {
    expect(startPayload('/start abc-DEF_123')).toBe('abc-DEF_123');
    expect(startPayload('  /start abc  ')).toBe('abc');
    // Guruhda bot nomi qo'shib yuboriladi.
    expect(startPayload('/start@MoliyaProBot abc')).toBe('abc');
  });

  it('yuksiz `/start` da null qaytaradi — bu oddiy salomlashuv', () => {
    expect(startPayload('/start')).toBeNull();
    expect(startPayload('/start@MoliyaProBot')).toBeNull();
  });

  it('boshqa xabarni buyruq deb hisoblamaydi', () => {
    expect(startPayload('salom')).toBeNull();
    expect(startPayload('/help')).toBeNull();
    // Ikkinchi so'z bo'lsa — bu yuk emas, boshqa gap.
    expect(startPayload('/start abc def')).toBeNull();
  });
});

describe('webhookSecretMatches', () => {
  afterEach(() => {
    delete process.env.TELEGRAM_BOT_TOKEN;
  });

  it('to‘g‘ri maxfiy so‘zni qabul qiladi', () => {
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
    expect(webhookSecretMatches(webhookSecret())).toBe(true);
  });

  it('noto‘g‘ri, bo‘sh va yo‘q qiymatni rad etadi', () => {
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
    expect(webhookSecretMatches('boshqa')).toBe(false);
    expect(webhookSecretMatches('')).toBe(false);
    expect(webhookSecretMatches(null)).toBe(false);
  });

  it('maxfiy so‘z tokendan kelib chiqadi — token o‘zgarsa u ham o‘zgaradi', () => {
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
    const first = webhookSecret();
    process.env.TELEGRAM_BOT_TOKEN = '999999:BBDifferentToken';
    expect(webhookSecret()).not.toBe(first);
    expect(webhookSecretMatches(first)).toBe(false);
  });
});

describe('telegramBotUsername', () => {
  const original = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;

  afterEach(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;
    else process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME = original;
  });

  const cases: Array<[string, string]> = [
    ['moliyapro_bot', 'moliyapro_bot'],
    ['@moliyapro_bot', 'moliyapro_bot'],
    ['  moliyapro_bot  ', 'moliyapro_bot'],
    ['t.me/moliyapro_bot', 'moliyapro_bot'],
    ['https://t.me/moliyapro_bot', 'moliyapro_bot'],
    ['https://telegram.me/moliyapro_bot', 'moliyapro_bot'],
    ['https://t.me/moliyapro_bot/', 'moliyapro_bot'],
    ['https://t.me/moliyapro_bot?start=1', 'moliyapro_bot'],
  ];

  for (const [raw, expected] of cases) {
    it(`«${raw}» dan sof nomni ajratadi`, () => {
      process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME = raw;
      expect(telegramBotUsername()).toBe(expected);
    });
  }

  it('bo‘sh yoki berilmagan qiymatda null qaytaradi', () => {
    delete process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;
    expect(telegramBotUsername()).toBeNull();
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME = '   ';
    expect(telegramBotUsername()).toBeNull();
  });

  it('nomga o‘xshamagan qiymatni qabul qilmaydi', () => {
    for (const bad of ['bot', 'yomon nom', 'https://example.com/', 'ju$dabegona']) {
      process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME = bad;
      expect(telegramBotUsername()).toBeNull();
    }
  });
});
