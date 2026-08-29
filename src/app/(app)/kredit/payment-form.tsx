'use client';

/**
 * Kredit to'lovi.
 *
 * Uch qismi alohida kiritiladi: asosiy qarz qarzni kamaytiradi, foiz va
 * penya esa xarajat. Ularni bitta maydonga yig'ib yuborilsa «qancha qarz
 * qoldi» degan savolga javob berib bo'lmasdi.
 *
 * «Kassadan chiqim yozilsin» belgilansa, oddiy chiqim yozuvi ochiladi va
 * qoldiq bilan hisobot o'z-o'zidan to'g'ri bo'ladi. Pul harakati boshqa
 * joyda yozilgan bo'lsa (masalan eski ma'lumot) belgilanmaydi — aks holda
 * bitta to'lov ikki marta hisoblanadi.
 */

import { useState } from 'react';
import { call } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Button, Checkbox, Field, FormError, Modal, Select, useFormSubmit } from '@/components/ui';
import { formatMinor, parseAmountToMinor } from '@/shared/money';
import type { CreditView } from '@/shared/types';

export function PaymentForm({
  credit,
  onClose,
  onSaved,
}: {
  credit: CreditView;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const app = useApp();
  const { toast } = useToast();

  const [date, setDate] = useState(app.today);
  const [principal, setPrincipal] = useState('');
  const [interest, setInterest] = useState('');
  const [penalty, setPenalty] = useState('');
  const [note, setNote] = useState('');
  const [postExpense, setPostExpense] = useState(true);
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');

  const minor = (value: string): number =>
    value.trim() === '' ? 0 : parseAmountToMinor(value.trim(), credit.currency);

  // Kassadan faqat kredit valyutasidagi hisob to'lay oladi — aks holda
  // jimgina kurs qo'llash kerak bo'lardi va u jadvalni haqiqatdan uzardi.
  const payableAccounts = app.catalog.accounts.filter(
    (account) =>
      account.active &&
      account.settlesIntoId === null &&
      account.currency.toUpperCase() === credit.currency.toUpperCase(),
  );
  const expenseCategories = app.catalog.categories.filter(
    (category) => category.active && (category.kind === 'expense' || category.kind === 'both'),
  );

  let total = 0;
  try {
    total = minor(principal) + minor(interest) + minor(penalty);
  } catch {
    total = 0;
  }

  const form = useFormSubmit(async () => {
    await call('credit.pay', {
      creditId: credit.id,
      date,
      principalMinor: minor(principal),
      interestMinor: minor(interest),
      penaltyMinor: minor(penalty),
      postExpense,
      accountId: postExpense ? accountId : null,
      categoryId: postExpense ? categoryId : null,
      note,
    });
    toast('To‘lov yozildi', 'success');
    await onSaved();
    onClose();
  });

  return (
    <Modal
      title={`To‘lov · ${credit.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="credit-pay" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="credit-pay" onSubmit={form.submit}>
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

        <div className="form form--grid">
          <Field label="Asosiy qarz" hint={`Qoldiq: ${formatMinor(credit.totals.remainingPrincipalMinor, credit.currency, { maxDecimals: 0 })}`}>
            {(id) => (
              <input
                id={id}
                className="input"
                inputMode="decimal"
                placeholder="0"
                value={principal}
                onChange={(event) => setPrincipal(event.target.value)}
              />
            )}
          </Field>

          <Field label="Foiz">
            {(id) => (
              <input
                id={id}
                className="input"
                inputMode="decimal"
                placeholder="0"
                value={interest}
                onChange={(event) => setInterest(event.target.value)}
              />
            )}
          </Field>

          <Field label="Penya">
            {(id) => (
              <input
                id={id}
                className="input"
                inputMode="decimal"
                placeholder="0"
                value={penalty}
                onChange={(event) => setPenalty(event.target.value)}
              />
            )}
          </Field>
        </div>

        <p className="field__hint">
          Jami: <strong>{formatMinor(total, credit.currency, { maxDecimals: 0 })}</strong>
        </p>

        <Checkbox
          label="Kassadan chiqim yozilsin"
          checked={postExpense}
          onChange={setPostExpense}
        />

        {postExpense ? (
          payableAccounts.length === 0 ? (
            <p className="field__hint">
              {credit.currency} valyutasidagi faol hisob yo‘q — chiqim yozuvi yaratib bo‘lmaydi.
            </p>
          ) : (
            <div className="form form--grid">
              <Field label="Qaysi hisobdan">
                {(id) => (
                  <Select
                    id={id}
                    value={accountId}
                    onChange={setAccountId}
                    placeholder="Tanlang…"
                    options={payableAccounts.map((account) => ({ value: account.id, label: account.name }))}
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
                    options={expenseCategories.map((category) => ({
                      value: category.id,
                      label: category.name,
                    }))}
                  />
                )}
              </Field>
            </div>
          )
        ) : (
          <p className="field__hint">
            Chiqim yozuvi ochilmaydi — pul harakati boshqa joyda yozilgan bo‘lsa shu holat to‘g‘ri.
          </p>
        )}

        <Field label="Izoh" hint="Bo‘sh qoldirilsa kredit nomi yoziladi">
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
