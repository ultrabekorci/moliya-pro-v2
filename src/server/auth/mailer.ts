/**
 * Email yuborish (Resend).
 *
 * `RESEND_API_KEY` berilmagan bo'lsa xat yuborilmaydi — havola server
 * jurnaliga yoziladi. Shu tufayli ilova email xizmatisiz ham ishlaydi
 * (masalan lokal ishlab chiqishda).
 */

import { headers } from 'next/headers';

interface SendOptions {
  to: string;
  subject: string;
  heading: string;
  body: string;
  actionLabel?: string;
  actionUrl?: string;
  footer?: string;
}

export function emailEnabled(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

/** Ilovaning tashqi manzili. `APP_URL` berilmasa so'rov sarlavhalaridan olinadi. */
export async function appUrl(): Promise<string> {
  const configured = process.env.APP_URL?.replace(/\/+$/, '');
  if (configured) return configured;

  try {
    const list = await headers();
    const host = list.get('x-forwarded-host') ?? list.get('host');
    const proto = list.get('x-forwarded-proto') ?? 'https';
    if (host) return `${proto}://${host}`;
  } catch {
    // So'rov konteksti tashqarisida (skript) chaqirilgan bo'lishi mumkin.
  }
  return 'http://localhost:3000';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function render(options: SendOptions): string {
  const action =
    options.actionUrl && options.actionLabel
      ? `<p style="margin:28px 0"><a href="${escapeHtml(options.actionUrl)}" style="background:#2a78d6;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">${escapeHtml(options.actionLabel)}</a></p>
         <p style="color:#74736e;font-size:13px;word-break:break-all">Tugma ishlamasa, shu havolani brauzerga qo‘ying:<br>${escapeHtml(options.actionUrl)}</p>`
      : '';

  return `<!doctype html><html lang="uz"><body style="margin:0;background:#f4f5f3;padding:32px 16px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #dcdbd5;border-radius:12px;padding:32px;color:#0b0b0b">
<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(options.heading)}</h1>
<p style="margin:0;color:#52514e;line-height:1.6">${escapeHtml(options.body)}</p>
${action}
<hr style="border:0;border-top:1px solid #e2e1dc;margin:28px 0">
<p style="margin:0;color:#74736e;font-size:12px">${escapeHtml(options.footer ?? 'Agar bu xatni siz kutmagan bo‘lsangiz, e’tiborsiz qoldiring.')}</p>
</div></body></html>`;
}

export interface SendResult {
  ok: boolean;
  /** Resend qaytargan HTTP holati — tashxis uchun. */
  status?: number;
  /** Xatoning o'qiladigan sababi. Sozlamalardagi sinov shuni ko'rsatadi. */
  error?: string;
}

/** Resend javobidan tushunarli sabab ajratadi. */
function explain(status: number, body: string): string {
  let message = body;
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === 'object' && 'message' in parsed) {
      message = String((parsed as { message: unknown }).message);
    }
  } catch {
    // Javob JSON bo'lmasa matnning o'zi qoladi.
  }

  if (status === 401 || status === 403) {
    if (/domain/i.test(message)) {
      return `${message} — EMAIL_FROM domeni Resend'da tasdiqlanmagan. resend.com/domains da domenni qo'shing yoki sinov uchun onboarding@resend.dev dan yuboring.`;
    }
    return `${message} — RESEND_API_KEY noto'g'ri yoki bekor qilingan.`;
  }
  if (status === 422) {
    return `${message} — EMAIL_FROM formati noto'g'ri. «Nomi <pochta@domen.uz>» yoki «pochta@domen.uz» bo'lsin.`;
  }
  return message || `Resend ${status} qaytardi`;
}

/**
 * Xat yuboradi. Xatolik ilovani to'xtatmaydi.
 *
 * Sabab ATAYLAB qaytariladi: eng ko'p uchraydigan nosozliklar (domen
 * tasdiqlanmagan, kalit noto'g'ri, `from` boshqa domenda) faqat Resend
 * javobida ko'rinadi — ularni server jurnalidan qidirib o'tirmaslik kerak.
 */
export async function sendEmail(options: SendOptions): Promise<SendResult> {
  if (!emailEnabled()) {
    console.warn(
      `[email o'chirilgan] ${options.to} -> ${options.subject}` +
        (options.actionUrl ? `\n  havola: ${options.actionUrl}` : ''),
    );
    return { ok: false, error: "RESEND_API_KEY yoki EMAIL_FROM o'rnatilmagan" };
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${String(process.env.RESEND_API_KEY).trim()}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        // Ortiqcha bo'shliq qo'shilib qolsa Resend manzilni tanimaydi.
        from: String(process.env.EMAIL_FROM).trim(),
        to: [options.to.trim()],
        subject: options.subject,
        html: render(options),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      console.error('Email yuborilmadi:', response.status, body);
      return { ok: false, status: response.status, error: explain(response.status, body) };
    }
    return { ok: true, status: response.status };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Email yuborilmadi:', message);
    return { ok: false, error: message };
  }
}

// ---------------------------------------------------------------------------
// Tayyor xatlar
// ---------------------------------------------------------------------------

export async function sendVerificationEmail(to: string, token: string): Promise<boolean> {
  const url = `${await appUrl()}/tasdiqlash?token=${encodeURIComponent(token)}`;
  const result = await sendEmail({
    to,
    subject: 'Email manzilingizni tasdiqlang',
    heading: 'Email manzilingizni tasdiqlang',
    body: 'Moliya-Pro hisobingizni faollashtirish uchun quyidagi tugmani bosing. Havola 3 kun amal qiladi.',
    actionLabel: 'Tasdiqlash',
    actionUrl: url,
  });
  return result.ok;
}

export async function sendPasswordResetEmail(to: string, token: string): Promise<boolean> {
  const url = `${await appUrl()}/parolni-tiklash?token=${encodeURIComponent(token)}`;
  const result = await sendEmail({
    to,
    subject: 'Parolni tiklash',
    heading: 'Parolni tiklash',
    body: 'Yangi parol o‘rnatish uchun quyidagi tugmani bosing. Havola 1 soat amal qiladi va faqat bir marta ishlaydi.',
    actionLabel: 'Yangi parol o‘rnatish',
    actionUrl: url,
    footer: 'Agar parolni tiklashni so‘ramagan bo‘lsangiz, bu xatni e’tiborsiz qoldiring — parolingiz o‘zgarmaydi.',
  });
  return result.ok;
}

export async function sendInviteEmail(
  to: string,
  token: string,
  organizationName: string,
  invitedBy: string,
): Promise<boolean> {
  const url = `${await appUrl()}/taklif?token=${encodeURIComponent(token)}`;
  const result = await sendEmail({
    to,
    subject: `«${organizationName}» tashkilotiga taklif`,
    heading: `Sizni «${organizationName}» tashkilotiga taklif qilishdi`,
    body: `${invitedBy} sizni Moliya-Pro tizimidagi «${organizationName}» tashkilotiga qo‘shmoqchi. Qabul qilish uchun tugmani bosing.`,
    actionLabel: 'Taklifni qabul qilish',
    actionUrl: url,
    footer: 'Taklif 7 kun amal qiladi.',
  });
  return result.ok;
}
