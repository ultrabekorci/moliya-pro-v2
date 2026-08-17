import type { Metadata, Viewport } from 'next';
import { ToastProvider } from '@/components/providers';
import './globals.css';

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
    <html lang="uz" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
