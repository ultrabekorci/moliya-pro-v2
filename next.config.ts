import type { NextConfig } from 'next';

/**
 * Telegram Login Widget rasmiy skriptni telegram.org dan yuklaydi va
 * oauth.telegram.org dagi iframe'ni chizadi. Shuning uchun CSP faqat
 * Telegram YOQILGAN bo'lsa kengaytiriladi — aks holda qat'iy holicha
 * qoladi.
 *
 * Muhit o'zgaruvchisi qo'shilgandan so'ng qayta deploy qilish kerak:
 * sarlavhalar build paytida hisoblanadi.
 */
const telegram = Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME);

/**
 * Mini ilova (Telegram ICHIDA ochiladigan versiya).
 *
 * Telegramning telefon va desktop mijozlari sahifani o'z ichki brauzerida
 * ochadi — u yerda joylashtirish cheklovi ta'sir qilmaydi. Telegram Web esa
 * `iframe` ishlatadi, shuning uchun aynan telegram.org sahifalariga
 * joylashtirishga ruxsat beriladi. Boshqa hech qaysi saytga — yo'q.
 *
 * `X-Frame-Options` ro'yxatni tushunmaydi (faqat DENY/SAMEORIGIN), shuning
 * uchun mini ilova yoqilganda u yuborilmaydi va uning o'rnini aniqroq
 * `frame-ancestors` egallaydi.
 */
const miniApp = telegram && process.env.TELEGRAM_MINI_APP !== '0';

const TELEGRAM_FRAME_HOSTS = [
  'https://web.telegram.org',
  'https://webk.telegram.org',
  'https://webz.telegram.org',
];

const dev = process.env.NODE_ENV !== 'production';

const csp = {
  'default-src': ["'self'"],
  'script-src': [
    "'self'",
    "'unsafe-inline'",
    ...(dev ? ["'unsafe-eval'"] : []),
    ...(telegram ? ['https://telegram.org'] : []),
  ],
  'style-src': ["'self'", "'unsafe-inline'"],
  // Avatarlar: widget yo'lida `t.me`, bot yo'lida `api.telegram.org`.
  'img-src': ["'self'", 'data:', 'https://api.telegram.org', ...(telegram ? ['https://t.me'] : [])],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'frame-src': telegram ? ['https://oauth.telegram.org'] : ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': miniApp ? TELEGRAM_FRAME_HOSTS : ["'none'"],
  'base-uri': ["'self'"],
  'object-src': ["'none'"],
};

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Sahifani begona saytga joylash (clickjacking) taqiqlanadi.
          // Mini ilovada bu vazifani `frame-ancestors` bajaradi.
          ...(miniApp ? [] : [{ key: 'X-Frame-Options', value: 'DENY' }]),
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: Object.entries(csp)
              .map(([directive, values]) => `${directive} ${values.join(' ')}`)
              .join('; '),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
