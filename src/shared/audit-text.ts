/**
 * Amallar tarixini odam tilida yozish.
 *
 * Jurnalda texnik nom saqlanadi (`catalog.saveCategory`) va u shundayligicha
 * qolishi kerak: barqaror, qidirishga qulay, tarjimaga bog'liq emas. Lekin
 * ekranda uni ko'rsatish foydasiz — metod nomi va JSON bo'lakcha hech kimga
 * hech narsa aytmaydi. Shuning uchun ko'rsatishdan oldin shu yerda jumlaga
 * aylantiriladi.
 *
 * Tarjima hech narsani QAYTA hisoblamaydi: nom ham, summa ham jurnalda nima
 * yozilgan bo'lsa, o'sha. Tanib bo'lmagan amal texnik nomi bilan qoladi —
 * yolg'on jumla yozgandan ko'ra shunisi to'g'ri.
 */

import type { AuditEntry, MinorUnits } from './types';

/** Nomi bor yozuvlar: «saqlandi» amali. */
const SAVED: Record<string, string> = {
  'catalog.saveFirm': 'Firma',
  'catalog.saveAccount': 'To‘lov turi',
  'catalog.savePoint': 'Savdo nuqtasi',
  'catalog.saveCategory': 'Kategoriya',
  'payroll.saveEmployee': 'Xodim',
  'debt.save': 'Qarz',
  'payroll.saveDeductionType': 'Ushlab qolish turi',
};

const DELETED: Record<string, string> = {
  'catalog.deleteFirm': 'Firma',
  'catalog.deleteAccount': 'To‘lov turi',
  'catalog.deletePoint': 'Savdo nuqtasi',
  'catalog.deleteCategory': 'Kategoriya',
  'payroll.deleteEmployee': 'Xodim',
  'debt.delete': 'Qarz',
  'payroll.deleteDeductionType': 'Ushlab qolish turi',
};

type Meta = Record<string, unknown>;

/** `details` — JSON satri. Buzilgan bo'lsa e'tiborsiz qoldiriladi. */
function parse(details: string): Meta {
  if (details.trim() === '') return {};
  try {
    const parsed: unknown = JSON.parse(details);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Meta) : {};
  } catch {
    return {};
  }
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** «Kategoriya «Ijara»» yoki nom bo'lmasa shunchaki «Kategoriya». */
function named(noun: string, name: string | null): string {
  return name === null ? noun : `${noun} «${name}»`;
}

export interface AuditTextOptions {
  /** Summani matnga aylantiruvchi — modul valyuta formatini bilmaydi. */
  money?: (minor: MinorUnits) => string;
}

export function describeAudit(entry: AuditEntry, options: AuditTextOptions = {}): string {
  const data = parse(entry.details);
  const name = str(data.name);
  const money = options.money ?? ((minor: MinorUnits): string => String(minor));

  const savedNoun = SAVED[entry.action];
  if (savedNoun) {
    // `id` bo'lsa mavjud yozuv tahrirlangan, bo'lmasa yangisi ochilgan.
    return `${named(savedNoun, name)} ${str(data.id) ? 'o‘zgartirildi' : 'qo‘shildi'}`;
  }

  const deletedNoun = DELETED[entry.action];
  if (deletedNoun) return `${named(deletedNoun, name)} o‘chirildi`;

  switch (entry.action) {
    case 'transaction.delete': {
      const rows = num(data.rows);
      return rows === null || rows <= 1 ? 'Tranzaksiya o‘chirildi' : `Tranzaksiya o‘chirildi (${rows} satr)`;
    }
    case 'import.apply':
      return `Fayldan import: ${entry.entityId === 'payroll' ? 'oylik jadvallari' : 'kirim/chiqim'}`;
    case 'config.save':
      return 'Tashkilot sozlamalari o‘zgartirildi';
    case 'org.rename':
      return name === null ? 'Tashkilot nomi o‘zgartirildi' : `Tashkilot nomi «${name}» ga o‘zgartirildi`;
    case 'fx.setManual': {
      const currency = str(data.currency);
      return currency === null ? 'Valyuta kursi qo‘lda kiritildi' : `${currency} kursi qo‘lda kiritildi`;
    }
    case 'org.invite': {
      const email = str(data.email);
      return email === null ? 'Foydalanuvchi taklif qilindi' : `${email} taklif qilindi`;
    }
    case 'org.cancelInvite':
      return 'Taklif bekor qilindi';
    case 'org.removeMember':
      return 'Foydalanuvchi tashkilotdan chiqarildi';
    case 'org.updateMember':
      return 'Foydalanuvchining roli yoki huquqlari o‘zgartirildi';
    case 'payroll.create':
      return `Oylik jadvali ochildi${str(data.period) ? ` — ${str(data.period)}` : ''}`;
    case 'payroll.delete':
      return 'Oylik jadvali o‘chirildi';
    case 'payroll.setStatus':
      return str(data.status) === 'closed' ? 'Oylik jadvali yopildi' : 'Oylik jadvali qayta ochildi';
    case 'payroll.pay': {
      const amount = num(data.amountMinor);
      return amount === null ? 'Oylik to‘landi' : `Oylik to‘landi — ${money(amount)}`;
    }
    case 'payroll.deletePayment':
      return 'Oylik to‘lovi o‘chirildi';
    case 'debt.pay': {
      const total =
        (num(data.principalMinor) ?? 0) + (num(data.interestMinor) ?? 0) + (num(data.penaltyMinor) ?? 0);
      return total === 0 ? 'Qarz to‘lovi qo‘shildi' : `Qarz to‘lovi — ${money(total)}`;
    }
    case 'debt.deletePayment':
      return 'Qarz to‘lovi o‘chirildi';
    case 'auth.linkTelegram':
      return 'Hisobga Telegram ulandi';
    default:
      // Tanilmagan amal — texnik nomi bilan qoladi.
      return entry.action;
  }
}
