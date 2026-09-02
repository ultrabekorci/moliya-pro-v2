import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { telegramBotUsername, verifyTelegramPayload } from '../src/server/auth/oauth';
import type { TelegramPayload } from '../src/server/auth/oauth';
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

/** Telegram qanday imzolasa, xuddi shunday imzolaydi. */
function sign(payload: Omit<TelegramPayload, 'hash'>): TelegramPayload {
  const checkString = Object.keys(payload)
    .filter((key) => payload[key as keyof typeof payload] !== undefined)
    .sort()
    .map((key) => `${key}=${String(payload[key as keyof typeof payload])}`)
    .join('\n');

  const secret = createHash('sha256').update(BOT_TOKEN).digest();
  return { ...payload, hash: createHmac('sha256', secret).update(checkString).digest('hex') };
}

function freshPayload(): Omit<TelegramPayload, 'hash'> {
  return {
    id: '987654321',
    first_name: 'Ali',
    last_name: 'Valiyev',
    username: 'alivaliyev',
    photo_url: 'https://t.me/i/userpic/320/alivaliyev.jpg',
    auth_date: String(Math.floor(Date.now() / 1000)),
  };
}

describe('verifyTelegramPayload', () => {
  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  });

  afterEach(() => {
    delete process.env.TELEGRAM_BOT_TOKEN;
  });

  it('to‘g‘ri imzolangan javobni qabul qiladi', () => {
    const profile = verifyTelegramPayload(sign(freshPayload()));
    expect(profile.provider).toBe('telegram');
    expect(profile.providerAccountId).toBe('987654321');
    expect(profile.displayName).toBe('Ali Valiyev');
    // Telegram email bermaydi — hisob email'siz ochiladi.
    expect(profile.email).toBeNull();
    expect(profile.emailVerified).toBe(false);
  });

  it('imzosi buzilgan javobni rad etadi', () => {
    const signed = sign(freshPayload());
    // Bitta maydonni imzodan keyin o'zgartiramiz.
    expect(() => verifyTelegramPayload({ ...signed, id: '111' })).toThrowError(/imzosi tasdiqlanmadi/);
  });

  it('imzosiz javobni rad etadi', () => {
    const { ...unsigned } = freshPayload();
    expect(() => verifyTelegramPayload(unsigned)).toThrowError(/to‘liq emas/);
  });

  it('boshqa bot tokeni bilan imzolangan javobni rad etadi', () => {
    const signed = sign(freshPayload());
    process.env.TELEGRAM_BOT_TOKEN = '999999:BBDifferentToken';
    expect(() => verifyTelegramPayload(signed)).toThrowError(/imzosi tasdiqlanmadi/);
  });

  it('eski javobni (24 soatdan oshgan) qayta ishlatishga yo‘l qo‘ymaydi', () => {
    const old = { ...freshPayload(), auth_date: String(Math.floor(Date.now() / 1000) - 90_000) };
    expect(() => verifyTelegramPayload(sign(old))).toThrowError(/muddati o‘tgan/);
  });

  it('bot tokeni sozlanmagan bo‘lsa umuman ishlamaydi', () => {
    const signed = sign(freshPayload());
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(() => verifyTelegramPayload(signed)).toThrowError(/sozlanmagan/);
  });

  it('token chetidagi ortiqcha bo‘sh joyga qaramay ishlaydi', () => {
    // Bot API bunday tokenni qabul qilaveradi, imzo esa yiqiladi — shuning
    // uchun token ishlatilishidan oldin tozalanadi.
    const signed = sign(freshPayload());
    process.env.TELEGRAM_BOT_TOKEN = `${BOT_TOKEN}\n`;
    expect(verifyTelegramPayload(signed).providerAccountId).toBe('987654321');
  });

  it('ismsiz hisob uchun username yoki id dan nom yasaydi', () => {
    const payload = { id: '55', username: 'nomsiz', auth_date: String(Math.floor(Date.now() / 1000)) };
    expect(verifyTelegramPayload(sign(payload)).displayName).toBe('nomsiz');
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
