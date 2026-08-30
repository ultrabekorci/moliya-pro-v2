/**
 * Qarz hisob-kitobi — sof funksiyalar.
 *
 * Bank krediti ham, odamdan olingan pul ham, birovga berilgan qarz ham
 * bitta shakl bilan hisoblanadi. Kodda hech qanday bank yoki odam nomi
 * yo'q: qarshi tomon oddiy matn va kesimlar o'sha matndan yig'iladi.
 *
 * Ikki qoida:
 *  - Qoldiq SAQLANMAYDI, hisoblanadi. Aks holda ikki joyda ikki xil raqam
 *    paydo bo'lardi va qaysi biri to'g'ri ekanini bilib bo'lmasdi.
 *  - Har xil valyutadagi qarz bitta songa qo'shilmaydi. Sof holat ham
 *    valyuta bo'yicha alohida chiqadi.
 */

import { addMonths, compareIsoDate, daysBetween } from './dates';
import type {
  Debt,
  DebtGroup,
  DebtPayment,
  DebtPosition,
  DebtSummary,
  DebtTotals,
  DebtView,
  IsoDate,
  MinorUnits,
} from './types';

/** Qaytarish sanasi: aniq berilgan bo'lsa o'sha, aks holda muddatdan. */
export function dueDateOf(debt: Pick<Debt, 'dueDate' | 'startDate' | 'termMonths'>): IsoDate | null {
  if (debt.dueDate) return debt.dueDate;
  return debt.termMonths > 0 ? addMonths(debt.startDate, debt.termMonths) : null;
}

export function debtTotals(
  debt: Pick<Debt, 'principalMinor' | 'termMonths' | 'startDate' | 'dueDate'>,
  payments: readonly DebtPayment[],
  today: IsoDate,
): DebtTotals {
  let paidPrincipalMinor = 0;
  let paidInterestMinor = 0;
  let paidPenaltyMinor = 0;
  let lastPaymentDate: IsoDate | null = null;

  for (const payment of payments) {
    paidPrincipalMinor += payment.principalMinor;
    paidInterestMinor += payment.interestMinor;
    paidPenaltyMinor += payment.penaltyMinor;

    // «Oxirgi to'lov» — puli o'tgan sana, bo'sh reja qatori emas.
    const moved = payment.principalMinor !== 0 || payment.interestMinor !== 0 || payment.penaltyMinor !== 0;
    if (moved && (lastPaymentDate === null || compareIsoDate(payment.date, lastPaymentDate) > 0)) {
      lastPaymentDate = payment.date;
    }
  }

  // Ortiqcha to'lov bo'lsa ham qoldiq manfiy bo'lmaydi.
  const remainingPrincipalMinor = Math.max(0, debt.principalMinor - paidPrincipalMinor);
  const due = dueDateOf(debt);

  return {
    paidPrincipalMinor,
    paidInterestMinor,
    paidPenaltyMinor,
    paidTotalMinor: paidPrincipalMinor + paidInterestMinor + paidPenaltyMinor,
    remainingPrincipalMinor,
    progressPercent:
      debt.principalMinor > 0 ? Math.min(100, (paidPrincipalMinor / debt.principalMinor) * 100) : null,
    // `daysBetween` ikkala chekkani sanaydi; bizga farq kerak, shuning uchun
    // bittasi ayiriladi: muddat bugun bo'lsa 0, ertaga bo'lsa 1.
    daysLeft: due === null ? null : daysBetween(today, due) - 1,
    // Muddati o'tgani faqat qoldiq qolganda muhim — to'langan qarz kech emas.
    overdue: due !== null && remainingPrincipalMinor > 0 && compareIsoDate(due, today) < 0,
    lastPaymentDate,
  };
}

function emptyGroup(key: string, debt: DebtView): DebtGroup {
  return {
    key,
    direction: debt.direction,
    currency: debt.currency,
    count: 0,
    principalMinor: 0,
    paidPrincipalMinor: 0,
    paidInterestMinor: 0,
    paidPenaltyMinor: 0,
    remainingPrincipalMinor: 0,
  };
}

function add(group: DebtGroup, debt: DebtView): void {
  group.count += 1;
  group.principalMinor += debt.principalMinor;
  group.paidPrincipalMinor += debt.totals.paidPrincipalMinor;
  group.paidInterestMinor += debt.totals.paidInterestMinor;
  group.paidPenaltyMinor += debt.totals.paidPenaltyMinor;
  group.remainingPrincipalMinor += debt.totals.remainingPrincipalMinor;
}

/**
 * Kesimlar va sof holat.
 *
 * Qarshi tomon guruhida yo'nalish ham kalitning bir qismi: bitta odam
 * ikkala tomonda bo'lishi mumkin (unga ham qarzdormiz, u ham qarzdor) va
 * ularni qo'shib yuborish xato bo'lardi. Lekin ikkisi yonma-yon turgani
 * uchun o'zaro hisoblash mumkinligi ko'rinib qoladi.
 */
export function summarizeDebts(debts: readonly DebtView[]): Omit<DebtSummary, 'debts'> {
  const byCounterparty = new Map<string, DebtGroup>();
  const positions = new Map<string, DebtPosition>();

  for (const debt of debts) {
    const name = debt.counterparty.trim() === '' ? '—' : debt.counterparty.trim();
    const key = `${debt.direction}|${debt.currency}|${name}`;
    const group = byCounterparty.get(key) ?? emptyGroup(name, debt);
    add(group, debt);
    byCounterparty.set(key, group);

    const position = positions.get(debt.currency) ?? {
      currency: debt.currency,
      payableMinor: 0,
      receivableMinor: 0,
      netMinor: 0,
    };
    if (debt.direction === 'payable') position.payableMinor += debt.totals.remainingPrincipalMinor;
    else position.receivableMinor += debt.totals.remainingPrincipalMinor;
    position.netMinor = position.receivableMinor - position.payableMinor;
    positions.set(debt.currency, position);
  }

  return {
    byCounterparty: [...byCounterparty.values()].sort(
      (a, b) =>
        a.direction.localeCompare(b.direction) ||
        b.remainingPrincipalMinor - a.remainingPrincipalMinor ||
        a.key.localeCompare(b.key),
    ),
    positions: [...positions.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}

/**
 * Har bir to'lovdan keyingi qoldiq.
 *
 * Sana bo'yicha tartiblangan holda hisoblanadi — kiritish tartibi muhim emas.
 */
export function runningBalance(
  principalMinor: MinorUnits,
  payments: readonly DebtPayment[],
): Map<string, MinorUnits> {
  const sorted = [...payments].sort(
    (a, b) => compareIsoDate(a.date, b.date) || a.id.localeCompare(b.id),
  );
  const result = new Map<string, MinorUnits>();
  let left = principalMinor;
  for (const payment of sorted) {
    left = Math.max(0, left - payment.principalMinor);
    result.set(payment.id, left);
  }
  return result;
}
