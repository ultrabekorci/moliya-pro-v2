/**
 * Telegram mini ilovasi bilan ishlash (faqat brauzer tomoni).
 *
 * Telegramning `telegram-web-app.js` skripti FAQAT ilova Telegram ichida
 * ochilganda yuklanadi — oddiy saytga kirgan odam uchun bitta ham qo'shimcha
 * so'rov ketmaydi.
 *
 * Telegram ichida ochilganini skriptsiz ham bilsa bo'ladi: mijoz sahifa
 * manzilining `#` qismiga `tgWebAppData` ni qo'yadi (skriptning o'zi ham
 * aynan shuni o'qiydi), ichki brauzerlarda esa `TelegramWebviewProxy`
 * ko'rinadi. Shu sababli «Telegramdamizmi» degan savolga birinchi chizishdayoq
 * javob bor — kirish oynasi bir lahza chaqnab ketmaydi.
 */

export interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: { start_param?: string };
  colorScheme?: 'light' | 'dark';
  themeParams?: { bg_color?: string; secondary_bg_color?: string };
  platform?: string;
  version?: string;
  isExpanded?: boolean;
  safeAreaInset?: { top: number; bottom: number; left: number; right: number };
  contentSafeAreaInset?: { top: number; bottom: number; left: number; right: number };
  BackButton?: {
    show: () => void;
    hide: () => void;
    onClick: (handler: () => void) => void;
    offClick: (handler: () => void) => void;
  };
  ready: () => void;
  expand: () => void;
  close: () => void;
  disableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  onEvent?: (event: string, handler: () => void) => void;
  offEvent?: (event: string, handler: () => void) => void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
    TelegramWebviewProxy?: unknown;
  }
}

const SDK_SRC = 'https://telegram.org/js/telegram-web-app.js?58';

/**
 * Sahifa Telegram ichida ochilganmi. Skript yuklanishini kutmaydi.
 *
 * `#tgWebAppData` faqat BIRINCHI sahifada bo'ladi — keyingi o'tishlarda
 * manzil almashadi. Shuning uchun skriptning o'zi saqlaydigan qiymat ham
 * tekshiriladi: Telegram Web'da (`iframe`) boshqa belgi qolmaydi.
 */
export function isTelegramLaunch(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.Telegram?.WebApp?.initData) return true;
  if (window.TelegramWebviewProxy !== undefined) return true;
  if (window.location.hash.includes('tgWebApp')) return true;

  try {
    return window.sessionStorage.getItem('__telegram__initParams') !== null;
  } catch {
    // `sessionStorage` bloklangan bo'lishi mumkin.
    return false;
  }
}

let loading: Promise<TelegramWebApp | null> | null = null;

/** Telegram skriptini bir marta yuklaydi va `WebApp` ni qaytaradi. */
export function loadTelegramWebApp(): Promise<TelegramWebApp | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.Telegram?.WebApp) return Promise.resolve(window.Telegram.WebApp);
  if (loading) return loading;

  loading = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = SDK_SRC;
    script.async = true;
    script.onload = () => resolve(window.Telegram?.WebApp ?? null);
    script.onerror = () => {
      // Skript yuklanmasa mini ilova rejimi shunchaki yoqilmaydi — sayt
      // odatdagidek ishlaydi.
      loading = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });

  return loading;
}

/**
 * Ilova ichidagi «boshlang'ich qiymat» — taklif tokeni.
 *
 * Ikki yo'l bilan kelishi mumkin: menyu/tugma manzilidagi `?start=` yoki
 * `t.me/bot/app?startapp=…` havolasidagi `start_param`.
 */
export function startParam(webApp: TelegramWebApp | null): string | null {
  if (typeof window !== 'undefined') {
    const fromUrl = new URLSearchParams(window.location.search).get('start');
    if (fromUrl) return fromUrl;
  }
  return webApp?.initDataUnsafe?.start_param ?? null;
}
