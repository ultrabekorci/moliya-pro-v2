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
import { Button, ConfirmDialog, EmptyState, Select, Spinner } from '@/components/ui';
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
    return <EmptyState title="Ruxsat yo‘q" hint="Oylik ma’lumotini ko‘rish huquqi berilmagan." />;
  }

  // -- Ro'yxat ---------------------------------------------------------------

  if (!payroll) {
    const nextPeriod = list && list.length > 0 ? shiftMonth(list[0]!.period, 1) : monthOf(app.today);
    const money = (minor: number): string => formatMinor(minor, app.baseCurrency, { maxDecimals: 0 });

    return (
      <>
        <div className="settings__head">
          <div>
            <h1 className="settings__section-title">Oylik</h1>
            <p className="settings__section-about">
              Har oy uchun alohida jadval. Ochilganda faol xodimlar o‘zi tushadi, fiksli stavka to‘ldirilgan bo‘ladi.
            </p>
          </div>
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

        {!loading && list && list.length === 0 ? (
          <EmptyState
            title="Jadval yo‘q"
            hint="Birinchi oyni oching. Undan oldin Sozlamalar → Xodimlar (oylik) bo‘limiga odamlarni qo‘shing."
          />
        ) : null}

        {!loading && list && list.length > 0 ? (
          <section className="panel">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Oy</th>
                    <th>Holat</th>
                    <th className="align-right">Xodim</th>
                    <th className="align-right">Jami oylik</th>
                    <th className="align-right">Ushlab qolindi</th>
                    <th className="align-right">Olish kerak</th>
                    <th className="align-right">To‘langan</th>
                    <th className="align-right">Qolgan</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((item) => (
                    <tr key={item.id} className="payroll__row" onClick={() => void open(item.id)}>
                      <td>
                        <button type="button" className="link-button">
                          {formatMonth(item.period)}
                        </button>
                      </td>
                      <td>
                        <span className={`kind-tag${item.status === 'closed' ? '' : ' kind-tag--income'}`}>
                          {STATUS_LABELS[item.status] ?? item.status}
                        </span>
                      </td>
                      <td className="align-right feed__date">{item.employeeCount}</td>
                      <td className="align-right feed__date">{money(item.earnedMinor)}</td>
                      <td className="align-right feed__date">{money(item.deductedMinor)}</td>
                      <td className="align-right amount">{money(item.payableMinor)}</td>
                      <td className="align-right feed__date">{money(item.paidMinor)}</td>
                      <td className="align-right">
                        <span className={`amount${item.remainingMinor > 0 ? ' amount--expense' : ''}`}>
                          {money(item.remainingMinor)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </>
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

  return (
    <>
      <div className="settings__head">
        <div>
          <button type="button" className="link-button" onClick={() => setPayroll(null)}>
            ← Barcha oylar
          </button>
          <h1 className="settings__section-title">{formatMonth(payroll.period)}</h1>
          <p className="settings__section-about">
            {payroll.lines.length} xodim · {payroll.currency} ·{' '}
            {payroll.status === 'closed' ? 'jadval yopilgan, tahrirlanmaydi' : 'jadval ochiq'}
          </p>
        </div>
        {canEdit ? (
          <Button
            onClick={() => {
              void (async () => {
                try {
                  const next = payroll.status === 'draft' ? 'closed' : 'draft';
                  setPayroll(await call('payroll.setStatus', { id: payroll.id, status: next }));
                  await loadList();
                } catch (error) {
                  toast(errorMessage(error), 'error');
                }
              })();
            }}
          >
            {payroll.status === 'draft' ? 'Yopish' : 'Qaytadan ochish'}
          </Button>
        ) : null}
      </div>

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

      {editable ? (
        <div className="filters">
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

      {payroll.lines.some((line) => line.payments.length > 0) ? (
        <section className="panel">
          <div className="panel__head">
            <h2 className="panel__title">To‘lovlar</h2>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Sana</th>
                  <th>Xodim</th>
                  <th>Hisob</th>
                  <th>Izoh</th>
                  <th className="align-right">Summa</th>
                  <th className="align-right" />
                </tr>
              </thead>
              <tbody>
                {payroll.lines.flatMap((line) =>
                  line.payments.map((payment) => (
                    <tr key={payment.id}>
                      <td className="feed__date">{formatHuman(payment.date)}</td>
                      <td>{line.employeeName}</td>
                      <td>
                        {payment.accountId ? (app.accountById(payment.accountId)?.name ?? '—') : 'boshqa manba'}
                        {payment.batchId ? <span className="payroll-table__kind">chiqim yozildi</span> : null}
                      </td>
                      <td>{payment.note || '—'}</td>
                      <td className="align-right">
                        <span className="amount">{money(payment.amountMinor)}</span>
                      </td>
                      <td className="align-right">
                        {editable ? (
                          <Button
                            size="small"
                            onClick={() =>
                              setRemoving({ id: payment.id, label: `${line.employeeName} · ${money(payment.amountMinor)}` })
                            }
                          >
                            O‘chirish
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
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
    </>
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
