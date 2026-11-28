'use client';

/**
 * Oylik (ish haqi) bo'limi.
 *
 * Jadval Excel'dagi oylik varag'ining muqobili, lekin ikki joyi
 * umumlashtirilgan: ushlab qolish ustunlari sozlanadigan ro'yxatdan chiqadi,
 * oy ustunlari esa satrlarda uchragan davrlar bo'yicha o'zi hosil bo'ladi.
 *
 * Katak tahrirlansa — satr o'sha zahoti saqlanadi va butun jadval serverdan
 * qaytadan keladi, ya'ni ekrandagi «Jami» hech qachon eskirmaydi.
 */

import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Button, ConfirmDialog, EmptyState, IconButton, Select, Spinner } from '@/components/ui';
import { Icon } from '@/components/icons';
import { shortMoney } from '../dashboard/widgets';
import { formatMinor, minorToMajor, parseAmountToMinor } from '@/shared/money';
import { formatHuman } from '@/shared/dates';
import {
  computeLine,
  computeTotals,
  deductionOf,
  earnedForPeriod,
  formatMonth,
  monthOf,
  periodColumns,
  shiftMonth,
} from '@/shared/payroll';
import type { Employee, Payroll, PayrollLine, PayrollSummary } from '@/shared/types';
import { PaymentDialog } from './payment-dialog';

const STATUS_LABELS: Record<string, string> = { draft: 'Ochiq', closed: 'Yopilgan' };
const VIEW_KEY = 'moliya.payroll.view';

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = (parts[0]?.charAt(0) ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '');
  return letters.toUpperCase() || '?';
}

function StatusPill({ status }: { status: string }) {
  return <span className={`pay-pill pay-pill--${status}`}>{STATUS_LABELS[status] ?? status}</span>;
}

/** To'langan ulush chizig'i. */
function Progress({ paid, total }: { paid: number; total: number }) {
  const value = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
  return (
    <span className={`pay-progress${value >= 100 ? ' pay-progress--done' : ''}`} aria-label={`${value}% to‘langan`}>
      <span style={{ width: `${value}%` }} />
    </span>
  );
}

export default function PayrollPage() {
  const app = useApp();
  const { toast } = useToast();

  const [list, setList] = useState<PayrollSummary[] | null>(null);
  const [payroll, setPayroll] = useState<Payroll | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState<PayrollLine | null>(null);
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const [adding, setAdding] = useState('');
  const [staff, setStaff] = useState<Employee[]>([]);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [view, setView] = useState<'cards' | 'table'>('cards');

  useEffect(() => {
    try {
      if (window.localStorage.getItem(VIEW_KEY) === 'table') setView('table');
    } catch {
      // localStorage bloklangan bo'lishi mumkin.
    }
  }, []);

  const changeView = (mode: 'cards' | 'table'): void => {
    setView(mode);
    try {
      window.localStorage.setItem(VIEW_KEY, mode);
    } catch {
      // e'tiborsiz
    }
  };

  const canEdit = app.allowed('payroll', 'edit');
  const canCreate = app.allowed('payroll', 'create');

  const loadList = useCallback(async () => {
    try {
      setList(await call('payroll.list', {}));
    } catch (error) {
      toast(errorMessage(error), 'error');
      setList([]);
    }
  }, [toast]);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      await loadList();
      await call('payroll.employees', {})
        .then(setStaff)
        .catch(() => setStaff([]));
      setLoading(false);
    })();
  }, [loadList]);

  const open = useCallback(
    async (id: string) => {
      setLoading(true);
      try {
        setPayroll(await call('payroll.get', { id }));
      } catch (error) {
        toast(errorMessage(error), 'error');
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  if (!app.allowed('payroll', 'view')) {
    return <EmptyState title="Ruxsat yo‘q" />;
  }

  // -- Ro'yxat ---------------------------------------------------------------

  if (!payroll) {
    const nextPeriod = list && list.length > 0 ? shiftMonth(list[0]!.period, 1) : monthOf(app.today);
    const money = (minor: number): string => formatMinor(minor, app.baseCurrency, { maxDecimals: 0 });

    const latest = list?.[0];
    return (
      <div className="pay">
        <div className="pay-head">
          <h1 className="pay-head__title">Oylik</h1>
          {canCreate ? (
            <Button
              variant="primary"
              onClick={() => {
                void (async () => {
                  try {
                    const created = await call('payroll.create', { period: nextPeriod });
                    toast(`${formatMonth(created.period)} jadvali ochildi`, 'success');
                    await loadList();
                    setPayroll(created);
                  } catch (error) {
                    toast(errorMessage(error), 'error');
                  }
                })();
              }}
            >
              + {formatMonth(nextPeriod)}
            </Button>
          ) : null}
        </div>

        {loading ? <Spinner /> : null}

        {!loading && list && list.length === 0 ? <EmptyState title="Jadval yo‘q" /> : null}

        {!loading && latest ? (
          <button type="button" className="pay-hero" onClick={() => void open(latest.id)}>
            <span className="pay-hero__top">
              <span className="pay-hero__label">
                {formatMonth(latest.period)} · {latest.employeeCount} xodim
              </span>
              <StatusPill status={latest.status} />
            </span>
            <strong className="pay-hero__value">{shortMoney(latest.payableMinor, app.baseCurrency)}</strong>
            <span className="pay-hero__sub">olish kerak</span>
            <Progress paid={latest.paidMinor} total={latest.payableMinor} />
            <span className="pay-hero__stats">
              <span>
                <em>To‘langan</em>
                <b>{shortMoney(latest.paidMinor, app.baseCurrency)}</b>
              </span>
              <span>
                <em>Qolgan</em>
                <b className={latest.remainingMinor > 0 ? 'is-due' : 'is-done'}>
                  {shortMoney(latest.remainingMinor, app.baseCurrency)}
                </b>
              </span>
              <span>
                <em>Ushlab qolindi</em>
                <b>{shortMoney(latest.deductedMinor, app.baseCurrency)}</b>
              </span>
            </span>
          </button>
        ) : null}

        {!loading && list && list.length > 0 ? (
          <section className="tg-group">
            <span className="tg-group__label">Barcha oylar</span>
            <div className="tg-card">
              {list.map((item) => (
                <button key={item.id} type="button" className="tg-row" onClick={() => void open(item.id)}>
                  <span className={`tg-row__icon ${item.status === 'closed' ? 'settings-home__icon--slate' : 'settings-home__icon--teal'}`}>
                    <Icon name="calendar" size={19} />
                  </span>
                  <span className="tg-row__text">
                    <strong>{formatMonth(item.period)}</strong>
                    <span>
                      {item.employeeCount} xodim · {money(item.payableMinor)}
                    </span>
                  </span>
                  <span className="tg-row__end">
                    {item.remainingMinor > 0 ? (
                      <span className="tg-row__due">{money(item.remainingMinor)}</span>
                    ) : (
                      <span className="tg-row__done">
                        <Icon name="check" size={15} /> To‘langan
                      </span>
                    )}
                    <span className="tg-row__hint">{STATUS_LABELS[item.status] ?? item.status}</span>
                  </span>
                  <span className="settings-home__chev">
                    <Icon name="chevron" size={18} />
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    );
  }

  // -- Bitta oyning jadvali --------------------------------------------------

  const periods = periodColumns(payroll);
  const types = payroll.deductionTypes.filter(
    (type) => type.active || payroll.lines.some((line) => deductionOf(line, type.id) !== 0),
  );
  const totals = computeTotals(payroll.lines);
  const editable = canEdit && payroll.status === 'draft';
  const money = (minor: number): string => formatMinor(minor, payroll.currency, { maxDecimals: 0 });

  const inTable = new Set(payroll.lines.map((line) => line.employeeId));

  /** Kataklardan biri o'zgarganda butun satrni qaytadan yozamiz. */
  const saveCell = async (
    line: PayrollLine,
    change: { period?: string; deductionTypeId?: string },
    amountMinor: number,
  ): Promise<void> => {
    const earnings = line.earnings.map((item) => ({
      period: item.period,
      kind: item.kind,
      amountMinor: item.amountMinor,
      note: item.note,
    }));
    const deductions = types.map((type) => ({
      deductionTypeId: type.id,
      amountMinor: deductionOf(line, type.id),
    }));

    if (change.period) {
      // Bir oyda bir nechta qator bo'lishi mumkin (bonus) — birinchisini
      // yangilaymiz, qolganini qo'zg'atmaymiz.
      const index = earnings.findIndex((item) => item.period === change.period && item.kind === 'salary');
      if (index >= 0) earnings[index] = { ...earnings[index]!, amountMinor };
      else earnings.push({ period: change.period, kind: 'salary', amountMinor, note: '' });
    }
    if (change.deductionTypeId) {
      const index = deductions.findIndex((item) => item.deductionTypeId === change.deductionTypeId);
      if (index >= 0) deductions[index] = { ...deductions[index]!, amountMinor };
    }

    try {
      setPayroll(await call('payroll.saveLine', { lineId: line.id, earnings, deductions }));
    } catch (error) {
      toast(errorMessage(error), 'error');
      await open(payroll.id);
    }
  };

  const cell = (line: PayrollLine, value: number, change: { period?: string; deductionTypeId?: string }) => (
    <AmountCell
      value={value}
      currency={payroll.currency}
      disabled={!editable}
      onCommit={(next) => void saveCell(line, change, next)}
    />
  );

  const toggleStatus = (): void => {
    void (async () => {
      try {
        const next = payroll.status === 'draft' ? 'closed' : 'draft';
        setPayroll(await call('payroll.setStatus', { id: payroll.id, status: next }));
        await loadList();
      } catch (error) {
        toast(errorMessage(error), 'error');
      }
    })();
  };

  const payments = payroll.lines
    .flatMap((line) => line.payments.map((payment) => ({ line, payment })))
    .sort((x, y) => y.payment.date.localeCompare(x.payment.date));

  return (
    <div className="pay">
      <header className="settings-bar">
        <button type="button" className="settings-bar__back" aria-label="Barcha oylar" onClick={() => setPayroll(null)}>
          <Icon name="chevron" size={22} />
        </button>
        <h1 className="settings-bar__title">{formatMonth(payroll.period)}</h1>
        <StatusPill status={payroll.status} />
        {canEdit ? (
          <span className="settings-bar__end">
            <Button size="small" onClick={toggleStatus}>
              {payroll.status === 'draft' ? 'Yopish' : 'Qayta ochish'}
            </Button>
          </span>
        ) : null}
      </header>

      <div className="pay-summary">
        <div className="pay-summary__main">
          <span>Olish kerak</span>
          <strong>{money(totals.payableMinor)}</strong>
          <Progress paid={totals.paidMinor} total={totals.payableMinor} />
        </div>
        <div className="pay-summary__grid">
          <div>
            <span>Jami oylik</span>
            <b>{shortMoney(totals.earnedMinor, payroll.currency)}</b>
          </div>
          <div>
            <span>Ushlab qolindi</span>
            <b>{shortMoney(totals.deductedMinor, payroll.currency)}</b>
          </div>
          <div>
            <span>To‘langan</span>
            <b className="is-done">{shortMoney(totals.paidMinor, payroll.currency)}</b>
          </div>
          <div>
            <span>Qolgan</span>
            <b className={totals.remainingMinor > 0 ? 'is-due' : 'is-done'}>
              {shortMoney(totals.remainingMinor, payroll.currency)}
            </b>
          </div>
        </div>
      </div>

      <div className="pay-toolbar">
        <span className="tg-group__label">Xodimlar · {payroll.lines.length}</span>
        <div className="segmented" role="tablist" aria-label="Ko‘rinish">
          {(['cards', 'table'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={view === mode}
              className={`segmented__item${view === mode ? ' segmented__item--active' : ''}`}
              onClick={() => changeView(mode)}
            >
              {mode === 'cards' ? 'Kartochka' : 'Jadval'}
            </button>
          ))}
        </div>
      </div>

      {view === 'cards' ? (
        <div className="tg-card">
          {payroll.lines.length === 0 ? <p className="panel__empty">Jadvalda xodim yo‘q</p> : null}
          {payroll.lines.map((line) => {
            const t = computeLine(line);
            const expanded = openLine === line.id;
            return (
              <div key={line.id} className={`pay-emp${expanded ? ' pay-emp--open' : ''}`}>
                <button type="button" className="tg-row" onClick={() => setOpenLine(expanded ? null : line.id)}>
                  <span className="pay-emp__avatar">{initialsOf(line.employeeName)}</span>
                  <span className="tg-row__text">
                    <strong>
                      {line.employeeName}
                      {line.employeeKind === 'percent' ? <span className="payroll-table__kind">foizli</span> : null}
                    </strong>
                    <span>
                      {money(t.paidMinor)} / {money(t.payableMinor)}
                    </span>
                    <Progress paid={t.paidMinor} total={t.payableMinor} />
                  </span>
                  <span className="tg-row__end">
                    {t.remainingMinor > 0 ? (
                      <span className="tg-row__due">{money(t.remainingMinor)}</span>
                    ) : (
                      <span className="tg-row__done">
                        <Icon name="check" size={15} /> To‘langan
                      </span>
                    )}
                    <span className="tg-row__hint">{t.remainingMinor > 0 ? 'qolgan' : ''}</span>
                  </span>
                  <span className={`settings-home__chev pay-emp__chev`}>
                    <Icon name="chevron" size={18} />
                  </span>
                </button>
                {expanded ? (
                  <div className="pay-emp__body">
                    <span className="pay-emp__section">Hisoblangan</span>
                    {periods.map((period) => (
                      <label key={period} className="pay-field">
                        <span>{formatMonth(period)}</span>
                        {cell(line, earnedForPeriod(line, period), { period })}
                      </label>
                    ))}
                    {types.length > 0 ? <span className="pay-emp__section">Ushlab qolish</span> : null}
                    {types.map((type) => (
                      <label key={type.id} className="pay-field">
                        <span>{type.name}</span>
                        {cell(line, deductionOf(line, type.id), { deductionTypeId: type.id })}
                      </label>
                    ))}
                    <div className="pay-emp__totals">
                      <span>
                        Jami oylik <b>{money(t.earnedMinor)}</b>
                      </span>
                      <span>
                        Ushlab qolindi <b>{money(t.deductedMinor)}</b>
                      </span>
                      <span>
                        Olish kerak <b>{money(t.payableMinor)}</b>
                      </span>
                    </div>
                    {editable && t.remainingMinor > 0 ? (
                      <Button variant="primary" onClick={() => setPaying(line)}>
                        To‘lash · {money(t.remainingMinor)}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
      <section className="panel">
        <div className="table-wrap">
          <table className="table payroll-table">
            <thead>
              <tr>
                <th className="payroll-table__num">№</th>
                <th>F.I.SH</th>
                {types.map((type) => (
                  <th key={type.id} className="align-right">
                    {type.name}
                  </th>
                ))}
                <th className="align-right">Ushlab qolindi</th>
                {periods.map((period) => (
                  <th key={period} className="align-right">
                    {formatMonth(period)}
                  </th>
                ))}
                <th className="align-right">Jami oylik</th>
                <th className="align-right">Olish kerak</th>
                <th className="align-right">To‘langan</th>
                <th className="align-right">Qolgan</th>
                <th className="align-right" />
              </tr>
            </thead>
            <tbody>
              {payroll.lines.map((line, index) => {
                const line_totals = computeLine(line);
                return (
                  <tr key={line.id}>
                    <td className="payroll-table__num">{index + 1}</td>
                    <td>
                      <span className="payroll-table__name">{line.employeeName}</span>
                      {line.employeeKind === 'percent' ? <span className="payroll-table__kind">foizli</span> : null}
                    </td>
                    {types.map((type) => (
                      <td key={type.id} className="align-right">
                        {cell(line, deductionOf(line, type.id), { deductionTypeId: type.id })}
                      </td>
                    ))}
                    <td className="align-right feed__date">{money(line_totals.deductedMinor)}</td>
                    {periods.map((period) => (
                      <td key={period} className="align-right">
                        {cell(line, earnedForPeriod(line, period), { period })}
                      </td>
                    ))}
                    <td className="align-right feed__date">{money(line_totals.earnedMinor)}</td>
                    <td className="align-right amount">{money(line_totals.payableMinor)}</td>
                    <td className="align-right feed__date">{money(line_totals.paidMinor)}</td>
                    <td className="align-right">
                      <span className={`amount${line_totals.remainingMinor > 0 ? ' amount--expense' : ''}`}>
                        {money(line_totals.remainingMinor)}
                      </span>
                    </td>
                    <td className="align-right">
                      {editable ? (
                        <Button size="small" onClick={() => setPaying(line)}>
                          To‘lash
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              <tr className="table-total">
                <td className="payroll-table__num" />
                <td>Jami</td>
                {types.map((type) => (
                  <td key={type.id} className="align-right">
                    {money(payroll.lines.reduce((sum, line) => sum + deductionOf(line, type.id), 0))}
                  </td>
                ))}
                <td className="align-right">{money(totals.deductedMinor)}</td>
                {periods.map((period) => (
                  <td key={period} className="align-right">
                    {money(payroll.lines.reduce((sum, line) => sum + earnedForPeriod(line, period), 0))}
                  </td>
                ))}
                <td className="align-right">{money(totals.earnedMinor)}</td>
                <td className="align-right">{money(totals.payableMinor)}</td>
                <td className="align-right">{money(totals.paidMinor)}</td>
                <td className="align-right">{money(totals.remainingMinor)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      )}

      {editable ? (
        <div className="pay-add">
          <Select
            compact
            value={adding}
            onChange={setAdding}
            placeholder="Jadvalga xodim qo‘shish"
            options={staff
              .filter((employee) => employee.active && !inTable.has(employee.id))
              .map((employee) => ({ value: employee.id, label: employee.name }))}
          />
          <Button
            disabled={adding === ''}
            onClick={() => {
              void (async () => {
                try {
                  setPayroll(await call('payroll.addLine', { payrollId: payroll.id, employeeId: adding }));
                  setAdding('');
                } catch (error) {
                  toast(errorMessage(error), 'error');
                }
              })();
            }}
          >
            Qo‘shish
          </Button>
        </div>
      ) : null}

      {payments.length > 0 ? (
        <section className="tg-group">
          <span className="tg-group__label">To‘lovlar · {payments.length}</span>
          <div className="tg-card">
            {payments.map(({ line, payment }) => (
              <div key={payment.id} className="tg-row tg-row--static">
                <span className="tg-row__icon settings-home__icon--green">
                  <Icon name="banknote" size={18} />
                </span>
                <span className="tg-row__text">
                  <strong>{line.employeeName}</strong>
                  <span>
                    {formatHuman(payment.date)} ·{' '}
                    {payment.accountId ? (app.accountById(payment.accountId)?.name ?? '—') : 'boshqa manba'}
                    {payment.batchId ? ' · chiqim yozildi' : ''}
                    {payment.note ? ` · ${payment.note}` : ''}
                  </span>
                </span>
                <span className="tg-row__end">
                  <span className="tg-row__amount">{money(payment.amountMinor)}</span>
                </span>
                {editable ? (
                  <IconButton
                    label="O‘chirish"
                    icon="🗑"
                    danger
                    onClick={() =>
                      setRemoving({ id: payment.id, label: `${line.employeeName} · ${money(payment.amountMinor)}` })
                    }
                  />
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {paying ? (
        <PaymentDialog
          line={paying}
          currency={payroll.currency}
          onClose={() => setPaying(null)}
          onPaid={(next: Payroll) => {
            setPayroll(next);
            setPaying(null);
            void loadList();
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title="To‘lovni o‘chirish"
          message={`${removing.label} — to‘lov o‘chiriladi. Kassadan yozilgan chiqim ham birga o‘chadi.`}
          confirmText="O'chirish"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            void (async () => {
              try {
                setPayroll(await call('payroll.deletePayment', { id: target.id }));
                toast('To‘lov o‘chirildi', 'success');
                await loadList();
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

/**
 * Summani tahrirlaydigan katak.
 *
 * Yozayotganda satr saqlanmaydi — fokus ketganda yoki Enter bosilganda,
 * va faqat qiymat haqiqatan o'zgargan bo'lsa.
 */
function AmountCell({
  value,
  currency,
  disabled,
  onCommit,
}: {
  value: number;
  currency: string;
  disabled: boolean;
  onCommit: (amountMinor: number) => void;
}) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);

  const shown = editing ? text : value === 0 ? '' : String(minorToMajor(value, currency));

  const commit = (): void => {
    setEditing(false);
    const trimmed = text.trim();
    const next = trimmed === '' ? 0 : parseAmountToMinor(trimmed, currency);
    if (next !== value) onCommit(next);
  };

  if (disabled) {
    return <span className="feed__date">{value === 0 ? '—' : formatMinor(value, currency, { maxDecimals: 0 })}</span>;
  }

  return (
    <input
      className="input payroll-cell"
      placeholder="0"
      inputMode="decimal"
      value={shown}
      onFocus={() => {
        setEditing(true);
        setText(value === 0 ? '' : String(minorToMajor(value, currency)));
      }}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          setEditing(false);
          event.currentTarget.blur();
        }
      }}
    />
  );
}
