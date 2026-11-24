'use client';

/**
 * Telegram mini ilovasi — ilova Telegram ichida ochilganda.
 *
 * Ikki qism:
 *  - `TelegramMiniApp` — qobiq: Telegram bilan kelishuv (`ready`, `expand`),
 *    mavzu, xavfsiz maydon va «orqaga» tugmasi. Ildiz `layout` da turadi.
 *  - `TelegramMiniAppGate` — kirish: Telegram ichida parol ham, Google ham
 *    so'ralmaydi. Telegram bergan imzolangan `initData` serverga yuboriladi,
 *    server undan Telegram ID ni oladi va o'sha hisobga kiritadi.
 *
 * Telegramdan tashqarida ikkalasi ham hech narsa qilmaydi: birinchisi jim
 * turadi, ikkinchisi odatdagi kirish formasini ko'rsatadi.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { call, errorMessage } from '@/lib/api';
import { isTelegramLaunch, loadTelegramWebApp, startParam } from '@/lib/telegram';
import type { TelegramWebApp } from '@/lib/telegram';
import { Button, FormError, Spinner } from '@/components/ui';

/** Serverda `useLayoutEffect` ogohlantirish beradi — u yerda `useEffect`. */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const THEME_KEY = 'moliya.theme';

/** Odam mavzuni O'ZI tanlaganmi — tanlagan bo'lsa Telegramniki ustun emas. */
function storedTheme(): string | null {
  try {
    return window.localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

function cssColor(name: string): string | null {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value : null;
}

/**
 * Qobiqni Telegramga moslaydi.
 *
 * `data-tg-app` belgisi `html` ga qo'yiladi — uslublar shunga tayanadi
 * (`globals.css`). Xavfsiz maydon (telefon «peshonasi» va pastki chizig'i)
 * CSS o'zgaruvchilarga yoziladi.
 */
export function TelegramMiniApp() {
  const router = useRouter();

  useEffect(() => {
    if (!isTelegramLaunch()) return;

    let webApp: TelegramWebApp | null = null;
    let stopped = false;

    const applyTheme = (app: TelegramWebApp): void => {
      if (storedTheme() === 'light' || storedTheme() === 'dark') return;
      if (app.colorScheme === 'light' || app.colorScheme === 'dark') {
        document.documentElement.dataset.theme = app.colorScheme;
      }
    };

    const applyChrome = (app: TelegramWebApp): void => {
      const background = cssColor('--surface-0');
      if (background) {
        app.setBackgroundColor?.(background);
        app.setHeaderColor?.(background);
      }

      const inset = app.contentSafeAreaInset ?? app.safeAreaInset;
      const style = document.documentElement.style;
      style.setProperty('--tg-inset-top', `${inset?.top ?? 0}px`);
      style.setProperty('--tg-inset-bottom', `${app.safeAreaInset?.bottom ?? 0}px`);
    };

    const back = (): void => router.back();

    void loadTelegramWebApp().then((app) => {
      if (!app || stopped) return;
      webApp = app;

      document.documentElement.dataset.tgApp = '1';
      app.ready();
      app.expand();
      // Vertikal «sudrash» ilovani yopib yubormasin — ro'yxatlarni aylantirish
      // ko'p bo'ladigan ilovada bu eng bezovta qiladigan narsa.
      app.disableVerticalSwipes?.();

      applyTheme(app);
      applyChrome(app);

      app.onEvent?.('themeChanged', () => applyTheme(app));
      app.onEvent?.('safeAreaChanged', () => applyChrome(app));
      app.onEvent?.('contentSafeAreaChanged', () => applyChrome(app));

      // Telegramning o'z «orqaga» tugmasi brauzer tarixi bilan ishlaydi.
      app.BackButton?.onClick(back);
      app.BackButton?.show();
    });

    return () => {
      stopped = true;
      webApp?.BackButton?.offClick(back);
    };
  }, [router]);

  return null;
}

type Phase = 'web' | 'signing-in' | 'failed';

/**
 * Kirish sahifalarining Telegram ichidagi ko'rinishi.
 *
 * Telegramdan tashqarida — odatdagi forma (`children`). Telegram ichida esa
 * hech narsa so'ralmaydi: `initData` serverga yuboriladi va sessiya ochiladi.
 * Biror sabab bilan bo'lmasa — xato ko'rsatiladi va odatdagi formaga
 * o'tish taklif qilinadi (parol bilan kirish har doim qoladi).
 */
export function TelegramMiniAppGate({
  inviteToken = null,
  enabled = true,
  children,
}: {
  inviteToken?: string | null;
  /** Server tomonda mini ilova yoqilganmi (`auth.options`). */
  enabled?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('web');
  const [error, setError] = useState('');
  const attempted = useRef(false);

  // Birinchi chizishdayoq hal qilinadi — Telegram ichida kirish formasi
  // ko'rinib, keyin almashib ketmaydi.
  useIsomorphicLayoutEffect(() => {
    if (enabled && isTelegramLaunch()) setPhase('signing-in');
  }, [enabled]);

  const signIn = useCallback(async () => {
    setError('');
    setPhase('signing-in');

    const app = await loadTelegramWebApp();
    if (!app || !app.initData) {
      setError('Telegram ma’lumotini o‘qib bo‘lmadi. Ilovani qaytadan oching.');
      setPhase('failed');
      return;
    }

    try {
      const session = await call('auth.telegramWebApp', {
        initData: app.initData,
        inviteToken: inviteToken ?? startParam(app),
      });
      router.replace(session.organization ? '/transactions' : '/organization/setup');
      router.refresh();
    } catch (cause) {
      setError(errorMessage(cause));
      setPhase('failed');
    }
  }, [inviteToken, router]);

  useEffect(() => {
    if (phase !== 'signing-in' || attempted.current) return;
    attempted.current = true;
    void signIn();
  }, [phase, signIn]);

  if (phase === 'web') return <>{children}</>;

  if (phase === 'signing-in') {
    return (
      <div className="tg-gate">
        <Spinner variant="spin" label="Telegram hisobingiz orqali kirilmoqda…" />
      </div>
    );
  }

  return (
    <div className="tg-gate">
      <FormError message={error} />
      <Button variant="primary" block onClick={() => void signIn()}>
        Qaytadan urinish
      </Button>
      <button type="button" className="tg-gate__swap" onClick={() => setPhase('web')}>
        Boshqa usul bilan kirish
      </button>
    </div>
  );
}
