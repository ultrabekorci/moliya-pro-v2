'use client';

/**
 * Hisoblar — ma'lumotnoma va qoldiq bir joyda.
 *
 * Chapda hisoblar ro'yxati (qoldig'i bilan), o'ngda tanlangan hisobning
 * varaqasi: davr ko'rsatkichlari, qoldiq tarixi va so'nggi harakatlar.
 * Varaqa serverdan bitta chaqiruv bilan keladi (`tx.accountLedger`).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { BalanceHistory } from '@/components/charts';
import { CatalogEditor } from '@/components/catalog-editor';
import type { EditorState } from '@/components/catalog-editor';
import { Badge, Button, ConfirmDialog, EmptyState, Select, Spinner } from '@/components/ui';
import { formatHuman } from '@/shared/dates';
import { resolvePeriod } from '@/shared/dates';
import type { PeriodPreset } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import type { AccountLedger, TransactionKind } from '@/shared/types';

const KIND_LABELS: Record<TransactionKind, string> = {
  income: 'Kirim',
  expense: 'Chiqim',
  transfer: "O'tkazma",
};

const PERIOD_LABELS: Record<string, string> = {
  this_month: 'Shu oy',
  last_month: "O'tgan oy",
  this_quarter: 'Shu chorak',
  this_year: 'Shu yil',
  all: 'Butun davr',
};

const PERIODS = ['this_month', 'last_month', 'this_quarter', 'this_year', 'all'] as const;

const MOVE_LIMIT = 12;

/** Ro'yxatdagi kichik nishon — nomning bosh harflaridan. */
function badgeOf(name: string): string {
  const letters = name.replace(/[^\p{L}\p{N}]/gu, '');
  return (letters.slice(0, 3) || '—').toUpperCase();
}

export default function AccountsPage() {
  const app = useApp();
  const { toast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [ledger, setLedger] = useState<AccountLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  // Qoldiq ro'yxati katalog tartibida keladi, shuning uchun tanlov ham shundan.
  const rows = app.balances;
  const current = selectedId ?? rows[0]?.accountId ?? null;
  const account = app.accountById(current);

  const totalMinor = useMemo(
    () => rows.filter((row) => row.showInBalance).reduce((sum, row) => sum + row.baseBalanceMinor, 0),
    [rows],
  );

  const load = useCallback(async () => {
    if (!current) {
      setLedger(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const range = resolvePeriod(preset, app.today);
      const result = await call('tx.accountLedger', { accountId: current, range, limit: MOVE_LIMIT });
      setLedger(result);
    } catch (error) {
      toast(errorMessage(error), 'error');
      setLedger(null);
    } finally {
      setLoading(false);
    }
  }, [current, preset, app.today, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!app.allowed('catalog', 'view')) {
    return <EmptyState title="Ruxsat yo‘q" hint="Hisoblarni ko‘rish huquqi berilmagan." />;
  }

  if (rows.length === 0) {
    return (
      <EmptyState title="Hisoblar yo‘q" hint="Naqd, Uzcard, Bank, Dollar kassa… Sozlamalardan qo‘shing." />
    );
  }

  const canEdit = app.allowed('catalog', 'edit');
  const describe = (move: AccountLedger['moves'][number]): string => {
    if (move.kind === 'transfer') {
      const other = app.accountById(move.counterAccountId);
      return move.deltaMinor >= 0 ? `${other?.name ?? '—'} dan` : `${other?.name ?? '—'} ga`;
    }
    const named = move.kind === 'income' ? app.pointById(move.pointId) : app.categoryById(move.categoryId);
    return named?.name ?? (move.note.trim() || '—');
  };

  const periodLabel = PERIOD_LABELS[preset] ?? 'Davr';
  const netMinor = ledger ? ledger.closingMinor - ledger.openingMinor : 0;

  return (
    <div className="ledger">
      <aside className="ledger__list">
        <div className="ledger__list-head">
          <div className="ledger__list-top">
            <h1 className="ledger__title">Hisoblar</h1>
            {canEdit ? (
              <Button size="small" variant="primary" onClick={() => setEditor({ kind: 'account', account: null })}>
                + Hisob
              </Button>
            ) : null}
          </div>
          <span className="ledger__total-label">Jami · balansdagi hisoblar</span>
          <strong className="ledger__total">{formatMinor(totalMinor, app.baseCurrency, { maxDecimals: 0 })}</strong>
        </div>

        <div className="ledger__rows">
          {rows.map((row) => {
            const item = app.accountById(row.accountId);
            const active = item?.active !== false;
            return (
              <button
                key={row.accountId}
                type="button"
                className={`ledger__row${row.accountId === current ? ' ledger__row--current' : ''}`}
                aria-current={row.accountId === current ? 'true' : undefined}
                onClick={() => setSelectedId(row.accountId)}
              >
                <span className="ledger__badge">{badgeOf(row.name)}</span>
                <span className="ledger__row-text">
                  <strong className={`ledger__row-name${active ? '' : ' ledger__row-name--muted'}`}>{row.name}</strong>
                  <span className="ledger__row-meta">
                    {row.currency} · {row.showInBalance ? 'balansda' : 'balansda emas'}
                    {active ? '' : ' · nofaol'}
                  </span>
                </span>
                <span className={`ledger__row-value${row.balanceMinor < 0 ? ' ledger__row-value--negative' : ''}`}>
                  {formatMinor(row.balanceMinor, row.currency, { withSymbol: true })}
                </span>
              </button>
            );
          })}
        </div>

        <p className="ledger__list-foot">
          Tartib hisobning tartib raqami bo‘yicha — kirim formasidagi summalar to‘rida ham shu tartib.
        </p>
      </aside>

      <section className="ledger__detail">
        {!account ? (
          <EmptyState title="Hisob tanlanmagan" hint="Chapdagi ro‘yxatdan birini tanlang." />
        ) : (
          <>
            <div className="ledger__head">
              <div>
                <div className="ledger__head-title">
                  <h2 className="ledger__name">{account.name}</h2>
                  <Badge ok={account.active}>{account.active ? 'Faol' : 'Nofaol'}</Badge>
                  {account.showInBalance ? <span className="badge badge--muted">Balansda</span> : null}
                </div>
                <p className="ledger__meta">
                  {account.currency} · tartib {account.sortOrder}
                  {ledger?.firstDate ? ` · birinchi harakat ${formatHuman(ledger.firstDate)}` : ''}
                  {ledger ? ` · ${ledger.entryCount} tranzaksiya` : ''}
                </p>
              </div>

              <div className="ledger__head-actions">
                <Select
                  compact
                  value={preset}
                  onChange={(value) => setPreset(value as PeriodPreset)}
                  options={PERIODS.map((item) => ({ value: item, label: PERIOD_LABELS[item] ?? item }))}
                />
                {canEdit ? (
                  <>
                    <Button size="small" onClick={() => setEditor({ kind: 'account', account })}>
                      Tahrirlash
                    </Button>
                    <Button size="small" onClick={() => setDeactivating(true)}>
                      {account.active ? 'Nofaol qilish' : 'Faollashtirish'}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>

            {loading ? <Spinner label="Varaqa yuklanmoqda…" /> : null}

            {!loading && ledger ? (
              <>
                <div className="stat-grid stat-grid--4">
                  <div className="stat">
                    <span className="stat__label">Qoldiq · hozir</span>
                    <strong className="stat__value">
                      {/* Valyuta sarlavhada aytilgan — plitalarda faqat raqam,
                          shunda to'rttasi ham bir qatorga sig'adi. */}
                      {formatMinor(
                        rows.find((row) => row.accountId === account.id)?.balanceMinor ?? 0,
                        account.currency,
                        { maxDecimals: 0 },
                      )}
                    </strong>
                    <span className="stat__hint">
                      davr boshida {formatMinor(ledger.openingMinor, account.currency, { maxDecimals: 0 })}
                    </span>
                  </div>
                  <div className="stat">
                    <span className="stat__label">{periodLabel} kirimi</span>
                    <strong className="stat__value stat__value--income">
                      +{formatMinor(ledger.inMinor, account.currency, { maxDecimals: 0 })}
                    </strong>
                  </div>
                  <div className="stat">
                    <span className="stat__label">{periodLabel} chiqimi</span>
                    <strong className="stat__value stat__value--expense">
                      −{formatMinor(ledger.outMinor, account.currency, { maxDecimals: 0 })}
                    </strong>
                  </div>
                  <div className="stat">
                    <span className="stat__label">Sof o‘zgarish</span>
                    <strong
                      className={`stat__value${netMinor > 0 ? ' stat__value--income' : netMinor < 0 ? ' stat__value--expense' : ''}`}
                    >
                      {netMinor > 0 ? '+' : netMinor < 0 ? '−' : ''}
                      {formatMinor(Math.abs(netMinor), account.currency, { maxDecimals: 0 })}
                    </strong>
                    <span className="stat__hint">o‘tkazmalar ham hisobga kiradi</span>
                  </div>
                </div>

                <section className="panel">
                  <div className="panel__head">
                    <h3 className="panel__title">Qoldiq tarixi</h3>
                    <span className="panel__hint">harakat bo‘lgan kunlar</span>
                  </div>
                  <div className="panel__body">
                    <BalanceHistory points={ledger.history} currency={account.currency} />
                  </div>
                </section>

                <section className="panel">
                  <div className="panel__head">
                    <h3 className="panel__title">So‘nggi harakatlar</h3>
                    <Link className="panel__action" href="/tranzaksiyalar">
                      Tranzaksiyalarda ko‘rish →
                    </Link>
                  </div>
                  {ledger.moves.length === 0 ? (
                    <p className="panel__empty">Bu davrda harakat bo‘lmagan</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Sana</th>
                            <th>Tur</th>
                            <th>Tafsilot</th>
                            <th className="align-right">Summa</th>
                            <th className="align-right">Keyingi qoldiq</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ledger.moves.map((move) => (
                            <tr key={move.id}>
                              <td className="feed__date">{formatHuman(move.date)}</td>
                              <td>
                                <span className={`kind-tag kind-tag--${move.kind}`}>{KIND_LABELS[move.kind]}</span>
                              </td>
                              <td>{describe(move)}</td>
                              <td className="align-right">
                                <span className={`amount amount--${move.deltaMinor < 0 ? 'expense' : 'income'}`}>
                                  {move.deltaMinor < 0 ? '−' : '+'}
                                  {formatMinor(Math.abs(move.deltaMinor), account.currency, { maxDecimals: 0 })}
                                </span>
                              </td>
                              <td className="align-right feed__date">
                                {formatMinor(move.balanceAfterMinor, account.currency, { maxDecimals: 0 })}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            ) : null}
          </>
        )}
      </section>

      {editor ? (
        <CatalogEditor
          state={editor}
          onClose={() => {
            setEditor(null);
            void load();
          }}
        />
      ) : null}

      {deactivating && account ? (
        <ConfirmDialog
          title={account.active ? 'Hisobni nofaol qilish' : 'Hisobni faollashtirish'}
          message={
            account.active
              ? `«${account.name}» yangi tranzaksiyalarda tanlanmaydi. Eskilari va qoldiq o‘z joyida qoladi.`
              : `«${account.name}» yana yangi tranzaksiyalarda tanlanadigan bo‘ladi.`
          }
          confirmText={account.active ? 'Nofaol qilish' : 'Faollashtirish'}
          onCancel={() => setDeactivating(false)}
          onConfirm={() => {
            setDeactivating(false);
            void (async () => {
              try {
                await call('catalog.saveAccount', {
                  id: account.id,
                  name: account.name,
                  currency: account.currency,
                  showInBalance: account.showInBalance,
                  active: !account.active,
                });
                toast('Saqlandi', 'success');
                await app.refreshCatalog();
              } catch (error) {
                toast(errorMessage(error), 'error');
              }
            })();
          }}
        />
      ) : null}
    </div>
  );
}
