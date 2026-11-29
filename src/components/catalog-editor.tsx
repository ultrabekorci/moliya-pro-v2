'use client';

/**
 * Ma'lumotnoma yozuvini (firma, hisob, savdo nuqtasi, kategoriya) tahrirlash
 * oynasi. Sozlamalar sahifasi ham, Hisoblar sahifasi ham AYNAN shu formadan
 * foydalanadi — ikki joyda ikki xil forma bo'lib ketmasligi uchun.
 */

import { useState } from 'react';
import { call } from '@/lib/api';
import { AppError } from '@/shared/api';
import { useApp, useToast } from '@/components/providers';
import { Button, Checkbox, Field, FormError, Modal, Select, useFormSubmit } from '@/components/ui';
import { ACCOUNT_USAGES, EXPENSE_ALLOCATIONS } from '@/shared/types';
import type { Account, AccountUsage, Category, ExpenseAllocation, Firm, Point } from '@/shared/types';
import { Icon } from './icons';
import { CATEGORY_ICON_CHOICES, CategoryIcon } from './entity-icons';

export type CatalogKind = 'firm' | 'account' | 'point' | 'category';

export interface EditorState {
  kind: CatalogKind;
  firm?: Firm | null;
  account?: Account | null;
  point?: Point | null;
  category?: Category | null;
}

export const ALLOCATION_LABELS: Record<ExpenseAllocation, string> = {
  direct: 'Taqsimlanmasin (faqat umumiy hisobotda)',
  proRataIncome: 'Daromadga proporsional',
  equal: 'Firmalar orasida teng',
};

export const USAGE_LABELS: Record<AccountUsage, string> = {
  income: 'Faqat kirimda',
  expense: 'Faqat chiqimda',
  both: 'Kirimda ham, chiqimda ham',
};

export function CatalogEditor({ state, onClose }: { state: EditorState; onClose: () => void }) {
  const app = useApp();
  const { toast } = useToast();

  const existing = state.firm ?? state.account ?? state.point ?? state.category ?? null;
  const [name, setName] = useState(existing?.name ?? '');
  const [active, setActive] = useState(existing?.active ?? true);
  const [allocation, setAllocation] = useState<ExpenseAllocation>(
    state.firm?.expenseAllocation ?? 'proRataIncome',
  );
  const [currency, setCurrency] = useState(state.account?.currency ?? app.baseCurrency);
  const [showInBalance, setShowInBalance] = useState(state.account?.showInBalance ?? true);
  const [settlesIntoId, setSettlesIntoId] = useState(state.account?.settlesIntoId ?? '');
  const [usage, setUsage] = useState<AccountUsage>(state.account?.usage ?? 'both');
  // Standart holda hech narsa tanlanmaydi — firma ixtiyoriy.
  const [firmId, setFirmId] = useState(state.point?.firmId ?? '');
  const [excludeFromRevenue, setExcludeFromRevenue] = useState(state.point?.excludeFromRevenue ?? false);
  const [categoryKind, setCategoryKind] = useState<Category['kind']>(state.category?.kind ?? 'expense');
  const [categoryIcon, setCategoryIcon] = useState<string>(state.category?.icon ?? '');

  // Kanal faqat MUSTAQIL hisobga ulanadi va valyutasi bir xil bo'ladi —
  // zanjir ham, valyuta aralashuvi ham balansni jimgina buzardi.
  const settleTargets = app.catalog.accounts.filter(
    (account) =>
      account.id !== state.account?.id &&
      account.settlesIntoId === null &&
      account.currency.toUpperCase() === currency.toUpperCase(),
  );

  const titles: Record<CatalogKind, string> = {
    firm: existing ? 'Firmani tahrirlash' : 'Yangi firma',
    account: existing ? 'Kassani tahrirlash' : 'Yangi kassa',
    point: existing ? 'Savdo nuqtasini tahrirlash' : 'Yangi savdo nuqtasi',
    category: existing ? 'Kategoriyani tahrirlash' : 'Yangi kategoriya',
  };

  const [allowSimilar, setAllowSimilar] = useState(false);
  const form = useFormSubmit(async () => {
    const id = existing?.id ?? null;
    try {
      await save(id);
    } catch (error) {
      // O'xshash nom — foydalanuvchidan so'raymiz, rozi bo'lsa qayta yuboramiz.
      if (
        !allowSimilar &&
        error instanceof AppError &&
        error.field === 'similarName' &&
        window.confirm(`${error.message}\n\nBaribir saqlansinmi?`)
      ) {
        setAllowSimilar(true);
        await save(id, true);
      } else {
        throw error;
      }
    }
    toast('Saqlandi', 'success');
    await app.refreshCatalog();
    onClose();
  });

  async function save(id: string | null, similarOk = allowSimilar): Promise<void> {
    const allow = similarOk ? { allowSimilar: true } : {};
    if (state.kind === 'firm') {
      await call('catalog.saveFirm', { id, name, active, expenseAllocation: allocation, ...allow });
    } else if (state.kind === 'account') {
      await call('catalog.saveAccount', {
        id,
        name,
        active,
        currency,
        showInBalance,
        settlesIntoId: settlesIntoId || null,
        usage,
        ...allow,
      });
    } else if (state.kind === 'point') {
      await call('catalog.savePoint', { id, name, active, firmId, excludeFromRevenue, ...allow });
    } else {
      await call('catalog.saveCategory', {
        id,
        name,
        active,
        kind: categoryKind,
        icon: categoryIcon || null,
        ...allow,
      });
    }
  }

  return (
    <Modal
      title={titles[state.kind]}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="catalog-form" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="catalog-form" onSubmit={form.submit}>
        <Field label="Nom">
          {(id) => (
            <input
              id={id}
              className="input"
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
              required
            />
          )}
        </Field>

        {state.kind === 'firm' ? (
          <Field label="Umumiy xarajatlar">
            {(id) => (
              <Select
                id={id}
                value={allocation}
                onChange={(value) => setAllocation(value as ExpenseAllocation)}
                options={EXPENSE_ALLOCATIONS.map((value) => ({ value, label: ALLOCATION_LABELS[value] }))}
              />
            )}
          </Field>
        ) : null}

        {state.kind === 'account' ? (
          <>
            <Field label="Valyuta">
              {(id) => (
                <input
                  id={id}
                  className="input"
                  value={currency}
                  maxLength={3}
                  onChange={(event) => setCurrency(event.target.value.toUpperCase())}
                  required
                />
              )}
            </Field>
            <Field label="Qayerga tushadi">
              {(id) => (
                <Select
                  id={id}
                  value={settlesIntoId}
                  onChange={setSettlesIntoId}
                  placeholder="Mustaqil kassa (puli o‘zida turadi)"
                  options={settleTargets.map((account) => ({ value: account.id, label: account.name }))}
                />
              )}
            </Field>

            <Field label="Qayerda ko‘rinadi">
              {(id) => (
                <Select
                  id={id}
                  value={usage}
                  onChange={(value) => setUsage(value as AccountUsage)}
                  options={ACCOUNT_USAGES.map((value) => ({ value, label: USAGE_LABELS[value] }))}
                />
              )}
            </Field>

            {/* Kanalning o'z qoldig'i yo'q — pul maqsad hisobida turadi. */}
            {settlesIntoId === '' ? (
              <Checkbox
                label="Balans panelida ko‘rsatilsin"
                checked={showInBalance}
                onChange={setShowInBalance}
              />
            ) : null}
          </>
        ) : null}

        {state.kind === 'point' ? (
          <>
            <Field label="Firma">
              {(id) => (
                <Select
                  id={id}
                  value={firmId}
                  onChange={setFirmId}
                  placeholder="Firmaga bog‘lanmagan"
                  options={app.catalog.firms.map((firm) => ({ value: firm.id, label: firm.name }))}
                />
              )}
            </Field>
            <Checkbox
              label="Daromad statistikasiga kirmasin"
              checked={excludeFromRevenue}
              onChange={setExcludeFromRevenue}
            />
          </>
        ) : null}

        {state.kind === 'category' ? (
          <Field label="Turi">
            {(id) => (
              <Select
                id={id}
                value={categoryKind}
                onChange={(value) => setCategoryKind(value as Category['kind'])}
                options={[
                  { value: 'expense', label: 'Chiqim' },
                  { value: 'income', label: 'Kirim' },
                  { value: 'both', label: 'Ikkalasi' },
                ]}
              />
            )}
          </Field>
        ) : null}

        {state.kind === 'category' ? (
          <div className="field">
            <span className="field__label">Ikonka</span>
            <div className="icon-picker" role="radiogroup" aria-label="Ikonka">
              <button
                type="button"
                role="radio"
                aria-checked={categoryIcon === ''}
                className={`icon-picker__item icon-picker__item--auto${categoryIcon === '' ? ' icon-picker__item--active' : ''}`}
                title="Nomiga qarab avtomatik"
                onClick={() => setCategoryIcon('')}
              >
                <CategoryIcon category={{ name, icon: null }} size={18} />
                <span>Avto</span>
              </button>
              {CATEGORY_ICON_CHOICES.map((choice) => (
                <button
                  key={choice.icon}
                  type="button"
                  role="radio"
                  aria-checked={categoryIcon === choice.icon}
                  className={`icon-picker__item${categoryIcon === choice.icon ? ' icon-picker__item--active' : ''}`}
                  title={choice.label}
                  aria-label={choice.label}
                  onClick={() => setCategoryIcon(choice.icon)}
                >
                  <Icon name={choice.icon} size={18} />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <Checkbox label="Faol" checked={active} onChange={setActive} />
        <FormError message={form.error} />
      </form>
    </Modal>
  );
}
