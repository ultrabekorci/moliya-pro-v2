'use client';

/**
 * Qarz qo'shish va tahrirlash.
 *
 * Bitta forma ikkala yo'nalish uchun: bank krediti ham, tanishdan olingan
 * pul ham, birovga berilgan qarz ham. Foiz va muddat ixtiyoriy — oddiy
 * qarzda ular bo'sh qoladi.
 *
 * Qarshi tomon erkin matn: kodda bank va odam farqlanmaydi. Ilgari
 * yozilganlari taklif qilinadi, ya'ni bir nom ikki xil yozilib ketmaydi.
 */

import { useState } from 'react';
import { call } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Button, Field, FormError, Modal, Select, useFormSubmit } from '@/components/ui';
import { minorToMajor, parseAmountToMinor } from '@/shared/money';
import type { Debt, DebtDirection } from '@/shared/types';

export const DIRECTION_LABELS: Record<DebtDirection, string> = {
  payable: 'Men qarzdorman',
  receivable: 'Menga qarzdor',
};

export function DebtForm({
  debt,
  counterparties,
  onClose,
  onSaved,
}: {
  debt: Debt | null;
  /** Ilgari yozilgan nomlar — takrorlanishning oldini oladi. */
  counterparties: readonly string[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const app = useApp();
  const { toast } = useToast();

  const [direction, setDirection] = useState<DebtDirection>(debt?.direction ?? 'payable');
  const [counterparty, setCounterparty] = useState(debt?.counterparty ?? '');
  const [name, setName] = useState(debt?.name ?? '');
  const [contractNumber, setContractNumber] = useState(debt?.contractNumber ?? '');
  const [firmId, setFirmId] = useState(debt?.firmId ?? '');
  const [currency, setCurrency] = useState(debt?.currency ?? app.baseCurrency);
  const [principal, setPrincipal] = useState(
    debt ? String(minorToMajor(debt.principalMinor, debt.currency)) : '',
  );
  const [startDate, setStartDate] = useState(debt?.startDate ?? app.today);
  const [dueDate, setDueDate] = useState(debt?.dueDate ?? '');
  const [termMonths, setTermMonths] = useState(debt && debt.termMonths > 0 ? String(debt.termMonths) : '');
  const [monthlyPlan, setMonthlyPlan] = useState(
    debt && debt.monthlyPlanMinor > 0 ? String(minorToMajor(debt.monthlyPlanMinor, debt.currency)) : '',
  );
  const [status, setStatus] = useState<Debt['status']>(debt?.status ?? 'active');
  const [note, setNote] = useState(debt?.note ?? '');

  const form = useFormSubmit(async () => {
    await call('debt.save', {
      id: debt?.id ?? null,
      direction,
      counterparty,
      name,
      contractNumber,
      firmId: firmId || null,
      currency,
      principalMinor: parseAmountToMinor(principal, currency),
      termMonths: Number(termMonths) || 0,
      startDate,
      dueDate: dueDate || null,
      monthlyPlanMinor: monthlyPlan.trim() === '' ? 0 : parseAmountToMinor(monthlyPlan, currency),
      status,
      note,
    });
    toast(debt ? 'Qarz yangilandi' : 'Qarz qo‘shildi', 'success');
    await onSaved();
    onClose();
  });

  return (
    <Modal
      title={debt ? 'Qarzni tahrirlash' : 'Yangi qarz'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="debt-form" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="debt-form" onSubmit={form.submit}>
        <Field label="Yo‘nalish">
          {(id) => (
            <Select
              id={id}
              value={direction}
              onChange={(value) => setDirection(value as DebtDirection)}
              options={[
                { value: 'payable', label: DIRECTION_LABELS.payable },
                { value: 'receivable', label: DIRECTION_LABELS.receivable },
              ]}
            />
          )}
        </Field>

        <Field label="Kim" hint="Bank, tashkilot yoki odam">
          {(id) => (
            <>
              <input
                id={id}
                className="input"
                value={counterparty}
                maxLength={100}
                list="debt-counterparties"
                onChange={(event) => setCounterparty(event.target.value)}
                required
              />
              <datalist id="debt-counterparties">
                {counterparties.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </>
          )}
        </Field>

        <Field label="Nomi" hint="Nima uchun: «Avtokredit», «Uyga qarz»…">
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

        <div className="form form--grid">
          <Field label="Summa">
            {(id) => (
              <input
                id={id}
                className="input"
                inputMode="decimal"
                value={principal}
                onChange={(event) => setPrincipal(event.target.value)}
                required
              />
            )}
          </Field>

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
        </div>

        <div className="form form--grid">
          <Field label="Boshlanish sanasi">
            {(id) => (
              <input
                id={id}
                className="input"
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                required
              />
            )}
          </Field>

          <Field label="Qaytarish sanasi" hint="Bo‘sh bo‘lsa muddatdan hisoblanadi">
            {(id) => (
              <input
                id={id}
                className="input"
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
              />
            )}
          </Field>
        </div>

        <div className="form form--grid">
          <Field label="Muddat (oy)" hint="Kreditda ishlatiladi, oddiy qarzda bo‘sh">
            {(id) => (
              <input
                id={id}
                className="input"
                inputMode="numeric"
                value={termMonths}
                onChange={(event) => setTermMonths(event.target.value)}
              />
            )}
          </Field>

          <Field label="Bu oyga reja" hint="Qancha to‘lash niyati bor">
            {(id) => (
              <input
                id={id}
                className="input"
                inputMode="decimal"
                value={monthlyPlan}
                onChange={(event) => setMonthlyPlan(event.target.value)}
              />
            )}
          </Field>
        </div>

        <div className="form form--grid">
          <Field label="Shartnoma raqami" hint="Bankda kerak, odamda odatda bo‘sh">
            {(id) => (
              <input
                id={id}
                className="input"
                value={contractNumber}
                maxLength={100}
                onChange={(event) => setContractNumber(event.target.value)}
              />
            )}
          </Field>

          <Field label="Firma" hint="Bo‘sh qoldirsangiz firmaga bog‘lanmaydi">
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
        </div>

        <Field label="Holat">
          {(id) => (
            <Select
              id={id}
              value={status}
              onChange={(value) => setStatus(value as Debt['status'])}
              options={[
                { value: 'active', label: 'Ochiq' },
                { value: 'closed', label: 'Yopilgan' },
              ]}
            />
          )}
        </Field>

        <Field label="Izoh">
          {(id) => (
            <input
              id={id}
              className="input"
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>

        <FormError message={form.error} />
      </form>
    </Modal>
  );
}
