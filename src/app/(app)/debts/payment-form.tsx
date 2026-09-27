'use client';

/**
 * Qarz bo'yicha to'lov.
 *
 * Uch qismi alohida kiritiladi: asosiy qarz qarzni kamaytiradi, foiz va
 * penya esa xarajat. Oddiy qarzda oxirgi ikkisi bo'sh qolaveradi.
 *
 * Kassadagi yozuvning turini foydalanuvchi tanlamaydi — u YO'NALISHDAN
 * kelib chiqadi: qarzimizni to'lasak chiqim, bizga to'lashsa kirim. Bu
 * yerda tanlov berilsa adashish oson va natijasi qoldiqni buzadi.
 */

import { useState } from 'react';
import { call } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Button, Checkbox, Field, FormError, Modal, Select, useFormSubmit } from '@/components/ui';
import { formatMinor, parseAmountToMinor } from '@/shared/money';
import type { DebtView } from '@/shared/types';

export function PaymentForm({
  debt,
  onClose,
  onSaved,
}: {
  debt: DebtView;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const app = useApp();
  const { toast } = useToast();

  const income = debt.direction === 'receivable';

  const [date, setDate] = useState(app.today);
  const [principal, setPrincipal] = useState('');
  const [interest, setInterest] = useState('');
  const [penalty, setPenalty] = useState('');
  const [note, setNote] = useState('');
  const [post, setPost] = useState(true);
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');

  const minor = (value: string): number =>
    value.trim() === '' ? 0 : parseAmountToMinor(value.trim(), debt.currency);

  // Kassada faqat qarz valyutasidagi hisob ishlatiladi — aks holda jimgina
  // kurs qo'llash kerak bo'lardi va u qoldiqni haqiqatdan uzardi.
  const usableAccounts = app.catalog.accounts.filter(
    (account) =>
      account.active &&
      account.settlesIntoId === null &&
      account.currency.toUpperCase() === debt.currency.toUpperCase(),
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
    await call('debt.pay', {
      debtId: debt.id,
      date,
      principalMinor: minor(principal),
      interestMinor: minor(interest),
      penaltyMinor: minor(penalty),
      postExpense: post,
      accountId: post ? accountId : null,
      categoryId: post && !income ? categoryId : null,
      note,
    });
    toast('To‘lov yozildi', 'success');
    await onSaved();
    onClose();
  });

  return (
    <Modal
      title={`${income ? 'Qaytarildi' : 'To‘lov'} · ${debt.counterparty || debt.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="debt-pay" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="debt-pay" onSubmit={form.submit}>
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
          <Field
            label="Asosiy qarz"
            hint={`Qoldiq: ${formatMinor(debt.totals.remainingPrincipalMinor, debt.currency, { maxDecimals: 0 })}`}
          >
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

          <Field label="Foiz" hint="Oddiy qarzda bo‘sh">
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

          <Field label="Penya" hint="Oddiy qarzda bo‘sh">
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
          Jami: <strong>{formatMinor(total, debt.currency, { maxDecimals: 0 })}</strong>
        </p>

        <Checkbox
          label={income ? 'Kassaga kirim yozilsin' : 'Kassadan chiqim yozilsin'}
          checked={post}
          onChange={setPost}
        />

        {post ? (
          usableAccounts.length === 0 ? (
            <p className="field__hint">
              {debt.currency} valyutasidagi faol hisob yo‘q — kassaga yozib bo‘lmaydi.
            </p>
          ) : (
            <div className="form form--grid">
              <Field label={income ? 'Qaysi hisobga' : 'Qaysi hisobdan'}>
                {(id) => (
                  <Select
                    id={id}
                    value={accountId}
                    onChange={setAccountId}
                    placeholder="Tanlang…"
                    options={usableAccounts.map((account) => ({ value: account.id, label: account.name }))}
                  />
                )}
              </Field>

              {income ? null : (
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
              )}
            </div>
          )
        ) : (
          <p className="field__hint">
            Kassaga yozilmaydi — pul harakati boshqa joyda qayd etilgan bo‘lsa shu holat to‘g‘ri.
          </p>
        )}

        <Field label="Izoh" hint="Bo‘sh qoldirilsa qarshi tomon nomi yoziladi">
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
