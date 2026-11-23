import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { ToastProvider } from '@/components/providers';
import { TelegramMiniApp } from '@/components/telegram-mini-app';
import './globals.css';
import './telegram.css';

/** Shrift build paytida yuklab olinib, saytning o'zidan beriladi (CSP: font-src 'self'). */
const inter = Inter({ subsets: ['latin', 'latin-ext', 'cyrillic'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'Moliya-Pro',
  description: 'Kichik va o‘rta biznes uchun moliyaviy boshqaruv tizimi',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
};

/**
 * Mavzu sahifa chizilishidan OLDIN qo'llanadi — aks holda qorong'i rejimda
 * bir lahza oq ekran "chaqnab" ketadi.
 */
const THEME_SCRIPT = `
try {
  var t = localStorage.getItem('moliya.theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (e) {}
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uz" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {/* Telegramdan tashqarida hech narsa qilmaydi — bitta so'rov ham
            ketmaydi. Telegram ichida esa qobiqni moslaydi. */}
        <TelegramMiniApp />
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
