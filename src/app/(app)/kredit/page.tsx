'use client';

/**
 * Kreditlar bo'limi.
 *
 * Ikki savolga javob beradi: «umuman qancha qarz qoldi» va «har bir kredit
 * qanday to'lanyapti». Birinchisi tepadagi kesimlarda, ikkinchisi kredit
 * tanlanganda ochiladigan to'lovlar jadvalida.
 *
 * Bo'lim kassaga o'zi tegmaydi: to'lov kiritilganda chiqim yozuvi ochilishi
 * ixtiyoriy (formada belgilanadi). Shuning uchun bu yerdagi raqamlar
 * qarzning holati, kassaning emas.
 */

import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, IconButton, Spinner } from '@/components/ui';
import { formatHuman } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import { runningBalance } from '@/shared/credit';
import type { CreditGroup, CreditPayment, CreditSummary, CreditView } from '@/shared/types';
import { CreditForm } from './credit-form';
import { PaymentForm } from './payment-form';

function percent(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(0)}%`;
}

/** Kesim jadvali — qarz beruvchilar yoki valyutalar bo'yicha. */
function GroupTable({ rows, label }: { rows: readonly CreditGroup[]; label: string }) {
  if (rows.length === 0) return null;
  const money = (minor: number, currency: string): string =>
    formatMinor(minor, currency, { maxDecimals: 0 });

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{label}</th>
            <th className="align-right">Kredit</th>
            <th className="align-right">Olingan</th>
            <th className="align-right">To‘langan AQ</th>
            <th className="align-right">Foiz</th>
            <th className="align-right">Penya</th>
            <th className="align-right">Qolgan</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.key}-${row.currency}`}>
              <td>{row.key}</td>
              <td className="align-right">{row.count}</td>
              <td className="align-right">{money(row.principalMinor, row.currency)}</td>
              <td className="align-right">{money(row.paidPrincipalMinor, row.currency)}</td>
              <td className="align-right">{money(row.paidInterestMinor, row.currency)}</td>
              <td className="align-right">{money(row.paidPenaltyMinor, row.currency)}</td>
              <td className="align-right">{money(row.remainingPrincipalMinor, row.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Bitta kreditning to'lovlari — har qatorda o'shandan keyingi qoldiq. */
function Payments({
  credit,
  canDelete,
  onDelete,
}: {
  credit: CreditView;
  canDelete: boolean;
  onDelete: (payment: CreditPayment) => void;
}) {
  if (credit.payments.length === 0) {
    return <p className="panel__empty">Hozircha to‘lov yo‘q</p>;
  }
  const left = runningBalance(credit.principalMinor, credit.payments);
  const money = (minor: number): string => formatMinor(minor, credit.currency, { maxDecimals: 0 });
  const rows = [...credit.payments].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Sana</th>
            <th className="align-right">Asosiy qarz</th>
            <th className="align-right">Foiz</th>
            <th className="align-right">Penya</th>
            <th className="align-right">Jami</th>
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
              <td className="align-right">{money(payment.interestMinor)}</td>
              <td className="align-right">{money(payment.penaltyMinor)}</td>
              <td className="align-right">
                {money(payment.principalMinor + payment.interestMinor + payment.penaltyMinor)}
              </td>
              <td className="align-right">{money(left.get(payment.id) ?? 0)}</td>
              <td>
                {payment.note || (payment.batchId ? 'kassadan chiqim yozilgan' : '—')}
              </td>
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

export default function CreditPage() {
  const app = useApp();
  const { toast } = useToast();

  const [data, setData] = useState<CreditSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<CreditView | null | undefined>(undefined);
  const [paying, setPaying] = useState<CreditView | null>(null);
  const [removingCredit, setRemovingCredit] = useState<CreditView | null>(null);
  const [removingPayment, setRemovingPayment] = useState<CreditPayment | null>(null);

  const canEdit = app.allowed('credit', 'edit');
  const canCreate = app.allowed('credit', 'create');
  const canDelete = app.allowed('credit', 'delete');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await call('credit.list', {}));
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

  if (!app.allowed('credit', 'view')) {
    return <EmptyState title="Ruxsat yo‘q" hint="Kreditlarni ko‘rish huquqi berilmagan." />;
  }

  const credits = data?.credits ?? [];
  const lenders = [...new Set(credits.map((credit) => credit.lender.trim()).filter((name) => name !== ''))];
  const open = credits.find((credit) => credit.id === openId) ?? null;

  return (
    <>
      <div className="settings__head">
        <div>
          <h1 className="settings__section-title">Kreditlar</h1>
          <p className="settings__section-about">
            Qarzning holati. To‘lov kiritilganda kassadan chiqim yozuvi ochilishi ixtiyoriy.
          </p>
        </div>
        {canCreate ? (
          <Button variant="primary" onClick={() => setEditing(null)}>
            + Kredit
          </Button>
        ) : null}
      </div>

      {loading ? <Spinner label="Yuklanmoqda…" /> : null}

      {!loading && credits.length === 0 ? (
        <EmptyState title="Kredit yo‘q" hint="Birinchi kreditni qo‘shing." />
      ) : null}

      {!loading && data && credits.length > 0 ? (
        <>
          <Card title="Qarz beruvchilar bo‘yicha">
            <GroupTable rows={data.byLender} label="Qarz beruvchi" />
            {data.byCurrency.length > 1 ? (
              <>
                <p className="panel__foot">Valyutalar alohida — ularni bitta songa qo‘shib bo‘lmaydi.</p>
                <GroupTable rows={data.byCurrency} label="Valyuta" />
              </>
            ) : null}
          </Card>

          <Card title={`Kreditlar · ${credits.length} ta`}>
            <DataTable<CreditView>
              rows={credits}
              rowKey={(credit) => credit.id}
              empty={<EmptyState title="Kredit yo‘q" />}
              columns={[
                {
                  header: 'Nomi',
                  render: (credit) => (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setOpenId(openId === credit.id ? null : credit.id)}
                    >
                      {credit.name}
                    </button>
                  ),
                },
                { header: 'Qarz beruvchi', render: (credit) => credit.lender || '—' },
                {
                  header: 'Firma',
                  render: (credit) => app.firmById(credit.firmId)?.name ?? '—',
                },
                {
                  header: 'Olingan',
                  align: 'right',
                  render: (credit) => formatMinor(credit.principalMinor, credit.currency, { maxDecimals: 0 }),
                },
                {
                  header: 'Qolgan',
                  align: 'right',
                  render: (credit) =>
                    formatMinor(credit.totals.remainingPrincipalMinor, credit.currency, { maxDecimals: 0 }),
                },
                {
                  header: 'To‘langan',
                  align: 'right',
                  width: '90px',
                  render: (credit) => percent(credit.totals.progressPercent),
                },
                {
                  header: 'Qolgan oy',
                  align: 'right',
                  width: '90px',
                  render: (credit) => (credit.totals.monthsLeft === null ? '—' : credit.totals.monthsLeft),
                },
                {
                  header: 'Holat',
                  width: '110px',
                  render: (credit) => (
                    <Badge ok={credit.status === 'active'}>
                      {credit.status === 'active' ? 'To‘lanyapti' : 'Yopilgan'}
                    </Badge>
                  ),
                },
                {
                  header: '',
                  align: 'right',
                  width: '130px',
                  render: (credit) => (
                    <>
                      {canCreate ? (
                        <Button size="small" onClick={() => setPaying(credit)}>
                          To‘lov
                        </Button>
                      ) : null}
                      {canEdit ? (
                        <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(credit)} />
                      ) : null}
                      {canDelete ? (
                        <IconButton label="O‘chirish" icon="🗑" danger onClick={() => setRemovingCredit(credit)} />
                      ) : null}
                    </>
                  ),
                },
              ]}
            />
          </Card>

          {open ? (
            <Card
              title={`${open.name} · to‘lovlar`}
              actions={
                <Button size="small" onClick={() => setOpenId(null)}>
                  Yopish
                </Button>
              }
            >
              <p className="panel__foot">
                {open.contractNumber ? `Shartnoma ${open.contractNumber} · ` : ''}
                {open.lender ? `${open.lender} · ` : ''}
                {formatHuman(open.startDate)} dan
                {open.termMonths > 0 ? ` · ${open.termMonths} oy` : ''}
                {open.totals.lastPaymentDate
                  ? ` · oxirgi to‘lov ${formatHuman(open.totals.lastPaymentDate)}`
                  : ''}
              </p>
              <Payments credit={open} canDelete={canDelete} onDelete={setRemovingPayment} />
            </Card>
          ) : null}
        </>
      ) : null}

      {editing !== undefined ? (
        <CreditForm
          credit={editing}
          lenders={lenders}
          onClose={() => setEditing(undefined)}
          onSaved={load}
        />
      ) : null}

      {paying ? <PaymentForm credit={paying} onClose={() => setPaying(null)} onSaved={load} /> : null}

      {removingCredit ? (
        <ConfirmDialog
          title="Kreditni o‘chirish"
          message={`«${removingCredit.name}» va uning barcha to‘lov satrlari o‘chiriladi. Kassadagi chiqim yozuvlari o‘z joyida qoladi.`}
          confirmText="O‘chirish"
          onCancel={() => setRemovingCredit(null)}
          onConfirm={() => {
            const target = removingCredit;
            setRemovingCredit(null);
            void (async () => {
              try {
                await call('credit.delete', { id: target.id });
                toast('Kredit o‘chirildi', 'success');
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
              ? 'To‘lov va u bilan birga yozilgan kassadagi chiqim ham o‘chiriladi.'
              : 'To‘lov satri o‘chiriladi.'
          }
          confirmText="O‘chirish"
          onCancel={() => setRemovingPayment(null)}
          onConfirm={() => {
            const target = removingPayment;
            setRemovingPayment(null);
            void (async () => {
              try {
                await call('credit.deletePayment', { id: target.id });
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
