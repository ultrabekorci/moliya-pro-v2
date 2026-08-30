import type { NextConfig } from 'next';

/**
 * Telegram bilan kirish bot havolasi orqali ishlaydi (sahifa telegram.org
 * dan skript ham yuklamaydi, iframe ham chizmaydi). Shuning uchun CSP hech
 * qanday tashqi manbaga ruxsat bermaydi.
 */

const dev = process.env.NODE_ENV !== 'production';

const csp = {
  'default-src': ["'self'"],
  'script-src': [
    "'self'",
    "'unsafe-inline'",
    ...(dev ? ["'unsafe-eval'"] : []),
  ],
  'style-src': ["'self'", "'unsafe-inline'"],
  // Telegram avatarlari `api.telegram.org` dan keladi.
  'img-src': ["'self'", 'data:', 'https://api.telegram.org'],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'frame-src': ["'none'"],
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
