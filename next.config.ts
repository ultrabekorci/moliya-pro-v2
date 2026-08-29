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
  'script-src': ["'self'", "'unsafe-inline'", ...(telegram ? ['https://telegram.org'] : [])],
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
@@ -15,20 +40,10 @@ const nextConfig: NextConfig = {
{ key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
{ key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
{
            // Ilova tashqi skript yuklamaydi, shuning uchun CSP qat'iy bo'lishi mumkin.
key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data:",
              "font-src 'self'",
              "connect-src 'self'",
              "form-action 'self'",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "object-src 'none'",
            ].join('; '),
            value: Object.entries(csp)
              .map(([directive, values]) => `${directive} ${values.join(' ')}`)
              .join('; '),
},
],
},
