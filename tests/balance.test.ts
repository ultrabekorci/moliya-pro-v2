import { describe, expect, it } from 'vitest';
import { combineBalances, computeBalances, movementDelta, totalInBase, validateTransferShape } from '../src/shared/balance';
import type { Account, Transaction } from '../src/shared/types';

function account(id: string, name: string, currency = 'UZS', sortOrder = 0): Account {
  return { id, name, currency, active: true, showInBalance: true, settlesIntoId: null, usage: 'both', sortOrder };
}

let counter = 0;
function tx(partial: Partial<Transaction> & Pick<Transaction, 'kind' | 'accountId' | 'amountMinor'>): Transaction {
  counter += 1;
  return {
    id: `tx${counter}`,
    batchId: `b${counter}`,
    date: '2026-08-10',
    firmId: null,
    pointId: null,
    categoryId: null,
    channelId: null,
    currency: 'UZS',
    counterAccountId: null,
    counterAmountMinor: null,
    counterCurrency: null,
    fxRate: 1,
    baseAmountMinor: partial.amountMinor,
    note: '',
    createdAt: '2026-08-10T00:00:00.000Z',
    createdBy: 'u1',
    updatedAt: '2026-08-10T00:00:00.000Z',
    updatedBy: 'u1',
    deletedAt: null,
    deletedBy: null,
    ...partial,
  };
}

const options = { baseCurrency: 'UZS', rates: { UZS: 1, USD: 12_500 } };

describe('computeBalances', () => {
  it('kirimni qo‘shadi, chiqimni ayiradi', () => {
    const accounts = [account('cash', 'Naqd')];
    const balances = computeBalances(
      accounts,
      [
        tx({ kind: 'income', accountId: 'cash', amountMinor: 100_000 }),
        tx({ kind: 'expense', accountId: 'cash', amountMinor: 30_000 }),
      ],
      options,
    );
    expect(balances[0]?.balanceMinor).toBe(70_000);
  });

  it('IXTIYORIY to‘lov turini hisobga oladi', () => {
    // v1 da balans faqat {Naqd, P2P, Dollar, Bank} ni bilardi va Uzcard/Humo
    // tushumlari jimgina yo'qolardi. Bu test aynan o'sha xatoni qo'riqlaydi.
    const accounts = [account('uzcard', 'Uzcard'), account('humo', 'Humo')];
    const balances = computeBalances(
      accounts,
      [
        tx({ kind: 'income', accountId: 'uzcard', amountMinor: 50_000 }),
        tx({ kind: 'income', accountId: 'humo', amountMinor: 25_000 }),
      ],
      options,
    );
    expect(balances.find((b) => b.accountId === 'uzcard')?.balanceMinor).toBe(50_000);
    expect(balances.find((b) => b.accountId === 'humo')?.balanceMinor).toBe(25_000);
  });

  it('o‘tkazmada ikkala tomonni ham to‘g‘ri o‘zgartiradi', () => {
    const accounts = [account('cash', 'Naqd'), account('bank', 'Bank')];
    const balances = computeBalances(
      accounts,
      [
        tx({ kind: 'income', accountId: 'cash', amountMinor: 100_000 }),
        tx({
          kind: 'transfer',
          accountId: 'cash',
          amountMinor: 40_000,
          counterAccountId: 'bank',
          counterAmountMinor: 40_000,
          counterCurrency: 'UZS',
        }),
      ],
      options,
    );
    expect(balances.find((b) => b.accountId === 'cash')?.balanceMinor).toBe(60_000);
    expect(balances.find((b) => b.accountId === 'bank')?.balanceMinor).toBe(40_000);
  });

  it('turli valyutadagi o‘tkazmada har bir tomon o‘z valyutasida o‘zgaradi', () => {
    const accounts = [account('cash', 'Naqd', 'UZS'), account('usd', 'Dollar kassa', 'USD')];
    const balances = computeBalances(
      accounts,
      [
        tx({ kind: 'income', accountId: 'cash', amountMinor: 125_000_000 }), // 1 250 000 UZS
        tx({
          kind: 'transfer',
          accountId: 'cash',
          amountMinor: 125_000_000,
          counterAccountId: 'usd',
          counterAmountMinor: 10_000, // 100 USD
          counterCurrency: 'USD',
        }),
      ],
      options,
    );
    expect(balances.find((b) => b.accountId === 'cash')?.balanceMinor).toBe(0);
    expect(balances.find((b) => b.accountId === 'usd')?.balanceMinor).toBe(10_000);
  });

  it('dollar chiqimi USD da ayiriladi, izohdan qidirilmaydi', () => {
    // v1 da USD chiqimi UZS ga o'girib saqlanar va asl summa izohdan
    // regexp bilan «ajratib olinardi». Endi summa hisobning o'z valyutasida.
    const accounts = [account('usd', 'Dollar kassa', 'USD')];
    const balances = computeBalances(
      accounts,
      [
        tx({ kind: 'income', accountId: 'usd', amountMinor: 100_000, currency: 'USD' }),
        tx({ kind: 'expense', accountId: 'usd', amountMinor: 25_000, currency: 'USD', note: '' }),
      ],
      options,
    );
    expect(balances[0]?.balanceMinor).toBe(75_000);
    expect(balances[0]?.currency).toBe('USD');
  });

  it('o‘chirilgan yozuvlarni hisobga olmaydi', () => {
    const accounts = [account('cash', 'Naqd')];
    const balances = computeBalances(
      accounts,
      [
        tx({ kind: 'income', accountId: 'cash', amountMinor: 100_000 }),
        tx({ kind: 'income', accountId: 'cash', amountMinor: 999_000, deletedAt: '2026-08-11T00:00:00Z' }),
      ],
      options,
    );
    expect(balances[0]?.balanceMinor).toBe(100_000);
  });

  it('asOf sanasidan keyingi yozuvlarni kesib tashlaydi', () => {
    const accounts = [account('cash', 'Naqd')];
    const balances = computeBalances(
      accounts,
      [
        tx({ kind: 'income', accountId: 'cash', amountMinor: 100_000, date: '2026-08-01' }),
        tx({ kind: 'income', accountId: 'cash', amountMinor: 50_000, date: '2026-08-20' }),
      ],
      { ...options, asOf: '2026-08-10' },
    );
    expect(balances[0]?.balanceMinor).toBe(100_000);
  });

  it('mavjud bo‘lmagan hisobga tegishli yozuvni e’tiborsiz qoldiradi', () => {
    const balances = computeBalances(
      [account('cash', 'Naqd')],
      [tx({ kind: 'income', accountId: 'yoq', amountMinor: 1000 })],
      options,
    );
    expect(balances[0]?.balanceMinor).toBe(0);
  });

  it('hisobot valyutasidagi ekvivalentni hisoblaydi', () => {
    const accounts = [account('usd', 'Dollar kassa', 'USD')];
    const balances = computeBalances(
      accounts,
      [tx({ kind: 'income', accountId: 'usd', amountMinor: 10_000, currency: 'USD' })],
      options,
    );
    // 100 USD × 12 500 = 1 250 000 UZS → minor: 125 000 000
    expect(balances[0]?.baseBalanceMinor).toBe(125_000_000);
    expect(totalInBase(balances)).toBe(125_000_000);
  });
});

describe('validateTransferShape', () => {
  it('bir xil hisoblar orasidagi o‘tkazmani rad etadi', () => {
    expect(validateTransferShape({ kind: 'transfer', accountId: 'a', counterAccountId: 'a' })).toMatch(/bir xil/i);
  });

  it('ikkinchi hisob ko‘rsatilmasa xato beradi', () => {
    expect(validateTransferShape({ kind: 'transfer', accountId: 'a', counterAccountId: null })).toBeTruthy();
  });

  it('to‘g‘ri o‘tkazmada null qaytaradi', () => {
    expect(validateTransferShape({ kind: 'transfer', accountId: 'a', counterAccountId: 'b' })).toBeNull();
  });
});

describe('combineBalances — oldindan yig‘ilgan harakatlar', () => {
  it('SQL yig‘indisidan kelgan harakatlarni to‘g‘ri qo‘shadi', () => {
    // Ma'lumotlar bazasi GROUP BY natijasi aynan shu ko'rinishda keladi.
    const accounts = [account('cash', 'Naqd'), account('bank', 'Bank')];
    const balances = combineBalances(
      accounts,
      [
        { accountId: 'cash', kind: 'income', amountMinor: 500_000 },
        { accountId: 'cash', kind: 'expense', amountMinor: 120_000 },
        {
          accountId: 'cash',
          kind: 'transfer',
          amountMinor: 80_000,
          counterAccountId: null,
          counterAmountMinor: null,
        },
        {
          accountId: 'bank',
          kind: 'transfer',
          amountMinor: 0,
          counterAccountId: 'bank',
          counterAmountMinor: 80_000,
        },
      ],
      options,
    );

    expect(balances.find((b) => b.accountId === 'cash')?.balanceMinor).toBe(300_000);
    expect(balances.find((b) => b.accountId === 'bank')?.balanceMinor).toBe(80_000);
  });

  it('noma’lum hisobga tegishli harakatni e’tiborsiz qoldiradi', () => {
    const balances = combineBalances(
      [account('cash', 'Naqd')],
      [{ accountId: 'yoq', kind: 'income', amountMinor: 999 }],
      options,
    );
    expect(balances[0]?.balanceMinor).toBe(0);
  });
});

describe('movementDelta — bitta hisob nuqtai nazaridan', () => {
  it('kirim hisobga qo‘shiladi, boshqa hisobga tegmaydi', () => {
    const entry = tx({ kind: 'income', accountId: 'cash', amountMinor: 500 });
    expect(movementDelta(entry, 'cash')).toBe(500);
    expect(movementDelta(entry, 'bank')).toBe(0);
  });

  it('chiqim hisobdan ayiriladi', () => {
    const entry = tx({ kind: 'expense', accountId: 'cash', amountMinor: 300 });
    expect(movementDelta(entry, 'cash')).toBe(-300);
    expect(movementDelta(entry, 'bank')).toBe(0);
  });

  it('o‘tkazma ikki tomonga ikki xil ta’sir qiladi', () => {
    const entry = tx({
      kind: 'transfer',
      accountId: 'cash',
      amountMinor: 1_000,
      counterAccountId: 'bank',
      counterAmountMinor: 1_000,
    });
    expect(movementDelta(entry, 'cash')).toBe(-1_000);
    expect(movementDelta(entry, 'bank')).toBe(1_000);
    expect(movementDelta(entry, 'card')).toBe(0);
  });

  it('valyuta almashtiruvchi o‘tkazmada har tomon o‘z summasini oladi', () => {
    const entry = tx({
      kind: 'transfer',
      accountId: 'cash',
      amountMinor: 12_500_000,
      counterAccountId: 'usd',
      counterAmountMinor: 100_000,
      counterCurrency: 'USD',
    });
    expect(movementDelta(entry, 'cash')).toBe(-12_500_000);
    expect(movementDelta(entry, 'usd')).toBe(100_000);
  });

  it('qarshi summa berilmagan o‘tkazmada tushum nol', () => {
    const entry = tx({
      kind: 'transfer',
      accountId: 'cash',
      amountMinor: 700,
      counterAccountId: 'bank',
      counterAmountMinor: null,
    });
    expect(movementDelta(entry, 'bank')).toBe(0);
  });

  it('varaqadagi qoldiq combineBalances bilan bir xil natija beradi', () => {
    const accounts = [account('cash', 'Naqd'), account('bank', 'Bank')];
    const entries = [
      tx({ kind: 'income', accountId: 'cash', amountMinor: 900 }),
      tx({ kind: 'expense', accountId: 'cash', amountMinor: 250 }),
      tx({ kind: 'transfer', accountId: 'cash', amountMinor: 400, counterAccountId: 'bank', counterAmountMinor: 400 }),
    ];

    // Varaqa qoldig'i: har bir harakatning shu hisobga ta'sirini qo'shib chiqamiz.
    const cashFromDeltas = entries.reduce((sum, entry) => sum + movementDelta(entry, 'cash'), 0);
    const bankFromDeltas = entries.reduce((sum, entry) => sum + movementDelta(entry, 'bank'), 0);

    const balances = computeBalances(accounts, entries, options);
    expect(cashFromDeltas).toBe(balances.find((b) => b.accountId === 'cash')?.balanceMinor);
    expect(bankFromDeltas).toBe(balances.find((b) => b.accountId === 'bank')?.balanceMinor);
  });
});

describe('kanallar (Uzcard/Humo → Bank)', () => {
  /** Kanal: puli o'zida turmaydi, `settlesIntoId` ko'rsatgan hisobga tushadi. */
  function channel(id: string, name: string, into: string): Account {
    return { ...account(id, name), settlesIntoId: into };
  }

  it('kanalning o‘z qatori bo‘lmaydi', () => {
    const accounts = [account('bank', 'Bank'), channel('uzcard', 'Uzcard', 'bank')];
    const balances = computeBalances(accounts, [], options);
    expect(balances.map((row) => row.accountId)).toEqual(['bank']);
  });

  it('uch kanal orqali kelgan pul bitta bank qoldig‘iga yig‘iladi', () => {
    // Aynan v1 dagi holat: Uzcard, Humo va Perechisleniya bitta bank
    // hisobiga tushadi, shuning uchun balans uchga bo‘linmasligi kerak.
    const accounts = [
      account('bank', 'Bank'),
      channel('uzcard', 'Uzcard', 'bank'),
      channel('humo', 'Humo', 'bank'),
      channel('perech', 'Perechisleniya', 'bank'),
    ];
    const balances = computeBalances(
      accounts,
      [
        // Yozuvda `accountId` DOIM haqiqiy hisob — kanal alohida maydonda.
        tx({ kind: 'income', accountId: 'bank', channelId: 'uzcard', amountMinor: 50_000 }),
        tx({ kind: 'income', accountId: 'bank', channelId: 'humo', amountMinor: 30_000 }),
        tx({ kind: 'income', accountId: 'bank', channelId: 'perech', amountMinor: 20_000 }),
        tx({ kind: 'expense', accountId: 'bank', amountMinor: 15_000 }),
      ],
      options,
    );
    expect(balances).toHaveLength(1);
    expect(balances[0]?.balanceMinor).toBe(85_000);
  });

  it('jami qoldiqqa kanal ikki marta qo‘shilmaydi', () => {
    const accounts = [account('bank', 'Bank'), channel('uzcard', 'Uzcard', 'bank')];
    const balances = computeBalances(
      accounts,
      [tx({ kind: 'income', accountId: 'bank', channelId: 'uzcard', amountMinor: 40_000 })],
      options,
    );
    expect(totalInBase(balances)).toBe(40_000);
  });
});
