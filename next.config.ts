import type { NextConfig } from 'next';

/**
 * Telegram Login Widget rasmiy skriptni telegram.org dan yuklaydi va
 * oauth.telegram.org dagi iframe'ni chizadi. Shuning uchun CSP faqat
 * Telegram YOQILGAN bo'lsa kengaytiriladi — aks holda qat'iy holicha
 * qoladi va ilova hech qanday tashqi manbaga ruxsat bermaydi.
 *
 * Muhit o'zgaruvchisi qo'shilgandan so'ng qayta deploy qilish kerak:
 * sarlavhalar build paytida hisoblanadi.
 */
const telegram = Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME);

/**
 * `next dev` ning issiq-almashtirish (HMR) mexanizmi kodni `eval` orqali
 * ishga tushiradi. Bunga ruxsat bo'lmasa React gidratsiya qilinmaydi va
 * ishlab chiqish paytida sahifa umuman "jonlanmaydi". Yumshatish FAQAT
 * dev uchun — production build'da `eval` ishlatilmaydi.
 */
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
  'img-src': ["'self'", 'data:', ...(telegram ? ['https://t.me'] : [])],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'frame-src': telegram ? ['https://oauth.telegram.org'] : ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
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
          { key: 'X-Frame-Options', value: 'DENY' },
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
