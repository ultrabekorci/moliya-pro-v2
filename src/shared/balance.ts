/**
 * Balans hisoblash — sof (pure) funksiyalar. Server ham, klient ham shu bitta
 * implementatsiyadan foydalanadi, shuning uchun ikkalasi hech qachon farq qilmaydi.
 *
 * v1 dagi xatolar shu yerda tuzatilgan:
 *  - `{Naqd, P2P, Dollar, Bank}` qotirib yozilgan ro'yxat o'rniga IXTIYORIY hisoblar.
 *    Uzcard/Humo/Perechislenie tushumlari endi balansdan tushib qolmaydi.
 *  - Dollar chiqimi izohdan regexp bilan "ajratib olinmaydi" — summa hisobning
 *    o'z valyutasida saqlangan.
 *  - O'chirilgan yozuvlar `deletedAt` bo'yicha chetlab o'tiladi.
 */

import { convertMinor } from './money';
import type {
  Account,
  AccountBalance,
  CurrencyCode,
  IsoDate,
  MinorUnits,
  Transaction,
  TransactionKind,
} from './types';

export interface BalanceOptions {
  /** Shu sanagacha (shu kun ham kiradi) bo'lgan holat. Berilmasa — hammasi. */
  asOf?: IsoDate;
  /** Hisobot valyutasi. */
  baseCurrency: CurrencyCode;
  /** Valyuta → base kursi. `USD: 12500` → 1 USD = 12500 base birlik. */
  rates: Readonly<Record<string, number>>;
}

function rateFor(currency: CurrencyCode, baseCurrency: CurrencyCode, rates: Readonly<Record<string, number>>): number {
  if (currency.toUpperCase() === baseCurrency.toUpperCase()) return 1;
  const rate = rates[currency.toUpperCase()];
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 0;
}

/**
 * Oldindan yig'ilgan harakat. Ma'lumotlar bazasi `GROUP BY` bilan aynan shu
 * ko'rinishni qaytaradi, shuning uchun balansni hisoblash uchun barcha
 * tranzaksiyalarni xotiraga yuklash shart emas.
 */
export interface AccountMovement {
  accountId: string;
  kind: TransactionKind;
  /** `accountId` hisobidan chiqqan/kirgan summa (o'z valyutasida). */
  amountMinor: MinorUnits;
  /** Faqat `transfer` uchun: `counterAccountId` ga tushgan summa. */
  counterAccountId?: string | null;
  counterAmountMinor?: MinorUnits | null;
}

/**
 * Belgilar qoidasi — tizimdagi YAGONA manba:
 *  - `income`   → `accountId` hisobiga `+amountMinor`
 *  - `expense`  → `accountId` hisobidan `-amountMinor`
 *  - `transfer` → `accountId` dan `-amountMinor`, `counterAccountId` ga `+counterAmountMinor`
 */
export function combineBalances(
  accounts: readonly Account[],
  movements: readonly AccountMovement[],
  options: BalanceOptions,
): AccountBalance[] {
  // Kanal hisob emas: puli o'zida turmaydi, shuning uchun qoldig'i ham yo'q.
  // Yozuvlarda `accountId` doim haqiqiy hisob, ya'ni hech narsa yo'qolmaydi.
  const real = accounts.filter((account) => account.settlesIntoId === null);

  const totals = new Map<string, MinorUnits>();
  for (const account of real) totals.set(account.id, 0);

  const add = (accountId: string | null | undefined, delta: MinorUnits): void => {
    if (!accountId) return;
    const current = totals.get(accountId);
    if (current === undefined) return; // O'chirilgan hisobga tegishli yozuv — e'tiborsiz.
    totals.set(accountId, current + delta);
  };

  for (const movement of movements) {
    switch (movement.kind) {
      case 'income':
        add(movement.accountId, movement.amountMinor);
        break;
      case 'expense':
        add(movement.accountId, -movement.amountMinor);
        break;
      case 'transfer':
        add(movement.accountId, -movement.amountMinor);
        add(movement.counterAccountId, movement.counterAmountMinor ?? 0);
        break;
      default:
        break;
    }
  }

  return real
    .map((account) => {
      const balanceMinor = totals.get(account.id) ?? 0;
      const rate = rateFor(account.currency, options.baseCurrency, options.rates);
      const baseBalanceMinor =
        rate > 0 ? convertMinor(balanceMinor, account.currency, options.baseCurrency, rate) : 0;
      return {
        accountId: account.id,
        name: account.name,
        currency: account.currency,
        balanceMinor,
        baseBalanceMinor,
        showInBalance: account.showInBalance,
        sortOrder: account.sortOrder,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/**
 * Xotiradagi tranzaksiyalar ro'yxatidan balans. Kichik to'plamlar va testlar
 * uchun; katta hajmda `combineBalances` SQL yig'indisi bilan chaqiriladi.
 */
export function computeBalances(
  accounts: readonly Account[],
  transactions: readonly Transaction[],
  options: BalanceOptions,
): AccountBalance[] {
  const movements: AccountMovement[] = [];
  for (const tx of transactions) {
    if (tx.deletedAt) continue;
    if (options.asOf && tx.date > options.asOf) continue;
    movements.push({
      accountId: tx.accountId,
      kind: tx.kind,
      amountMinor: tx.amountMinor,
      counterAccountId: tx.counterAccountId,
      counterAmountMinor: tx.counterAmountMinor,
    });
  }
  return combineBalances(accounts, movements, options);
}

/**
 * Bitta yozuvning BITTA hisobga ta'siri, o'sha hisobning belgisi bilan.
 * Yuqoridagi belgilar qoidasining bir hisobga qisqartirilgan ko'rinishi —
 * hisob varaqasi va balans bir xil mantiqdan foydalanishi uchun.
 */
export function movementDelta(
  tx: Pick<Transaction, 'kind' | 'accountId' | 'amountMinor' | 'counterAccountId' | 'counterAmountMinor'>,
  accountId: string,
): MinorUnits {
  if (tx.kind === 'income' && tx.accountId === accountId) return tx.amountMinor;
  if (tx.kind === 'expense' && tx.accountId === accountId) return -tx.amountMinor;
  if (tx.kind === 'transfer') {
    if (tx.accountId === accountId) return -tx.amountMinor;
    if (tx.counterAccountId === accountId) return tx.counterAmountMinor ?? 0;
  }
  return 0;
}

/** Barcha hisoblarning hisobot valyutasidagi umumiy qiymati. */
export function totalInBase(balances: readonly AccountBalance[]): MinorUnits {
  let total = 0;
  for (const balance of balances) total += balance.baseBalanceMinor;
  return total;
}

/**
 * O'tkazma yozuvining to'g'riligini tekshiradi — bir hisobdan o'ziga o'tkazma
 * yoki yo'q hisobga o'tkazma bo'lmasligi kerak.
 */
export function validateTransferShape(tx: Pick<Transaction, 'kind' | 'accountId' | 'counterAccountId'>): string | null {
  if (tx.kind !== 'transfer') return null;
  if (!tx.counterAccountId) return "O'tkazma uchun ikkinchi kassa ko'rsatilmagan";
  if (tx.accountId === tx.counterAccountId) return 'Bir xil hisoblar orasida o‘tkazma qilib bo‘lmaydi';
  return null;
}
