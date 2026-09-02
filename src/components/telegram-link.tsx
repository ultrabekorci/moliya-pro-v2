'use client';

/**
 * «Telegramni ulash» — mavjud hisobga Telegram ID sini bog'lash.
 *
 * Bu Telegram ichidagi mini ilova bilan bitta zanjirning ikkinchi halqasi:
 * saytda Google yoki parol bilan yurgan odam shu tugmani bir marta bossa,
 * bot uni o'sha hisob sifatida taniydigan bo'ladi. Bog'lanmasa, Telegram
 * ichida ochilgan ilova unga ALOHIDA hisob yasab yuboradi.
 *
 * Oqim kirishdagi bot yo'li bilan bir xil: sayt qisqa umrli havola beradi,
 * odam botni o'zi ochib tasdiqlaydi, sahifa esa holatni so'rab turadi.
 * Farqi — yakunda sessiya emas, hisobga qo'shimcha kirish usuli paydo
 * bo'ladi.
 */

import { useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { Button, FormError } from '@/components/ui';
import type { TelegramLoginStart } from '@/shared/api';

export function TelegramLinkCard({ onLinked }: { onLinked: () => void | Promise<void> }) {
  const [available, setAvailable] = useState(false);
  const [started, setStarted] = useState<TelegramLoginStart | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Telegram umuman sozlanmagan bo'lsa tugma ko'rinmaydi.
  useEffect(() => {
    let stopped = false;
    void call('auth.options', {})
      .then((options) => {
        if (!stopped) setAvailable(options.telegram);
      })
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, []);

  // Kutish davri: har 2 soniyada holat so'raladi.
  useEffect(() => {
    if (!started) return;
    let stopped = false;

    const timer = setInterval(() => {
      void (async () => {
        try {
          const status = await call('auth.telegramLink', {
            linkCode: started.linkCode,
            pollKey: started.pollKey,
          });
          if (stopped) return;
          if (status.status === 'expired') {
            setStarted(null);
            setError('Havolaning muddati o‘tdi — qaytadan urinib ko‘ring');
          } else if (status.status === 'ok') {
            stopped = true;
            clearInterval(timer);
            setStarted(null);
            await onLinked();
          }
        } catch (cause) {
          if (stopped) return;
          // Boshqa hisobga bog'langan Telegram — bu takrorlanadigan xato,
          // kutishdan foyda yo'q.
          stopped = true;
          clearInterval(timer);
          setStarted(null);
          setError(errorMessage(cause));
        }
      })();
    }, 2000);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [started, onLinked]);

  if (!available) return null;

  const begin = async (): Promise<void> => {
    setBusy(true);
    setError('');
    // Oyna bosish paytida ochiladi: `await` dan keyin ochilsa brauzer to'sadi.
    const popup = window.open('', '_blank');
    try {
      const result = await call('auth.telegramStart', {});
      if (popup) popup.location.href = result.url;
      setStarted(result);
    } catch (cause) {
      popup?.close();
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  if (started) {
    return (
      <div className="auth__tg" role="status">
        <p className="auth__tg-text">Botdagi kod shu bo‘lsa — tasdiqlang:</p>
        <strong className="auth__tg-code">{started.confirmCode}</strong>
        <p className="auth__tg-links">
          <a href={started.url} target="_blank" rel="noreferrer">
            Telegramni ochish
          </a>
          <button type="button" className="auth__tg-cancel" onClick={() => setStarted(null)}>
            Bekor qilish
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className="tg-link">
      <p className="field__hint">
        Telegramni ulasangiz, ilovani bot ichida ham shu hisob bilan ochasiz — u sizni Telegram ID orqali
        taniydi.
      </p>
      <Button size="small" busy={busy} onClick={() => void begin()}>
        Telegramni ulash
      </Button>
      {error ? <FormError message={error} /> : null}
    </div>
  );
}
