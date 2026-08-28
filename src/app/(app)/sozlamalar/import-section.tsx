'use client';

/**
 * Fayldan import.
 *
 * Oqim ataylab ikki bosqichli: fayl tanlanganda hech narsa yozilmaydi, avval
 * nima bo'lishi ko'rsatiladi. Ilovada yo'q nomlar (xodim, ushlab qolish turi)
 * alohida ro'yxatda chiqadi va foydalanuvchi qaysilarini qo'shishni o'zi
 * belgilaydi — aks holda fayldagi kichik xato jimgina yangi yozuv yaratib
 * yuborardi.
 */

import { useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { Button, Card, Checkbox, EmptyState, Field, Select, Spinner } from '@/components/ui';
import type { ImportKind, ImportPreview, ImportResult, ReferenceKind } from '@/shared/api';

const KIND_LABELS: Record<ImportKind, string> = {
  payroll: 'Oylik jadvallari',
  transactions: 'Kirim / chiqim yozuvlari',
};

const REFERENCE_LABELS: Record<ReferenceKind, string> = {
  employee: 'Xodim',
  deductionType: 'Ushlab qolish turi',
  firm: 'Firma',
  point: 'Savdo nuqtasi',
  account: 'Hisob',
  category: 'Kategoriya',
};

/** Faylni base64 ga o'giradi — RPC JSON bo'lgani uchun shu ko'rinishda ketadi. */
async function toBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  // Katta fayl bir chaqiruvda stekni to'ldirmasligi uchun bo'laklab.
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

function download(fileName: string, content: string): void {
  const blob = new Blob([`\ufeff${content}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export function ImportSection() {
  const app = useApp();
  const { toast } = useToast();

  const [kind, setKind] = useState<ImportKind>('payroll');
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [extraMonths, setExtraMonths] = useState('0');
  const [notes, setNotes] = useState<string[]>([]);
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<ImportResult | null>(null);
  const [pointFirm, setPointFirm] = useState<Record<string, string>>({});
  const [currencies, setCurrencies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const refKey = (item: { kind: string; name: string }): string => `${item.kind}:${item.name}`;

  const reset = (): void => {
    setPreview(null);
    setResult(null);
    setChosen(new Set());
    setPointFirm({});
  };

  const pick = async (picked: File | null): Promise<void> => {
    reset();
    if (!picked) {
      setFile(null);
      return;
    }
    setBusy(true);
    try {
      const base64 = await toBase64(picked);
      setFile({ name: picked.name, base64 });
      const found = await call('import.preview', {
        kind,
        fileName: picked.name,
        fileBase64: base64,
        year: Number(period.slice(0, 4)) || undefined,
      });
      setPreview(found);
      // Standart holda hammasi belgilangan — odatda hammasi kerak bo'ladi.
      setChosen(new Set(found.missing.map(refKey)));
    } catch (error) {
      toast(errorMessage(error), 'error');
      setFile(null);
    } finally {
      setBusy(false);
    }
  };

  const run = async (): Promise<void> => {
    if (!file || !preview) return;
    setBusy(true);
    try {
      const applied = await call('import.apply', {
        kind,
        fileName: file.name,
        fileBase64: file.base64,
        year: Number(period.slice(0, 4)) || undefined,
        pointFirm: {
          // Taklif qilingani ham yuboriladi — foydalanuvchi tegmagan bo'lsa
          // ekranda ko'rgani bilan yozilgani bir xil bo'lishi kerak.
          ...(preview.firmSuggestions ?? {}),
          ...pointFirm,
        },
        accountCurrency: currencies,
        create: preview.missing.filter((item) => chosen.has(refKey(item))).map((item) => ({
          kind: item.kind,
          name: item.name,
        })),
      });
      setResult(applied);
      setPreview(null);
      toast('Import tugadi', 'success');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Fayldan import</h2>
          <p className="settings__section-about">
            Shablonni yuklab oling, to‘ldiring va qaytadan yuklang. Import qilishdan oldin nima
            qo‘shilishi ko‘rsatiladi.
          </p>
        </div>
      </div>

      <Card title="1-qadam · Shablon">
        <div className="form form--grid">
          <Field label="Nimani import qilamiz">
            {(id) => (
              <Select
                id={id}
                value={kind}
                onChange={(value) => {
                  setKind(value as ImportKind);
                  setFile(null);
                  reset();
                }}
                options={[
                  { value: 'payroll', label: KIND_LABELS.payroll },
                  { value: 'transactions', label: KIND_LABELS.transactions },
                ]}
              />
            )}
          </Field>

          {kind === 'payroll' ? (
            <>
              <Field label="Qaysi oy" hint="Shablon shu oy uchun tayyorlanadi">
                {(id) => (
                  <input
                    id={id}
                    className="input"
                    type="month"
                    value={period}
                    onChange={(event) => setPeriod(event.target.value)}
                  />
                )}
              </Field>

              <Field label="Qo‘shimcha oy" hint="Eski oy uchun to‘lov kelsa — o‘sha oy ham ustun bo‘ladi">
                {(id) => (
                  <Select
                    id={id}
                    value={extraMonths}
                    onChange={setExtraMonths}
                    options={['0', '1', '2', '3'].map((value) => ({
                      value,
                      label: value === '0' ? 'faqat shu oy' : `+${value} oldingi oy`,
                    }))}
                  />
                )}
              </Field>
            </>
          ) : null}
        </div>

        {notes.length > 0 ? (
          <div className="mail-test">
            <strong>Shablonni to‘ldirish</strong>
            {notes.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </div>
        ) : null}

        <Button
          onClick={() => {
            void (async () => {
              try {
                const found = await call('import.template', {
                  kind,
                  period,
                  extraMonths: Number(extraMonths),
                });
                download(found.fileName, found.content);
                setNotes(found.notes);
              } catch (error) {
                toast(errorMessage(error), 'error');
              }
            })();
          }}
        >
          Shablonni yuklab olish
        </Button>
      </Card>

      <Card title="2-qadam · Faylni yuklash">
        <p className="settings__section-about">
          `.xlsx` yoki `.csv`. Sizdagi tayyor fayl ham bo‘laveradi — shablon shart emas.
        </p>
        <input
          className="input"
          type="file"
          accept=".xlsx,.xlsm,.csv,.txt"
          onChange={(event) => void pick(event.target.files?.[0] ?? null)}
        />
        {file ? <p className="field__hint">Tanlandi: {file.name}</p> : null}
        {busy ? <Spinner label="Fayl o‘qilmoqda…" /> : null}
      </Card>

      {preview ? (
        <Card title="3-qadam · Tekshirib chiqing">
          <dl className="detail-list">
            {preview.summary.map((item) => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>

          {preview.errors.length > 0 ? (
            <div className="mail-test mail-test--fail">
              {preview.errors.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </div>
          ) : null}

          {preview.missing.length > 0 ? (
            <>
              <p className="settings__section-about">
                Faylda bor, ilovada yo‘q. Belgilanganlari qo‘shiladi; belgilanmagan xodimning satrlari
                o‘tkazib yuboriladi.
              </p>
              <div className="import-missing">
                {preview.missing.map((item) => (
                  <div className="import-missing__row" key={refKey(item)}>
                    <Checkbox
                      label={`${REFERENCE_LABELS[item.kind]}: ${item.name}${item.count > 1 ? ` · ${item.count} marta` : ''}${item.hint ? ` · ${item.hint}` : ''}`}
                      checked={chosen.has(refKey(item))}
                      onChange={(next) =>
                        setChosen((current) => {
                          const copy = new Set(current);
                          if (next) copy.add(refKey(item));
                          else copy.delete(refKey(item));
                          return copy;
                        })
                      }
                    />
                    {/* Hisobning valyutasi fayldan bilinmaydi — chet el
                        valyutasi bo'lsa shu yerda to'g'rilanadi. */}
                    {item.kind === 'account' ? (
                      <input
                        className="input import-missing__currency"
                        aria-label={`${item.name} valyutasi`}
                        value={currencies[item.name] ?? app.baseCurrency}
                        maxLength={3}
                        onChange={(event) =>
                          setCurrencies((current) => ({
                            ...current,
                            [item.name]: event.target.value.toUpperCase(),
                          }))
                        }
                      />
                    ) : null}

                    {/* Nuqtaning firmasi — nomiga qarab taklif qilinadi, lekin
                        bo'sh qoldirish ham to'g'ri: ba'zi nuqtalar hech qaysi
                        firmaga tegishli emas. */}
                    {item.kind === 'point' ? (
                      <select
                        className="input import-missing__firm"
                        aria-label={`${item.name} firmasi`}
                        value={pointFirm[item.name] ?? preview.firmSuggestions?.[item.name] ?? ''}
                        onChange={(event) =>
                          setPointFirm((current) => ({ ...current, [item.name]: event.target.value }))
                        }
                      >
                        <option value="">firmasiz</option>
                        {app.catalog.firms.map((firm) => (
                          <option key={firm.id} value={firm.id}>
                            {firm.name}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>
                ))}
              </div>

              <div className="filters">
                <Button size="small" onClick={() => setChosen(new Set(preview.missing.map(refKey)))}>
                  Hammasini belgilash
                </Button>
                <Button size="small" onClick={() => setChosen(new Set())}>
                  Belgini olib tashlash
                </Button>
              </div>
            </>
          ) : (
            <p className="settings__section-about">Yangi ma’lumotnoma yozuvi yo‘q — hammasi allaqachon bor.</p>
          )}

          {preview.warnings.length > 0 ? (
            <div className="mail-test">
              <strong>Diqqat ({preview.warnings.length})</strong>
              {preview.warnings.slice(0, 12).map((line) => (
                <span key={line}>{line}</span>
              ))}
              {preview.warnings.length > 12 ? <span>… yana {preview.warnings.length - 12} ta</span> : null}
            </div>
          ) : null}

          <div className="filters">
            <Button variant="primary" busy={busy} disabled={preview.errors.length > 0} onClick={() => void run()}>
              Import qilish
            </Button>
            <Button
              onClick={() => {
                setFile(null);
                reset();
              }}
            >
              Bekor qilish
            </Button>
          </div>
        </Card>
      ) : null}

      {result ? (
        <Card title="Tayyor">
          <dl className="detail-list">
            {result.created.length > 0 ? (
              <div>
                <dt>Qo‘shildi</dt>
                <dd>{result.created.map((item) => `${item.label}: ${item.count}`).join(' · ')}</dd>
              </div>
            ) : null}
            <div>
              <dt>Import qilindi</dt>
              <dd>{result.imported.map((item) => `${item.label}: ${item.count}`).join(' · ')}</dd>
            </div>
          </dl>

          {result.warnings.length > 0 ? (
            <div className="mail-test">
              <strong>Diqqat ({result.warnings.length})</strong>
              {result.warnings.slice(0, 12).map((line) => (
                <span key={line}>{line}</span>
              ))}
              {result.warnings.length > 12 ? <span>… yana {result.warnings.length - 12} ta</span> : null}
            </div>
          ) : null}
        </Card>
      ) : null}

      {!file && !result ? (
        <EmptyState title="Fayl tanlanmagan" hint="Yuqoridagi maydondan faylni tanlang." />
      ) : null}
    </>
  );
}
