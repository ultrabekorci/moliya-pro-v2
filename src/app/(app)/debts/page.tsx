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
import type React from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Button, ConfirmDialog, EmptyState, IconButton, Modal, Spinner } from '@/components/ui';
import { Icon } from '@/components/icons';
import { shortMoney } from '../dashboard/widgets';
import { formatHuman } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import { dueDateOf, runningBalance } from '@/shared/debt';
import type { DebtDirection, DebtPayment, DebtSummary, DebtView } from '@/shared/types';
import { DebtForm, DIRECTION_LABELS } from './debt-form';
import { PaymentForm } from './payment-form';

const TABS: { id: DebtDirection | 'all'; label: string }[] = [
  { id: 'all', label: 'Hammasi' },
  { id: 'payable', label: DIRECTION_LABELS.payable },
  { id: 'receivable', label: DIRECTION_LABELS.receivable },
];

type StatusFilter = 'open' | 'overdue' | 'closed' | 'all';
const STATUS: { id: StatusFilter; label: string }[] = [
  { id: 'open', label: 'Ochiq' },
  { id: 'overdue', label: 'Kechikkan' },
  { id: 'closed', label: 'Yopilgan' },
  { id: 'all', label: 'Hammasi' },
];

const money = (minor: number, currency: string): string => formatMinor(minor, currency, { maxDecimals: 0 });

/** Muddat yorlig'i. Yopilgan qarzda kun sanalmaydi. */
function deadlineOf(debt: DebtView): { text: string; tone: 'danger' | 'warn' | 'muted' | 'ok' | 'none' } {
  if (debt.status !== 'active' || debt.totals.remainingPrincipalMinor <= 0) {
    const last = debt.totals.lastPaymentDate;
    return { text: last ? `Yopilgan · ${formatHuman(last)}` : 'Yopilgan', tone: 'ok' };
  }
  const days = debt.totals.daysLeft;
  if (days === null) return { text: 'Muddatsiz', tone: 'none' };
  if (debt.totals.overdue) return { text: `${Math.abs(days)} kun kechikdi`, tone: 'danger' };
  if (days === 0) return { text: 'Bugun', tone: 'warn' };
  if (days <= 30) return { text: `${days} kun qoldi`, tone: 'warn' };
  return { text: `${days} kun qoldi`, tone: 'muted' };
}

function isClosed(debt: DebtView): boolean {
  return debt.status !== 'active' || debt.totals.remainingPrincipalMinor <= 0;
}

/** Yuqoridagi asosiy raqamlar. */
function Overview({ data }: { data: DebtSummary }) {
  const active = data.debts.filter((debt) => !isClosed(debt));
  const overdue = active.filter((debt) => debt.totals.overdue);
  const soon = active.filter(
    (debt) => !debt.totals.overdue && debt.totals.daysLeft !== null && debt.totals.daysLeft <= 30,
  );
  const sumBy = (rows: DebtView[]): string =>
    [...rows.reduce((map, d) => map.set(d.currency, (map.get(d.currency) ?? 0) + d.totals.remainingPrincipalMinor), new Map<string, number>())]
      .map(([currency, minor]) => shortMoney(minor, currency))
      .join(' · ') || '0';

  return (
    <div className="debt-kpis">
      {data.positions.map((p) => (
        <div className="debt-kpi debt-kpi--payable" key={`pay-${p.currency}`}>
          <span className="debt-kpi__icon"><Icon name="arrowDown" size={18} /></span>
          <span className="debt-kpi__label">Biz qarzdormiz · {p.currency}</span>
          <strong className="debt-kpi__value">{shortMoney(p.payableMinor, p.currency)}</strong>
        </div>
      ))}
      {data.positions.map((p) => (
        <div className="debt-kpi debt-kpi--receivable" key={`rec-${p.currency}`}>
          <span className="debt-kpi__icon"><Icon name="arrowUp" size={18} /></span>
          <span className="debt-kpi__label">Bizga qarzdor · {p.currency}</span>
          <strong className="debt-kpi__value">{shortMoney(p.receivableMinor, p.currency)}</strong>
        </div>
      ))}
      <div className={`debt-kpi${overdue.length ? ' debt-kpi--danger' : ''}`}>
        <span className="debt-kpi__icon"><Icon name="bell" size={18} /></span>
        <span className="debt-kpi__label">Kechikkan · {overdue.length} ta</span>
        <strong className="debt-kpi__value">{sumBy(overdue)}</strong>
      </div>
      <div className="debt-kpi debt-kpi--warn">
        <span className="debt-kpi__icon"><Icon name="calendar" size={18} /></span>
        <span className="debt-kpi__label">30 kun ichida · {soon.length} ta</span>
        <strong className="debt-kpi__value">{sumBy(soon)}</strong>
      </div>
    </div>
  );
}

/** Bitta qarz qatori: progress chizig'i bilan. */
function DebtRow({
  debt,
  onOpen,
  actions,
}: {
  debt: DebtView;
  onOpen: () => void;
  actions: React.ReactNode;
}) {
  const progress = Math.round(debt.totals.progressPercent ?? 0);
  const deadline = deadlineOf(debt);
  const closed = isClosed(debt);
  return (
    <div className={`debt-row${closed ? ' debt-row--closed' : ''}${debt.totals.overdue ? ' debt-row--overdue' : ''}`}>
      <button type="button" className="debt-row__main" onClick={onOpen}>
        <span className="debt-row__title">
          <strong>{debt.name}</strong>
          <span className={`debt-dir debt-dir--${debt.direction}`}>
            {debt.direction === 'payable' ? 'Biz qarzdormiz' : 'Bizga qarzdor'}
          </span>
        </span>
        <span className="debt-row__bar" aria-label={`${progress}% to‘langan`}>
          <span style={{ width: `${progress}%` }} />
        </span>
        <span className="debt-row__meta">
          <span>
            {money(debt.totals.paidPrincipalMinor, debt.currency)} / {money(debt.principalMinor, debt.currency)} · {progress}%
          </span>
          <span className={`debt-chip debt-chip--${deadline.tone}`}>{deadline.text}</span>
        </span>
      </button>
      <div className="debt-row__side">
        <span className="debt-row__left-label">Qolgan</span>
        <strong className="debt-row__left">{closed ? '—' : money(debt.totals.remainingPrincipalMinor, debt.currency)}</strong>
        <div className="debt-row__actions">{actions}</div>
      </div>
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
  const m = (minor: number): string => money(minor, debt.currency);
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
              <td className="align-right">{m(payment.principalMinor)}</td>
              {hasInterest ? <td className="align-right">{m(payment.interestMinor)}</td> : null}
              {hasInterest ? <td className="align-right">{m(payment.penaltyMinor)}</td> : null}
              <td className="align-right">{m(left.get(payment.id) ?? 0)}</td>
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
  const [status, setStatus] = useState<StatusFilter>('open');
  const [query, setQuery] = useState('');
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
    return <EmptyState title="Ruxsat yo‘q" />;
  }

  const all = data?.debts ?? [];
  const needle = query.trim().toLowerCase();
  const shown = all.filter((debt) => {
    if (tab !== 'all' && debt.direction !== tab) return false;
    if (status === 'open' && isClosed(debt)) return false;
    if (status === 'closed' && !isClosed(debt)) return false;
    if (status === 'overdue' && !debt.totals.overdue) return false;
    if (needle && !`${debt.counterparty} ${debt.name} ${debt.contractNumber ?? ''}`.toLowerCase().includes(needle)) return false;
    return true;
  });
  const counterparties = [
    ...new Set(all.map((debt) => debt.counterparty.trim()).filter((name) => name !== '')),
  ];
  const open = all.find((debt) => debt.id === openId) ?? null;

  // Kim bo'yicha guruhlash: kechikkanlar va qoldig'i kattalar tepada.
  const grouped = [...shown.reduce((map, debt) => {
    const key = debt.counterparty.trim() || debt.name;
    map.set(key, [...(map.get(key) ?? []), debt]);
    return map;
  }, new Map<string, DebtView[]>())]
    .map(([name, debts]) => {
      const sorted = [...debts].sort((x, y) =>
        Number(isClosed(x)) - Number(isClosed(y)) ||
        Number(y.totals.overdue) - Number(x.totals.overdue) ||
        (x.totals.daysLeft ?? 1e9) - (y.totals.daysLeft ?? 1e9));
      const totals = [...debts.reduce((m, d) => m.set(d.currency, (m.get(d.currency) ?? 0) + d.totals.remainingPrincipalMinor), new Map<string, number>())];
      return { name, debts: sorted, totals, overdue: debts.some((d) => d.totals.overdue), weight: debts.reduce((s, d) => s + d.totals.remainingPrincipalMinor, 0) };
    })
    .sort((x, y) => Number(y.overdue) - Number(x.overdue) || y.weight - x.weight);

  const counts: Record<StatusFilter, number> = {
    open: all.filter((d) => !isClosed(d) && (tab === 'all' || d.direction === tab)).length,
    overdue: all.filter((d) => d.totals.overdue && (tab === 'all' || d.direction === tab)).length,
    closed: all.filter((d) => isClosed(d) && (tab === 'all' || d.direction === tab)).length,
    all: all.filter((d) => tab === 'all' || d.direction === tab).length,
  };

  const rowActions = (debt: DebtView) => (
    <>
      {canCreate && !isClosed(debt) ? (
        <Button size="small" variant="primary" onClick={() => setPaying(debt)}>
          {debt.direction === 'receivable' ? 'Qaytardi' : 'To‘lov'}
        </Button>
      ) : null}
      {canEdit ? <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(debt)} /> : null}
      {canDelete ? <IconButton label="O‘chirish" icon="🗑" danger onClick={() => setRemovingDebt(debt)} /> : null}
    </>
  );

  return (
    <>
      <div className="settings__head">
        <div>
          <h1 className="settings__section-title">Qarzlar</h1>
        </div>
        {canCreate ? (
          <Button variant="primary" onClick={() => setEditing(null)}>
            + Qarz
          </Button>
        ) : null}
      </div>

      {loading ? <Spinner label="Yuklanmoqda…" /> : null}

      {!loading && all.length === 0 ? <EmptyState title="Qarz yo‘q" /> : null}

      {!loading && data && all.length > 0 ? (
        <>
          <Overview data={data} />

          <div className="debt-toolbar">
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
            <div className="debt-filters">
              {STATUS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`debt-filter${status === item.id ? ' debt-filter--active' : ''}${item.id === 'overdue' && counts.overdue ? ' debt-filter--danger' : ''}`}
                  onClick={() => setStatus(item.id)}
                >
                  {item.label} <span>{counts[item.id]}</span>
                </button>
              ))}
            </div>
            <label className="debt-search">
              <Icon name="search" size={16} />
              <input placeholder="Bank, qarz nomi…" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>

          {grouped.length === 0 ? <EmptyState title="Mos qarz topilmadi" /> : null}

          <div className="debt-groups">
            {grouped.map((group) => (
              <section className="debt-group" key={group.name}>
                <header className="debt-group__head">
                  <span className="debt-group__avatar">{group.name.charAt(0).toUpperCase()}</span>
                  <span className="debt-group__name">
                    <strong>{group.name}</strong>
                    <span>{group.debts.length} ta qarz</span>
                  </span>
                  <span className="debt-group__total">
                    {group.totals.map(([currency, minor]) => (
                      <strong key={currency}>{money(minor, currency)}</strong>
                    ))}
                    <span>qolgan</span>
                  </span>
                </header>
                {group.debts.map((debt) => (
                  <DebtRow key={debt.id} debt={debt} onOpen={() => setOpenId(debt.id)} actions={rowActions(debt)} />
                ))}
              </section>
            ))}
          </div>

          {open ? (
            <Modal title={`${open.counterparty || open.name} · ${open.name}`} onClose={() => setOpenId(null)} wide>
              <div className="debt-detail">
                <div><span>Summa</span><strong>{money(open.principalMinor, open.currency)}</strong></div>
                <div><span>To‘langan</span><strong>{money(open.totals.paidPrincipalMinor, open.currency)}</strong></div>
                <div><span>Qolgan</span><strong>{money(open.totals.remainingPrincipalMinor, open.currency)}</strong></div>
                <div><span>Muddat</span><strong>{deadlineOf(open).text}</strong></div>
                {open.totals.paidInterestMinor > 0 ? (
                  <div><span>Foiz to‘langan</span><strong>{money(open.totals.paidInterestMinor, open.currency)}</strong></div>
                ) : null}
                {open.monthlyPlanMinor > 0 ? (
                  <div><span>Oylik reja</span><strong>{money(open.monthlyPlanMinor, open.currency)}</strong></div>
                ) : null}
              </div>
              <p className="panel__foot">
                {open.contractNumber ? `Shartnoma ${open.contractNumber} · ` : ''}
                {formatHuman(open.startDate)} dan
                {dueDateOf(open) ? ` · ${formatHuman(dueDateOf(open)!)} gacha` : ''}
              </p>
              <Payments debt={open} canDelete={canDelete} onDelete={setRemovingPayment} />
            </Modal>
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
