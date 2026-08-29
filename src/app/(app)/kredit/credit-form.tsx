'use client';

/**
 * Kredit qo'shish va tahrirlash.
 *
 * Qarz beruvchi — oddiy matn maydoni: kodda hech qanday bank nomi yo'q va
 * har bir tashkilot o'zinikini yozadi. Ilgari yozilgan nomlar `datalist`
 * bo'lib taklif qilinadi, ya'ni bir nom ikki xil yozilib ketmaydi.
 */

import { useState } from 'react';
import { call } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Button, Field, FormError, Modal, Select, useFormSubmit } from '@/components/ui';
import { minorToMajor, parseAmountToMinor } from '@/shared/money';
import type { Credit } from '@/shared/types';

export function CreditForm({
  credit,
  lenders,
  onClose,
  onSaved,
}: {
  credit: Credit | null;
  /** Ilgari yozilgan qarz beruvchilar — takrorlanishning oldini oladi. */
  lenders: readonly string[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const app = useApp();
  const { toast } = useToast();

  const [name, setName] = useState(credit?.name ?? '');
  const [contractNumber, setContractNumber] = useState(credit?.contractNumber ?? '');
  const [lender, setLender] = useState(credit?.lender ?? '');
  const [firmId, setFirmId] = useState(credit?.firmId ?? '');
  const [currency, setCurrency] = useState(credit?.currency ?? app.baseCurrency);
  const [principal, setPrincipal] = useState(
    credit ? String(minorToMajor(credit.principalMinor, credit.currency)) : '',
  );
  const [termMonths, setTermMonths] = useState(credit ? String(credit.termMonths) : '');
  const [startDate, setStartDate] = useState(credit?.startDate ?? app.today);
  const [status, setStatus] = useState(credit?.status ?? 'active');
  const [note, setNote] = useState(credit?.note ?? '');

  const form = useFormSubmit(async () => {
    await call('credit.save', {
      id: credit?.id ?? null,
      name,
      contractNumber,
      lender,
      firmId: firmId || null,
      currency,
      principalMinor: parseAmountToMinor(principal, currency),
      termMonths: Number(termMonths) || 0,
      startDate,
      status: status as Credit['status'],
      note,
    });
    toast(credit ? 'Kredit yangilandi' : 'Kredit qo‘shildi', 'success');
    await onSaved();
    onClose();
  });

  return (
    <Modal
      title={credit ? 'Kreditni tahrirlash' : 'Yangi kredit'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="credit-form" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="credit-form" onSubmit={form.submit}>
        <Field label="Nomi">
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
          <Field label="Qarz beruvchi" hint="Bank yoki boshqa tashkilot">
            {(id) => (
              <>
                <input
                  id={id}
                  className="input"
                  value={lender}
                  maxLength={100}
                  list="credit-lenders"
                  onChange={(event) => setLender(event.target.value)}
                />
                <datalist id="credit-lenders">
                  {lenders.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </>
            )}
          </Field>

          <Field label="Shartnoma raqami">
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
        </div>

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

          <Field label="Muddat (oy)" hint="Bo‘sh qoldirilsa muddat hisoblanmaydi">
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
        </div>

        <Field
          label="Firma"
          hint="Bo‘sh qoldirsangiz kredit birorta firmaga bog‘lanmaydi"
        >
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

        <Field label="Holat">
          {(id) => (
            <Select
              id={id}
              value={status}
              onChange={(value) => setStatus(value as Credit['status'])}
              options={[
                { value: 'active', label: 'To‘lanyapti' },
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
