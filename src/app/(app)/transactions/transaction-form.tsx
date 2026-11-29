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
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';
import { AccountIcon } from '@/components/entity-icons';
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
      <Modal title="Kassa yo‘q" onClose={onClose}>
        <p className="modal__message">
          Avval Sozlamalar → To‘lov turlari bo‘limida kamida bitta kassa (Naqd, Plastik…) yarating.
        </p>
      </Modal>
    );
  }

  /** Kassani tanlash — ro'yxat emas, bosiladigan plitkalar. */
  const accountPicker = ({
    value,
    onChange,
    exclude,
    label,
  }: {
    value: string;
    onChange: (id: string) => void;
    exclude?: string;
    label: string;
  }) => (
    <div className="field">
      <span className="field__label">{label}</span>
      <div className="tx-picker" role="radiogroup" aria-label={label}>
        {methods
          .filter((account) => account.id !== exclude)
          .map((account) => (
            <button
              key={account.id}
              type="button"
              role="radio"
              aria-checked={value === account.id}
              className={`tx-pick${value === account.id ? ' tx-pick--on' : ''}`}
              onClick={() => onChange(account.id)}
            >
              <span className="tx-pick__icon">
                <AccountIcon account={account} size={18} />
              </span>
              <span className="tx-pick__name">{account.name}</span>
              {account.currency !== app.baseCurrency ? <span className="tx-pick__cur">{account.currency}</span> : null}
            </button>
          ))}
      </div>
    </div>
  );

  /** Katta summa maydoni — valyuta o'ng tomonda. */
  const bigAmount = ({ value, onChange, currency, label }: { value: string; onChange: (v: string) => void; currency: string; label: string }) => (
    <label className="tx-amount">
      <span className="tx-amount__label">{label}</span>
      <span className="tx-amount__row">
        <input
          className="tx-amount__input"
          inputMode="decimal"
          placeholder="0"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <span className="tx-amount__cur">{currency === 'UZS' ? 'so‘m' : currency}</span>
      </span>
    </label>
  );

  // Kirimda jami — valyuta bo'yicha.
  const incomeTotals = new Map<string, number>();
  if (kind === 'income') {
    for (const account of incomeMethods) {
      const raw = (entries[account.id] ?? '').replace(/\s/g, '').replace(',', '.');
      const value = Number(raw);
      if (raw !== '' && Number.isFinite(value)) incomeTotals.set(account.currency, (incomeTotals.get(account.currency) ?? 0) + value);
    }
  }
  const totalText = [...incomeTotals]
    .map(([currency, value]) => `${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${currency === 'UZS' ? 'so‘m' : currency}`)
    .join(' · ');

  const KIND_ICON: Record<TransactionKind, IconName> = { income: 'arrowUp', expense: 'arrowDown', transfer: 'transactions' };

  return (
    <Modal
      title={`${KIND_LABELS[kind]}${isEdit ? ' — tahrirlash' : ''}`}
      onClose={onClose}
      className={`tx-modal tx-modal--${kind}`}
      icon={<Icon name={KIND_ICON[kind]} size={20} />}
      footer={
        <>
          {kind === 'income' ? (
            <span className="tx-total">
              Jami <b>{totalText || '0'}</b>
            </span>
          ) : null}
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="transaction-form" busy={form.busy}>
            {isEdit ? 'Saqlash' : 'Qo‘shish'}
          </Button>
        </>
      }
    >
      <form className="form tx-form" onSubmit={form.submit} id="transaction-form">
        {kind === 'expense' ? (
          bigAmount({ label: 'Summa', value: amount, onChange: setAmount, currency: accountId ? currencyOf(accountId) : app.baseCurrency })
        ) : null}
        {kind === 'transfer' ? (
          bigAmount({ label: 'Chiqadigan summa', value: amount, onChange: setAmount, currency: accountId ? currencyOf(accountId) : app.baseCurrency })
        ) : null}

        <div className="tx-row">
          <Field label="Sana">
            {(id) => (
              <input id={id} className="input" type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
            )}
          </Field>
          {kind !== 'transfer' ? (
            <Field label="Savdo nuqtasi">
              {(id) => (
                <Select
                  id={id}
                  value={pointId}
                  onChange={setPointId}
                  placeholder={kind === 'income' ? 'Tanlanmagan' : 'Umumiy'}
                  options={points.map((point) => ({ value: point.id, label: point.name }))}
                />
              )}
            </Field>
          ) : null}
        </div>

        {kind === 'income' ? (
          <div className="field">
            <span className="field__label">Summalar</span>
            <div className="tx-lines">
              {incomeMethods.map((account) => {
                const filled = (entries[account.id] ?? '').trim() !== '';
                return (
                  <label className={`tx-line${filled ? ' tx-line--on' : ''}`} key={account.id}>
                    <span className="tx-pick__icon">
                      <AccountIcon account={account} size={18} />
                    </span>
                    <span className="tx-line__name">{account.name}</span>
                    <input
                      className="tx-line__input"
                      inputMode="decimal"
                      placeholder="0"
                      value={entries[account.id] ?? ''}
                      onChange={(event) => setEntries((current) => ({ ...current, [account.id]: event.target.value }))}
                    />
                    <span className="tx-line__cur">{account.currency === 'UZS' ? 'so‘m' : account.currency}</span>
                  </label>
                );
              })}
            </div>
          </div>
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
            {accountPicker({ label: 'Kassa', value: accountId, onChange: setAccountId })}
          </>
        ) : null}

        {kind === 'transfer' ? (
          <>
            {accountPicker({ label: 'Qayerdan', value: accountId, onChange: setAccountId })}
            <div className="tx-arrow" aria-hidden="true">
              <Icon name="arrowDown" size={18} />
            </div>
            {accountPicker({ label: 'Qayerga', value: counterAccountId, onChange: setCounterAccountId, exclude: accountId })}
            {!sameCurrency && counterAccountId ? (
              bigAmount({ label: 'Tushadigan summa', value: counterAmount, onChange: setCounterAmount, currency: currencyOf(counterAccountId) })
            ) : null}
          </>
        ) : null}

        <Field label="Izoh">
          {(id) => (
            <textarea
              id={id}
              className="input"
              rows={2}
              placeholder="Ixtiyoriy"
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
