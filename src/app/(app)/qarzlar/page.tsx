'use client';

/**
 * Qarzlar bo'limi.
 *
 * Bitta joyda ikkala yo'nalish: biz qarzdormiz va bizga qarzdor. Bank
 * krediti ham shu yerda — u qarzning foizi va muddati bor turi, xolos.
 *
 * Bir joyda turgani muhim: bitta odam ikkala tomonda bo'lishi mumkin va
 * bir xil summa ikki ro'yxatda takrorlanib qolgani faqat shunda ko'rinadi.
 *
 * Bo'lim kassaga o'zi tegmaydi — to'lov kiritilganda yozuv ochilishi
 * ixtiyoriy. Shuning uchun bu yerdagi raqamlar qarzning holati.
 */

import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, IconButton, Spinner } from '@/components/ui';
import { formatHuman } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import { dueDateOf, runningBalance } from '@/shared/debt';
import type { DebtDirection, DebtGroup, DebtPayment, DebtSummary, DebtView } from '@/shared/types';
import { DebtForm, DIRECTION_LABELS } from './debt-form';
import { PaymentForm } from './payment-form';

const TABS: { id: DebtDirection | 'all'; label: string }[] = [
  { id: 'all', label: 'Hammasi' },
  { id: 'payable', label: DIRECTION_LABELS.payable },
  { id: 'receivable', label: DIRECTION_LABELS.receivable },
];

function percent(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(0)}%`;
}

/** «5 kun qoldi» yoki «12 kun kechikdi». */
function deadline(daysLeft: number | null, overdue: boolean): string {
  if (daysLeft === null) return '—';
  if (overdue) return `${Math.abs(daysLeft)} kun kechikdi`;
  return daysLeft === 0 ? 'bugun' : `${daysLeft} kun qoldi`;
}

/** Sof holat — valyuta bo'yicha alohida, chunki ularni qo'shib bo'lmaydi. */
function Positions({ rows }: { rows: DebtSummary['positions'] }) {
  if (rows.length === 0) return null;
  return (
    <div className="stat-grid">
      {rows.map((position) => (
        <div className="stat" key={position.currency}>
          <span className="stat__label">Sof holat · {position.currency}</span>
          <strong className={`stat__value ${position.netMinor < 0 ? 'stat__value--expense' : 'stat__value--income'}`}>
            {formatMinor(position.netMinor, position.currency, { maxDecimals: 0 })}
          </strong>
          <span className="stat__hint">
            Qarzdormiz {formatMinor(position.payableMinor, position.currency, { maxDecimals: 0 })} · bizga{' '}
            {formatMinor(position.receivableMinor, position.currency, { maxDecimals: 0 })}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Qarshi tomonlar kesimi. */
function GroupTable({ rows }: { rows: readonly DebtGroup[] }) {
  if (rows.length === 0) return null;
  const money = (minor: number, currency: string): string =>
    formatMinor(minor, currency, { maxDecimals: 0 });

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Kim</th>
            <th>Yo‘nalish</th>
            <th className="align-right">Soni</th>
            <th className="align-right">Summa</th>
            <th className="align-right">To‘langan</th>
            <th className="align-right">Qolgan</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.direction}-${row.currency}-${row.key}`}>
              <td>{row.key}</td>
              <td>{DIRECTION_LABELS[row.direction]}</td>
              <td className="align-right">{row.count}</td>
              <td className="align-right">{money(row.principalMinor, row.currency)}</td>
              <td className="align-right">{money(row.paidPrincipalMinor, row.currency)}</td>
              <td className="align-right">{money(row.remainingPrincipalMinor, row.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Bitta qarzning to'lovlari — har qatorda o'shandan keyingi qoldiq. */
function Payments({
  debt,
  canDelete,
  onDelete,
}: {
  debt: DebtView;
  canDelete: boolean;
  onDelete: (payment: DebtPayment) => void;
}) {
  if (debt.payments.length === 0) return <p className="panel__empty">Hozircha to‘lov yo‘q</p>;

  const left = runningBalance(debt.principalMinor, debt.payments);
  const money = (minor: number): string => formatMinor(minor, debt.currency, { maxDecimals: 0 });
  // Foiz/penya ustunlari faqat kerak bo'lganda — oddiy qarzda ular bo'sh.
  const hasInterest = debt.payments.some((row) => row.interestMinor !== 0 || row.penaltyMinor !== 0);
  const rows = [...debt.payments].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Sana</th>
            <th className="align-right">Asosiy qarz</th>
            {hasInterest ? <th className="align-right">Foiz</th> : null}
            {hasInterest ? <th className="align-right">Penya</th> : null}
            <th className="align-right">Qoldiq</th>
            <th>Izoh</th>
            {canDelete ? <th /> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((payment) => (
            <tr key={payment.id}>
              <td>{formatHuman(payment.date)}</td>
              <td className="align-right">{money(payment.principalMinor)}</td>
              {hasInterest ? <td className="align-right">{money(payment.interestMinor)}</td> : null}
              {hasInterest ? <td className="align-right">{money(payment.penaltyMinor)}</td> : null}
              <td className="align-right">{money(left.get(payment.id) ?? 0)}</td>
              <td>{payment.note || (payment.batchId ? 'kassaga yozilgan' : '—')}</td>
              {canDelete ? (
                <td className="align-right">
                  <IconButton label="O‘chirish" icon="🗑" danger onClick={() => onDelete(payment)} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DebtsPage() {
  const app = useApp();
  const { toast } = useToast();

  const [data, setData] = useState<DebtSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<DebtDirection | 'all'>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<DebtView | null | undefined>(undefined);
  const [paying, setPaying] = useState<DebtView | null>(null);
  const [removingDebt, setRemovingDebt] = useState<DebtView | null>(null);
  const [removingPayment, setRemovingPayment] = useState<DebtPayment | null>(null);

  const canEdit = app.allowed('debt', 'edit');
  const canCreate = app.allowed('debt', 'create');
  const canDelete = app.allowed('debt', 'delete');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await call('debt.list', {}));
    } catch (error) {
      toast(errorMessage(error), 'error');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!app.allowed('debt', 'view')) {
    return <EmptyState title="Ruxsat yo‘q" hint="Qarzlarni ko‘rish huquqi berilmagan." />;
  }

  const all = data?.debts ?? [];
  const shown = tab === 'all' ? all : all.filter((debt) => debt.direction === tab);
  const counterparties = [
    ...new Set(all.map((debt) => debt.counterparty.trim()).filter((name) => name !== '')),
  ];
  const open = all.find((debt) => debt.id === openId) ?? null;
  const groups = (data?.byCounterparty ?? []).filter((row) => tab === 'all' || row.direction === tab);

  return (
    <>
      <div className="settings__head">
        <div>
          <h1 className="settings__section-title">Qarzlar</h1>
          <p className="settings__section-about">
            Bank krediti ham, odamdan olingan pul ham, birovga berilgani ham shu yerda.
          </p>
        </div>
        {canCreate ? (
          <Button variant="primary" onClick={() => setEditing(null)}>
            + Qarz
          </Button>
        ) : null}
      </div>

      {loading ? <Spinner label="Yuklanmoqda…" /> : null}

      {!loading && all.length === 0 ? (
        <EmptyState title="Qarz yo‘q" hint="Birinchi qarzni qo‘shing." />
      ) : null}

      {!loading && data && all.length > 0 ? (
        <>
          <Positions rows={data.positions} />

          <div className="segmented" role="tablist" aria-label="Yo‘nalish">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`segmented__item${tab === item.id ? ' segmented__item--active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <Card title="Kim bo‘yicha">
            <GroupTable rows={groups} />
          </Card>

          <Card title={`Ro‘yxat · ${shown.length} ta`}>
            <DataTable<DebtView>
              rows={shown}
              rowKey={(debt) => debt.id}
              empty={<EmptyState title="Bu yo‘nalishda qarz yo‘q" />}
              columns={[
                {
                  header: 'Kim',
                  render: (debt) => (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setOpenId(openId === debt.id ? null : debt.id)}
                    >
                      {debt.counterparty || debt.name}
                    </button>
                  ),
                },
                { header: 'Nima uchun', render: (debt) => debt.name },
                {
                  header: 'Yo‘nalish',
                  width: '150px',
                  render: (debt) => DIRECTION_LABELS[debt.direction],
                },
                {
                  header: 'Summa',
                  align: 'right',
                  render: (debt) => formatMinor(debt.principalMinor, debt.currency, { maxDecimals: 0 }),
                },
                {
                  header: 'Qolgan',
                  align: 'right',
                  render: (debt) =>
                    formatMinor(debt.totals.remainingPrincipalMinor, debt.currency, { maxDecimals: 0 }),
                },
                {
                  header: 'To‘langan',
                  align: 'right',
                  width: '90px',
                  render: (debt) => percent(debt.totals.progressPercent),
                },
                {
                  header: 'Muddat',
                  width: '140px',
                  render: (debt) =>
                    debt.totals.overdue ? (
                      <span className="amount amount--expense">
                        {deadline(debt.totals.daysLeft, true)}
                      </span>
                    ) : (
                      deadline(debt.totals.daysLeft, false)
                    ),
                },
                {
                  header: 'Holat',
                  width: '100px',
                  render: (debt) => (
                    <Badge ok={debt.status === 'active'}>
                      {debt.status === 'active' ? 'Ochiq' : 'Yopilgan'}
                    </Badge>
                  ),
                },
                {
                  header: '',
                  align: 'right',
                  width: '150px',
                  render: (debt) => (
                    <>
                      {canCreate ? (
                        <Button size="small" onClick={() => setPaying(debt)}>
                          {debt.direction === 'receivable' ? 'Qaytardi' : 'To‘lov'}
                        </Button>
                      ) : null}
                      {canEdit ? (
                        <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(debt)} />
                      ) : null}
                      {canDelete ? (
                        <IconButton label="O‘chirish" icon="🗑" danger onClick={() => setRemovingDebt(debt)} />
                      ) : null}
                    </>
                  ),
                },
              ]}
            />
          </Card>

          {open ? (
            <Card
              title={`${open.counterparty || open.name} · to‘lovlar`}
              actions={
                <Button size="small" onClick={() => setOpenId(null)}>
                  Yopish
                </Button>
              }
            >
              <p className="panel__foot">
                {open.name}
                {open.contractNumber ? ` · shartnoma ${open.contractNumber}` : ''}
                {` · ${formatHuman(open.startDate)} dan`}
                {dueDateOf(open) ? ` · ${formatHuman(dueDateOf(open)!)} gacha` : ''}
                {open.monthlyPlanMinor > 0
                  ? ` · oylik reja ${formatMinor(open.monthlyPlanMinor, open.currency, { maxDecimals: 0 })}`
                  : ''}
                {open.totals.lastPaymentDate
                  ? ` · oxirgi to‘lov ${formatHuman(open.totals.lastPaymentDate)}`
                  : ''}
              </p>
              <Payments debt={open} canDelete={canDelete} onDelete={setRemovingPayment} />
            </Card>
          ) : null}
        </>
      ) : null}

      {editing !== undefined ? (
        <DebtForm
          debt={editing}
          counterparties={counterparties}
          onClose={() => setEditing(undefined)}
          onSaved={load}
        />
      ) : null}

      {paying ? <PaymentForm debt={paying} onClose={() => setPaying(null)} onSaved={load} /> : null}

      {removingDebt ? (
        <ConfirmDialog
          title="Qarzni o‘chirish"
          message={`«${removingDebt.counterparty || removingDebt.name}» va uning barcha to‘lov satrlari o‘chiriladi. Kassadagi yozuvlar o‘z joyida qoladi.`}
          confirmText="O‘chirish"
          onCancel={() => setRemovingDebt(null)}
          onConfirm={() => {
            const target = removingDebt;
            setRemovingDebt(null);
            void (async () => {
              try {
                await call('debt.delete', { id: target.id });
                toast('Qarz o‘chirildi', 'success');
                if (openId === target.id) setOpenId(null);
                await load();
              } catch (error) {
                toast(errorMessage(error), 'error');
              }
            })();
          }}
        />
      ) : null}

      {removingPayment ? (
        <ConfirmDialog
          title="To‘lovni o‘chirish"
          message={
            removingPayment.batchId
              ? 'To‘lov va u bilan birga yozilgan kassadagi yozuv ham o‘chiriladi.'
              : 'To‘lov satri o‘chiriladi.'
          }
          confirmText="O‘chirish"
          onCancel={() => setRemovingPayment(null)}
          onConfirm={() => {
            const target = removingPayment;
            setRemovingPayment(null);
            void (async () => {
              try {
                await call('debt.deletePayment', { id: target.id });
                toast('To‘lov o‘chirildi', 'success');
                await load();
              } catch (error) {
                toast(errorMessage(error), 'error');
              }
            })();
          }}
        />
      ) : null}
    </>
  );
}
