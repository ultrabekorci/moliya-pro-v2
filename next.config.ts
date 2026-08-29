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

const csp = {
  'default-src': ["'self'"],
  'script-src': ["'self'", "'unsafe-inline'", ...(telegram ? ['https://telegram.org', 'https://oauth.telegram.org'] : [])],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', ...(telegram ? ['https://t.me', 'https://telegram.org'] : [])],
  'font-src': ["'self'"],
  'connect-src': ["'self'", ...(telegram ? ['https://telegram.org', 'https://oauth.telegram.org'] : [])],
  'frame-src': telegram ? ['https://oauth.telegram.org', 'https://telegram.org'] : ["'none'"],
  'form-action': ["'self'", ...(telegram ? ['https://oauth.telegram.org'] : [])],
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
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'origin-when-cross-origin' },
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
