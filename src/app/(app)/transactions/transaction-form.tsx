'use client';

/**
 * Kirim / Chiqim / O'tkazma kiritish va tahrirlash formasi.
 *
 * Summalar hisobning O'Z valyutasida ko'rsatiladi va tahrirlashda o'sha
 * ko'rinishda qaytariladi — valyutadagi chiqim qayta konvertatsiya qilinmaydi.
 */

import { useMemo, useState } from 'react';
import { call } from '@/lib/api';
import { useToast } from '@/components/providers';
import { useApp } from '@/components/providers';
import { Button, Field, FormError, Modal, Select, useFormSubmit } from '@/components/ui';
import { minorToMajor } from '@/shared/money';
import type { SaveTransactionInput } from '@/shared/api';
import type { TransactionBatch, TransactionKind } from '@/shared/types';

const KIND_LABELS: Record<TransactionKind, string> = {
  income: 'Kirim',
  expense: 'Chiqim',
  transfer: "O'tkazma",
};

export function TransactionForm({
  kind,
  batch,
  onClose,
  onSaved,
}: {
  kind: TransactionKind;
  batch: TransactionBatch | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const app = useApp();
  const { toast } = useToast();
  const isEdit = batch !== null;

  const accounts = useMemo(() => app.catalog.accounts.filter((account) => account.active), [app.catalog.accounts]);

  // Kirim va chiqim yo'llari bir xil emas: pul Uzcard orqali KELADI, lekin
  // chiqim to'g'ridan-to'g'ri Bankdan bo'ladi. O'tkazma esa haqiqiy hisoblar
  // orasida — kanalning o'zida pul turmaydi.
  const incomeMethods = useMemo(
    () => accounts.filter((account) => account.usage === 'income' || account.usage === 'both'),
    [accounts],
  );
  const expenseMethods = useMemo(
    () => accounts.filter((account) => account.usage === 'expense' || account.usage === 'both'),
    [accounts],
  );
  const realAccounts = useMemo(() => accounts.filter((account) => account.settlesIntoId === null), [accounts]);

  const methods = kind === 'income' ? incomeMethods : kind === 'expense' ? expenseMethods : realAccounts;
  const points = useMemo(() => app.catalog.points.filter((point) => point.active), [app.catalog.points]);
  const expenseCategories = useMemo(
    () => app.catalog.categories.filter((c) => c.active && (c.kind === 'expense' || c.kind === 'both')),
    [app.catalog.categories],
  );

  const firstEntry = batch?.entries[0];

  const [date, setDate] = useState(batch?.date ?? app.today);
  const [note, setNote] = useState(batch?.note ?? '');
  const [pointId, setPointId] = useState(batch?.pointId ?? '');
  const [categoryId, setCategoryId] = useState(batch?.categoryId ?? '');
  const [accountId, setAccountId] = useState(firstEntry?.channelId ?? firstEntry?.accountId ?? '');
  const [amount, setAmount] = useState(
    firstEntry ? String(minorToMajor(firstEntry.amountMinor, firstEntry.currency)) : '',
  );
  const [counterAccountId, setCounterAccountId] = useState(firstEntry?.counterAccountId ?? '');
  const [counterAmount, setCounterAmount] = useState(
    firstEntry?.counterAmountMinor !== null && firstEntry?.counterAmountMinor !== undefined && firstEntry.counterCurrency
      ? String(minorToMajor(firstEntry.counterAmountMinor, firstEntry.counterCurrency))
      : '',
  );

  const [entries, setEntries] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const account of incomeMethods) {
      // Tranzaksiya kanal orqali kiritilgan bo'lsa `channelId` da o'sha kanal turadi,
      // aks holda hisobning o'zi tanlangan bo'ladi.
      const existing = batch?.entries.find((entry) => (entry.channelId ?? entry.accountId) === account.id);
      initial[account.id] = existing ? String(minorToMajor(existing.amountMinor, existing.currency)) : '';
    }
    return initial;
  });

  const currencyOf = (id: string): string => app.accountById(id)?.currency ?? app.baseCurrency;
  const sameCurrency = currencyOf(accountId) === currencyOf(counterAccountId);

  const form = useFormSubmit(async () => {
    const input: SaveTransactionInput = {
      batchId: batch?.batchId ?? null,
      kind,
      date,
      note,
      pointId: pointId || null,
      categoryId: categoryId || null,
    };

    if (kind === 'income') {
      input.entries = Object.entries(entries)
        .filter(([, value]) => value.trim() !== '')
        .map(([id, value]) => ({ accountId: id, amount: value.trim() }));
    } else {
      input.accountId = accountId;
      input.amount = amount;
      if (kind === 'transfer') {
        input.counterAccountId = counterAccountId;
        input.counterAmount = counterAmount.trim() === '' ? null : counterAmount.trim();
      }
    }

    await call('tx.save', input);
    toast(isEdit ? 'Tranzaksiya yangilandi' : 'Tranzaksiya qo‘shildi', 'success');
    await onSaved();
  });

  if (methods.length === 0) {
    return (
      <Modal title="Hisoblar yo‘q" onClose={onClose}>
        <p className="modal__message">
          Avval Sozlamalar → Hisoblar bo‘limida kamida bitta hisob (Naqd, Plastik…) yarating.
        </p>
      </Modal>
    );
  }

  const accountOptions = methods.map((account) => ({
    value: account.id,
    label: `${account.name} (${account.currency})`,
  }));

  return (
    <Modal
      title={`${KIND_LABELS[kind]}${isEdit ? ' — tahrirlash' : ''}`}
      onClose={onClose}
      wide={kind === 'income'}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="transaction-form" busy={form.busy}>
            {isEdit ? 'Saqlash' : 'Qo‘shish'}
          </Button>
        </>
      }
    >
      <form className="form" onSubmit={form.submit} id="transaction-form">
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

        {kind === 'income' ? (
          <>
            <Field label="Savdo nuqtasi" hint="Firma shu nuqta orqali aniqlanadi">
              {(id) => (
                <Select
                  id={id}
                  value={pointId}
                  onChange={setPointId}
                  placeholder="Tanlanmagan"
                  options={points.map((point) => ({ value: point.id, label: point.name }))}
                />
              )}
            </Field>

            <div className="field">
              <span className="field__label">Summalar</span>
              <div className="amount-grid">
                {incomeMethods.map((account) => (
                  <label className="amount-grid__row" key={account.id}>
                    <span className="amount-grid__label">
                      <span>{account.name}</span>
                      <span className="amount-grid__currency">{account.currency}</span>
                    </span>
                    <input
                      className="input"
                      inputMode="decimal"
                      placeholder="0"
                      value={entries[account.id] ?? ''}
                      onChange={(event) =>
                        setEntries((current) => ({ ...current, [account.id]: event.target.value }))
                      }
                    />
                  </label>
                ))}
              </div>
            </div>
          </>
        ) : null}

        {kind === 'expense' ? (
          <>
            <Field label="Kategoriya">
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

            <Field
              label="Savdo nuqtasi"
              hint="Bo‘sh qoldirilsa xarajat umumiy hisoblanadi va sozlamadagi qoidaga ko‘ra taqsimlanadi"
            >
              {(id) => (
                <Select
                  id={id}
                  value={pointId}
                  onChange={setPointId}
                  placeholder="Umumiy (firmaga bog‘lanmagan)"
                  options={points.map((point) => ({ value: point.id, label: point.name }))}
                />
              )}
            </Field>

            <Field label="Hisob">
              {(id) => (
                <Select id={id} value={accountId} onChange={setAccountId} placeholder="Tanlang…" options={accountOptions} />
              )}
            </Field>

            <Field label="Summa" hint={accountId ? `Summa ${currencyOf(accountId)} da kiritiladi` : undefined}>
              {(id) => (
                <input
                  id={id}
                  className="input"
                  inputMode="decimal"
                  placeholder="0"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              )}
            </Field>
          </>
        ) : null}

        {kind === 'transfer' ? (
          <>
            <Field label="Qayerdan">
              {(id) => (
                <Select id={id} value={accountId} onChange={setAccountId} placeholder="Tanlang…" options={accountOptions} />
              )}
            </Field>
            <Field label="Chiqadigan summa" hint={accountId ? currencyOf(accountId) : undefined}>
              {(id) => (
                <input
                  id={id}
                  className="input"
                  inputMode="decimal"
                  placeholder="0"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              )}
            </Field>
            <Field label="Qayerga">
              {(id) => (
                <Select
                  id={id}
                  value={counterAccountId}
                  onChange={setCounterAccountId}
                  placeholder="Tanlang…"
                  options={accountOptions}
                />
              )}
            </Field>
            {!sameCurrency && counterAccountId ? (
              <Field label="Tushadigan summa" hint={`Valyutalar har xil — ${currencyOf(counterAccountId)} da kiriting`}>
                {(id) => (
                  <input
                    id={id}
                    className="input"
                    inputMode="decimal"
                    placeholder="0"
                    value={counterAmount}
                    onChange={(event) => setCounterAmount(event.target.value)}
                  />
                )}
              </Field>
            ) : null}
          </>
        ) : null}

        <Field label="Izoh">
          {(id) => (
            <textarea
              id={id}
              className="input"
              rows={2}
              maxLength={app.config.maxNoteLength}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>

        <FormError message={form.error} />

      </form>
    </Modal>
  );
}
