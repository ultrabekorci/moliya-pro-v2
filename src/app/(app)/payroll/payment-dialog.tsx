'use client';

/**
 * To'lovni belgilash oynasi.
 *
 * «Kassadan chiqim yozilsin» belgilansa, oddiy chiqim tranzaksiyasi yaratiladi va
 * qoldiq bilan hisobotlarga o'zi tushadi. O'qituvchilarning oyligi boshqa
 * manbadan berilgani uchun bu belgi majburiy emas.
 */

import { useState } from 'react';
import { call } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Button, Checkbox, Field, FormError, Modal, Select, useFormSubmit } from '@/components/ui';
import { formatMinor, minorToMajor, parseAmountToMinor } from '@/shared/money';
import { computeLine } from '@/shared/payroll';
import type { Payroll, PayrollLine } from '@/shared/types';

export function PaymentDialog({
  line,
  currency,
  onClose,
  onPaid,
}: {
  line: PayrollLine;
  currency: string;
  onClose: () => void;
  onPaid: (payroll: Payroll) => void;
}) {
  const app = useApp();
  const { toast } = useToast();

  const totals = computeLine(line);
  const suggested = Math.max(totals.remainingMinor, 0);

  // Oylik hisobot valyutasida yuritiladi — boshqa valyutali hisob mos kelmaydi.
  const payable = app.catalog.accounts.filter(
    (account) => account.active && account.currency.toUpperCase() === currency.toUpperCase(),
  );
  const expenseCategories = app.catalog.categories.filter(
    (category) => category.active && category.kind !== 'income',
  );

  const [date, setDate] = useState(app.today);
  const [amount, setAmount] = useState(suggested === 0 ? '' : String(minorToMajor(suggested, currency)));
  const [postExpense, setPostExpense] = useState(payable.length > 0);
  const [accountId, setAccountId] = useState(payable[0]?.id ?? '');
  const [categoryId, setCategoryId] = useState(expenseCategories[0]?.id ?? '');
  const [note, setNote] = useState('');

  const form = useFormSubmit(async () => {
    const amountMinor = parseAmountToMinor(amount, currency);
    const result = await call('payroll.pay', {
      lineId: line.id,
      date,
      amountMinor,
      postExpense,
      accountId: postExpense ? accountId : null,
      categoryId: postExpense ? categoryId : null,
      note: note.trim(),
    });
    toast('To‘lov yozildi', 'success');
    onPaid(result);
  });

  return (
    <Modal
      title={`${line.employeeName} — to‘lov`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="payroll-pay" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <p className="modal__message">
        Olish kerak: <strong>{formatMinor(totals.payableMinor, currency, { maxDecimals: 0 })}</strong> · to‘langan:{' '}
        <strong>{formatMinor(totals.paidMinor, currency, { maxDecimals: 0 })}</strong> · qolgan:{' '}
        <strong>{formatMinor(totals.remainingMinor, currency, { maxDecimals: 0 })}</strong>
      </p>

      <form className="form" id="payroll-pay" onSubmit={form.submit}>
        <Field label="Sana">
          {(id) => (
            <input
              id={id}
              className="input"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
            />
          )}
        </Field>

        <Field label="Summa" hint={`${currency} da`}>
          {(id) => (
            <input
              id={id}
              className="input"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              required
            />
          )}
        </Field>

        <Checkbox
          label="Kassadan chiqim yozilsin"
          checked={postExpense}
          disabled={payable.length === 0}
          onChange={setPostExpense}
        />

        {payable.length === 0 ? (
          <p className="field__hint">
            {currency} valyutasidagi faol hisob yo‘q — chiqim tranzaksiyasi yaratib bo‘lmaydi.
          </p>
        ) : null}

        {postExpense ? (
          <>
            <Field label="Hisob">
              {(id) => (
                <Select
                  id={id}
                  value={accountId}
                  onChange={setAccountId}
                  options={payable.map((account) => ({ value: account.id, label: account.name }))}
                />
              )}
            </Field>
            <Field label="Chiqim kategoriyasi" hint="Hisobotda shu kategoriya ostida ko‘rinadi">
              {(id) => (
                <Select
                  id={id}
                  value={categoryId}
                  onChange={setCategoryId}
                  placeholder="Tanlang…"
                  options={expenseCategories.map((category) => ({ value: category.id, label: category.name }))}
                />
              )}
            </Field>
          </>
        ) : null}

        <Field label="Izoh" hint="Bo‘sh qoldirilsa xodim nomi va oy yoziladi">
          {(id) => (
            <input
              id={id}
              className="input"
              value={note}
              maxLength={200}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>

        <FormError message={form.error} />
      </form>
    </Modal>
  );
}
