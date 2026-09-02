import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { miniAppEnabled, verifyInitData } from '../src/server/auth/telegram-webapp';

const BOT_TOKEN = '123456:AAExampleTokenForTests';

/** Telegram `initData` ni qanday imzolasa, xuddi shunday imzolaydi. */
function sign(fields: Record<string, string>, token = BOT_TOKEN): string {
  const checkString = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join('\n');

  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(checkString).digest('hex');

  const params = new URLSearchParams(fields);
  params.set('hash', hash);
  return params.toString();
}

function freshFields(): Record<string, string> {
  return {
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: JSON.stringify({
      id: 987654321,
      first_name: 'Ali',
      last_name: 'Valiyev',
      username: 'alivaliyev',
      photo_url: 'https://t.me/i/userpic/320/alivaliyev.jpg',
    }),
  };
}

describe('verifyInitData', () => {
  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  });

  afterEach(() => {
    delete process.env.TELEGRAM_BOT_TOKEN;
  });

  it('to‘g‘ri imzolangan `initData` dan profil yasaydi', () => {
    const { profile, startParam } = verifyInitData(sign(freshFields()));
    expect(profile.provider).toBe('telegram');
    // Hisob aynan shu Telegram ID ga bog'lanadi — bot odamni shundan taniydi.
    expect(profile.providerAccountId).toBe('987654321');
    expect(profile.displayName).toBe('Ali Valiyev');
    expect(profile.avatarUrl).toBe('https://t.me/i/userpic/320/alivaliyev.jpg');
    expect(profile.email).toBeNull();
    expect(profile.emailVerified).toBe(false);
    expect(startParam).toBeNull();
  });

  it('`start_param` ni ajratib beradi — taklif havolasi shu yerda keladi', () => {
    const initData = sign({ ...freshFields(), start_param: 'taklif-tokeni' });
    expect(verifyInitData(initData).startParam).toBe('taklif-tokeni');
  });

  /**
   * Telegram mijozlarining turli versiyalari tekshiruv qatorini bir xil
   * yig'maydi: `signature` unda bo'lishi ham, bo'lmasligi ham mumkin, qiymat
   * esa ochilgan yoki kelgan holicha olinishi mumkin. Ularning har biri —
   * o'sha bot tokeni bilan qo'yilgan imzo, shuning uchun qabul qilinadi.
   */
  it('`signature` ham qatorga kirgan holda imzolanganini qabul qiladi', () => {
    const fields: Record<string, string> = { ...freshFields(), signature: 'uchinchi-tomon-imzosi' };
    const checkString = Object.keys(fields)
      .sort()
      .map((key) => `${key}=${fields[key]}`)
      .join('\n');

    const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const params = new URLSearchParams(fields);
    params.set('hash', createHmac('sha256', secret).update(checkString).digest('hex'));

    expect(verifyInitData(params.toString()).profile.providerAccountId).toBe('987654321');
  });

  it('qiymatlar kelgan (ochilmagan) holicha imzolanganini ham qabul qiladi', () => {
    const user = JSON.stringify({ id: 987654321, first_name: 'Ali' });
    const authDate = String(Math.floor(Date.now() / 1000));
    const encoded = encodeURIComponent(user);

    const checkString = `auth_date=${authDate}\nuser=${encoded}`;
    const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const hash = createHmac('sha256', secret).update(checkString).digest('hex');

    const initData = `auth_date=${authDate}&user=${encoded}&hash=${hash}`;
    expect(verifyInitData(initData).profile.providerAccountId).toBe('987654321');
  });

  it('imzo tekshiruvida `signature` maydoni hisobga olinmaydi', () => {
    // Telegram uchinchi tomon uchun qo'shadigan imzo — u `hash` ga kirmaydi,
    // ya'ni bor-yo'qligi tekshiruvni buzmasligi kerak.
    const signed = `${sign(freshFields())}&signature=uchinchi-tomon-imzosi`;
    expect(verifyInitData(signed).profile.providerAccountId).toBe('987654321');
  });

  it('imzodan keyin o‘zgartirilgan ma’lumotni rad etadi', () => {
    const signed = sign(freshFields());
    const tampered = signed.replace('987654321', '111111111');
    expect(() => verifyInitData(tampered)).toThrowError(/imzosi tasdiqlanmadi/);
  });

  it('boshqa bot tokeni bilan imzolanganini rad etadi', () => {
    const signed = sign(freshFields(), '999999:BBDifferentToken');
    expect(() => verifyInitData(signed)).toThrowError(/imzosi tasdiqlanmadi/);
  });

  it('Login Widget qoidasi bilan imzolanganini qabul qilmaydi', () => {
    // Widget kaliti — `SHA256(token)`, mini ilovaniki esa
    // `HMAC(«WebAppData», token)`. Ikkisi almashib ketmasligi kerak.
    const fields = freshFields();
    const checkString = Object.keys(fields)
      .sort()
      .map((key) => `${key}=${fields[key]}`)
      .join('\n');
    const widgetSecret = createHmac('sha256', BOT_TOKEN).update('WebAppData').digest();
    const params = new URLSearchParams(fields);
    params.set('hash', createHmac('sha256', widgetSecret).update(checkString).digest('hex'));

    expect(() => verifyInitData(params.toString())).toThrowError(/imzosi tasdiqlanmadi/);
  });

  it('imzosiz, bo‘sh va satr bo‘lmagan qiymatni rad etadi', () => {
    const params = new URLSearchParams(freshFields());
    expect(() => verifyInitData(params.toString())).toThrowError(/to‘liq emas/);
    expect(() => verifyInitData('')).toThrowError(/bo‘sh/);
    expect(() => verifyInitData(null)).toThrowError(/bo‘sh/);
  });

  it('eskirgan `initData` ni (24 soatdan oshgan) qabul qilmaydi', () => {
    const old = { ...freshFields(), auth_date: String(Math.floor(Date.now() / 1000) - 90_000) };
    expect(() => verifyInitData(sign(old))).toThrowError(/eskirdi/);
  });

  it('foydalanuvchisiz ochilganda (kanal nomidan) kirishga yo‘l qo‘ymaydi', () => {
    const withoutUser = freshFields();
    delete withoutUser.user;
    expect(() => verifyInitData(sign(withoutUser))).toThrowError(/foydalanuvchi yo‘q/);
  });

  it('ismsiz hisob uchun username, u ham bo‘lmasa id dan nom yasaydi', () => {
    const named = sign({ ...freshFields(), user: JSON.stringify({ id: 55, username: 'nomsiz' }) });
    expect(verifyInitData(named).profile.displayName).toBe('nomsiz');

    const bare = sign({ ...freshFields(), user: JSON.stringify({ id: 55 }) });
    expect(verifyInitData(bare).profile.displayName).toBe('Telegram 55');
  });

  it('bot tokeni sozlanmagan bo‘lsa umuman ishlamaydi', () => {
    const signed = sign(freshFields());
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(() => verifyInitData(signed)).toThrowError(/sozlanmagan/);
  });

  /**
   * Token panelga nusxalanganda oxirida qator tashlash qolib ketishi juda
   * oson. Bunda Bot API ishlayveradi (manzil tahlilchisi bunday belgini
   * tashlab yuboradi), imzo esa kalit sifatida satrning o'zini oladi —
   * ya'ni bot xabar yozadi-yu, kirish «imzo tasdiqlanmadi» deb yiqiladi.
   */
  it('token chetidagi ortiqcha bo‘sh joyga qaramay ishlaydi', () => {
    const signed = sign(freshFields());
    for (const dirty of [`${BOT_TOKEN}\n`, ` ${BOT_TOKEN}`, `  ${BOT_TOKEN}\r\n`]) {
      process.env.TELEGRAM_BOT_TOKEN = dirty;
      expect(verifyInitData(signed).profile.providerAccountId).toBe('987654321');
    }
  });
});

describe('miniAppEnabled', () => {
  const originalUsername = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;

  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME = 'moliyapro_bot';
  });

  afterEach(() => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_MINI_APP;
    if (originalUsername === undefined) delete process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;
    else process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME = originalUsername;
  });

  it('Telegram sozlangan bo‘lsa o‘zi yoqiladi', () => {
    expect(miniAppEnabled()).toBe(true);
  });

  it('`TELEGRAM_MINI_APP=0` bilan o‘chadi', () => {
    process.env.TELEGRAM_MINI_APP = '0';
    expect(miniAppEnabled()).toBe(false);
  });

  it('Telegram umuman sozlanmagan bo‘lsa yoqilmaydi', () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(miniAppEnabled()).toBe(false);
  });
});
