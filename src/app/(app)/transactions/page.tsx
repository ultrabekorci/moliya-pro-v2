'use client';

/**
 * Kirim / Chiqim / O'tkazma ro'yxati, balans paneli va kiritish formasi.
 *
 * Tahrirlash va o'chirish tugmalari HAR UCHALA bo'limda bir xil qoida bilan
 * ruxsatga qarab ko'rsatiladi; haqiqiy tekshiruv esa serverda.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import {
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  IconButton,
  Pager,
  Spinner,
} from '@/components/ui';
import { TransactionForm } from './transaction-form';
import { addDays, formatHuman } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import type { TransactionBatch, TransactionKind, TransactionPage } from '@/shared/types';
import { Icon } from '@/components/icons';
import { AccountIcon, categoryIconOf } from '@/components/entity-icons';
import type { IconName } from '@/components/icons';

const TONE_CYCLE = ['teal', 'amber', 'blue', 'rose'] as const;

const KIND_LABELS: Record<TransactionKind, string> = {
  income: 'Kirim',
  expense: 'Chiqim',
  transfer: "O'tkazma",
};

const PAGE_SIZE = 25;
const SIZE_KEY = 'moliya.tx.pageSize';
/** Kichik grafik uchun nuqtalar: oxirgi 30 kun, har 3 kunda bitta. */
const SPARK_POINTS = 11;
const SPARK_STEP = 3;

/** Hisob qoldig'ining kichik chizig'i. */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return null; // o'zgarmagan qoldiqqa chiziq kerak emas
  const span = max - min;
  const w = 96;
  const h = 34;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return (
    <svg className="balance__spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <path d={`${line} L${w},${h} L0,${h} Z`} className="balance__spark-fill" />
      <path d={line} className="balance__spark-line" />
    </svg>
  );
}

/** Hisob nomi bo'yicha doimiy rang — bir hisob har joyda bir xil rangda. */
function chipTone(name: string): string {
  const tones = ['teal', 'violet', 'blue', 'amber', 'rose', 'green'];
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return tones[h % tones.length]!;
}

export default function TransactionsPage() {
  const app = useApp();
  const { toast } = useToast();

  const visibleKinds = useMemo(
    () => (Object.keys(KIND_LABELS) as TransactionKind[]).filter((kind) => app.allowed(kind, 'view')),
    [app],
  );

  const [kind, setKind] = useState<TransactionKind>(visibleKinds[0] ?? 'income');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [offset, setOffset] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(SIZE_KEY));
      if ([10, 25, 50, 100].includes(saved)) setPageSize(saved);
    } catch {
      // localStorage bloklangan bo'lishi mumkin.
    }
  }, []);
  const [page, setPage] = useState<TransactionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<TransactionBatch | null>(null);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<TransactionBatch | null>(null);
  const [balanceDate, setBalanceDate] = useState(app.today);
  const [history, setHistory] = useState<Record<string, number[]>>({});
  const sparkEnd = balanceDate || app.today;
  useEffect(() => {
    let alive = true;
    const dates = Array.from({ length: SPARK_POINTS }, (_, i) => addDays(sparkEnd, -(SPARK_POINTS - 1 - i) * SPARK_STEP));
    void call('tx.balanceHistory', { dates })
      .then((out) => {
        if (alive) setHistory(out);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [sparkEnd]);
  /** Hisobotdan kelgan qo'shimcha filtr: firma / nuqta / kategoriya. */
  const [scope, setScope] = useState<{ firmId?: string; pointId?: string; categoryId?: string } | null>(null);

  // `?new=income|expense|transfer` — pastki menyudagi «+» tugmasidan: forma darhol ochiladi.
  const router = useRouter();
  const params = useSearchParams();
  const requestedNew = params.get('new');

  // Hisobotdan bosib kelinganda: `?kind=&start=&end=&firm=&point=&category=`.
  const drill = params.toString();
  useEffect(() => {
    if (requestedNew) return;
    const wantedKind = params.get('kind') as TransactionKind | null;
    const firm = params.get('firm');
    const point = params.get('point');
    const category = params.get('category');
    if (!wantedKind && !firm && !point && !category && !params.get('start')) return;
    if (wantedKind && visibleKinds.includes(wantedKind)) setKind(wantedKind);
    setStart(params.get('start') ?? '');
    setEnd(params.get('end') ?? '');
    setScope({
      ...(firm ? { firmId: firm } : {}),
      ...(point ? { pointId: point } : {}),
      ...(category ? { categoryId: category } : {}),
    });
    setOffset(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drill]);
  useEffect(() => {
    if (!requestedNew) return;
    const wanted = requestedNew as TransactionKind;
    if (visibleKinds.includes(wanted) && app.allowed(wanted, 'create')) {
      setKind(wanted);
      setOffset(0);
      setCreating(true);
    }
    router.replace('/transactions');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedNew]);

  // Qidiruv har bosishda emas, to'xtagandan keyin yuboriladi.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Faqat eng oxirgi so'rov javobi ekranga chiqadi: filtr tez almashganda
  // (masalan, dashboarddan havola bilan kelganda) eski javob kech kelib,
  // yangisining ustiga yozib qo'ymasin.
  const requestSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const filter: Record<string, unknown> = { kinds: [kind] };
      if (debouncedSearch !== '') filter.search = debouncedSearch;
      if (scope?.firmId) filter.firmId = scope.firmId;
      if (scope?.pointId) filter.pointId = scope.pointId;
      if (scope?.categoryId) filter.categoryId = scope.categoryId;
      if (start && end) filter.range = { start, end };
      else if (start) filter.range = { start, end: '2999-12-31' };
      else if (end) filter.range = { start: '1970-01-01', end };

      const result = await call('tx.listGrouped', {
        filter: filter as never,
        offset,
        limit: pageSize,
      });
      if (seq !== requestSeq.current) return;
      setPage(result);
    } catch (error) {
      if (seq !== requestSeq.current) return;
      toast(errorMessage(error), 'error');
      setPage(null);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [kind, debouncedSearch, start, end, offset, pageSize, scope, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const afterChange = useCallback(async () => {
    await Promise.all([load(), app.refreshBalances(balanceDate === app.today ? null : balanceDate)]);
  }, [load, app, balanceDate]);

  if (visibleKinds.length === 0) {
    return <EmptyState title="Ruxsat yo‘q" />;
  }

  const canEdit = app.allowed(kind, 'edit');
  const canDelete = app.allowed(kind, 'delete');

  const amountOf = (batch: TransactionBatch): string => {
    if (batch.kind === 'transfer') {
      const entry = batch.entries[0];
      if (!entry) return '—';
      const out = formatMinor(entry.amountMinor, entry.currency, { withSymbol: true });
      const inValue =
        entry.counterAmountMinor !== null && entry.counterAmountMinor !== undefined && entry.counterCurrency
          ? formatMinor(entry.counterAmountMinor, entry.counterCurrency, { withSymbol: true })
          : out;
      return out === inValue ? out : `${out} → ${inValue}`;
    }

    // Bir guruhda turli valyutalar bo'lishi mumkin — har birini alohida ko'rsatamiz.
    const byCurrency = new Map<string, number>();
    for (const entry of batch.entries) {
      byCurrency.set(entry.currency, (byCurrency.get(entry.currency) ?? 0) + entry.amountMinor);
    }
    return Array.from(byCurrency.entries())
      .map(([currency, minor]) => formatMinor(minor, currency, { withSymbol: true }))
      .join(' + ');
  };

  const accountsOf = (batch: TransactionBatch): string => {
    if (batch.kind === 'transfer') {
      const entry = batch.entries[0];
      if (!entry) return '—';
      return `${app.accountById(entry.accountId)?.name ?? '—'} → ${app.accountById(entry.counterAccountId)?.name ?? '—'}`;
    }
    // Foydalanuvchi tanlagan yo'l ko'rsatiladi: «Uzcard» deb kiritganini
    // ro'yxatda «Bank» bo'lib turishi chalkashtirardi.
    return batch.entries
      .map((entry) => app.accountById(entry.channelId ?? entry.accountId)?.name ?? '—')
      .join(', ');
  };

  /** Hisoblar — takrorlanmasdan, chip ko'rinishida. */
  const accountChips = (batch: TransactionBatch) => {
    const names = Array.from(
      new Set(batch.entries.map((entry) => app.accountById(entry.channelId ?? entry.accountId)?.name ?? '—')),
    );
    return (
      <span className="chip-list">
        {names.map((name) => (
          <span className={`mini-chip mini-chip--${chipTone(name)}`} key={name}>
            {name}
          </span>
        ))}
      </span>
    );
  };

  const KIND_ICON: Record<TransactionKind, IconName> = { income: 'arrowUp', expense: 'arrowDown', transfer: 'transactions' };
  const withAvatar = (batch: TransactionBatch, text: string) => (
    <span className="feed-cell">
      <span className={`feed-cell__avatar feed-cell__avatar--${batch.kind}`}>
        <Icon
          name={batch.kind === 'expense' ? categoryIconOf(app.categoryById(batch.categoryId)) : KIND_ICON[batch.kind]}
          size={15}
        />
      </span>
      <span className="feed-cell__text">
        <strong>{text}</strong>
      </span>
    </span>
  );

  return (
    <>
      <div className="page-head">
        <h1 className="page-head__title">Tranzaksiyalar</h1>
      </div>

      <section className="panel">
        <div className="panel__head">
          <h2 className="panel__title">Kassa qoldig‘i</h2>
          <span className="panel__hint">Sana:</span>
          <input
            className="input input--compact"
            type="date"
            value={balanceDate}
            max={app.today}
            aria-label="Qoldiq sanasi"
            onChange={(event) => {
              setBalanceDate(event.target.value);
              void app.refreshBalances(event.target.value || null);
            }}
          />
        </div>
        {app.balances.filter((balance) => balance.showInBalance).length === 0 ? (
          <EmptyState title="Kassa yo‘q" />
        ) : (
          <div className="balance-strip">
            {app.balances
              .filter((balance) => balance.showInBalance)
              .map((balance, index) => (
                <div className={`balance tone-${TONE_CYCLE[index % TONE_CYCLE.length]}`} key={balance.accountId}>
                  <span className="balance__top">
                    <span className="chip-icon chip-icon--sm">
                      <AccountIcon account={balance} size={20} />
                    </span>
                    <span className="balance__name">{balance.name}</span>
                  </span>
                  <Sparkline values={history[balance.accountId] ?? []} />
                  <strong
                    className={`balance__value${balance.balanceMinor < 0 ? ' balance__value--negative' : ''}`}
                  >
                    {balance.currency === 'UZS'
                      ? formatMinor(balance.balanceMinor, balance.currency)
                      : formatMinor(balance.balanceMinor, balance.currency, { withSymbol: true })}
                  </strong>
                  {balance.currency === 'UZS' ? <span className="balance__unit">so‘m</span> : null}
                </div>
              ))}
          </div>
        )}
      </section>

      <div className="toolbar">
        <div className="segmented segmented--lg" role="tablist">
          {visibleKinds.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={kind === item}
              className={`segmented__item${kind === item ? ' segmented__item--active' : ''}`}
              onClick={() => {
                setKind(item);
                setOffset(0);
              }}
            >
              {KIND_LABELS[item]}
            </button>
          ))}
        </div>
        {app.allowed(kind, 'create') ? (
          <span className="toolbar__end">
            <Button variant="primary" onClick={() => setCreating(true)}>
              + {KIND_LABELS[kind]}
            </Button>
          </span>
        ) : null}
      </div>

      <div className="filters">
        <input
          className="input input--compact filters__search"
          type="search"
          aria-label="Qidiruv"
          placeholder="Izoh, nuqta, kategoriya…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setOffset(0);
          }}
        />
        <input
          className="input input--compact"
          type="date"
          value={start}
          onChange={(event) => {
            setStart(event.target.value);
            setOffset(0);
          }}
        />
        <span>—</span>
        <input
          className="input input--compact"
          type="date"
          value={end}
          onChange={(event) => {
            setEnd(event.target.value);
            setOffset(0);
          }}
        />
        <Button
          onClick={() => {
            setSearch('');
            setStart('');
            setEnd('');
            setScope(null);
            setOffset(0);
          }}
        >
          Tozalash
        </Button>
        {scope && (scope.firmId || scope.pointId || scope.categoryId) ? (
          <button type="button" className="scope-chip" onClick={() => setScope(null)} title="Filtrni olib tashlash">
            {scope.pointId
              ? app.pointById(scope.pointId)?.name
              : scope.categoryId
                ? app.categoryById(scope.categoryId)?.name
                : app.catalog.firms.find((firm) => firm.id === scope.firmId)?.name}
            <Icon name="close" size={14} />
          </button>
        ) : null}

        {/* Yig'indi butun tanlov bo'yicha serverdan keladi — sahifadagi
            qatorlardan hisoblansa faqat ko'rinib turgan 50 tasi qo'shilardi. */}
        {page ? (
          <span className="filters__summary">
            Topildi: <strong>{page.total}</strong> tranzaksiya · jami{' '}
            <strong>{formatMinor(page.totalMinor, app.baseCurrency, { maxDecimals: 0 })}</strong>
          </span>
        ) : null}
      </div>

      <section className="panel">
        {loading ? (
          <Spinner />
        ) : (
          <>
            <div className="tg-tx-table">
              <DataTable<TransactionBatch>
                rows={page?.items ?? []}
                rowKey={(batch) => batch.batchId}
                empty={<EmptyState title="Tranzaksiya topilmadi" />}
                columns={[
                  {
                    header: 'Sana',
                    width: '140px',
                    render: (batch) => <span className="feed__date">{formatHuman(batch.date)}</span>,
                  },
                  kind === 'income'
                    ? {
                        header: 'Savdo nuqtasi',
                        render: (batch) => withAvatar(batch, app.pointById(batch.pointId)?.name ?? '—'),
                      }
                    : kind === 'expense'
                      ? {
                          header: 'Kategoriya',
                          render: (batch) => withAvatar(batch, app.categoryById(batch.categoryId)?.name ?? '—'),
                        }
                      : { header: 'Yo‘nalish', render: (batch) => withAvatar(batch, accountsOf(batch)) },
                  ...(kind === 'transfer'
                    ? []
                    : [{ header: 'Kassa', render: (batch: TransactionBatch) => accountChips(batch) }]),
                  {
                    header: 'Summa',
                    align: 'right' as const,
                    render: (batch) => <span className={`amount amount--${batch.kind}`}>{amountOf(batch)}</span>,
                  },
                  { header: 'Izoh', render: (batch) => batch.note || '—' },
                  ...(canEdit || canDelete
                    ? [
                        {
                          header: 'Amallar',
                          width: '96px',
                          align: 'right' as const,
                          render: (batch: TransactionBatch) => (
                            <div className="row-actions">
                              {canEdit ? (
                                <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(batch)} />
                              ) : null}
                              {canDelete ? (
                                <IconButton label="O'chirish" icon="🗑" danger onClick={() => setRemoving(batch)} />
                              ) : null}
                            </div>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
            <div className="tg-tx-cards">
              {(page?.items ?? []).length === 0 ? (
                <EmptyState title="Tranzaksiya topilmadi" />
              ) : (
                (page?.items ?? []).map((batch) => {
                  const title =
                    kind === 'income'
                      ? (app.pointById(batch.pointId)?.name ?? '—')
                      : kind === 'expense'
                        ? (app.categoryById(batch.categoryId)?.name ?? '—')
                        : accountsOf(batch);
                  const meta =
                    kind === 'transfer' ? formatHuman(batch.date) : `${accountsOf(batch)} · ${formatHuman(batch.date)}`;
                  return (
                    <div key={batch.batchId} className="tg-tx-card">
                      <div className="tg-tx-card__top">
                        <div className="tg-tx-card__main">
                          <span className="tg-tx-card__title">{title}</span>
                          <span className="tg-tx-card__meta">{meta}</span>
                        </div>
                        <span className={`tg-tx-card__amount tg-tx-card__amount--${batch.kind}`}>
                          {amountOf(batch)}
                        </span>
                      </div>
                      {batch.note ? <div className="tg-tx-card__note">{batch.note}</div> : null}
                      <div className="tg-tx-card__foot">
                        <span className="tg-tx-card__date">{formatHuman(batch.date)}</span>
                        {canEdit || canDelete ? (
                          <div className="tg-tx-card__actions">
                            {canEdit ? (
                              <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(batch)} />
                            ) : null}
                            {canDelete ? (
                              <IconButton label="O'chirish" icon="🗑" danger onClick={() => setRemoving(batch)} />
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
        <Pager
          offset={offset}
          limit={pageSize}
          total={page?.total ?? 0}
          onChange={setOffset}
          unit="ta tranzaksiya"
          onLimitChange={(next) => {
            setPageSize(next);
            setOffset(0);
            try {
              window.localStorage.setItem(SIZE_KEY, String(next));
            } catch {
              // e'tiborsiz
            }
          }}
        />
      </section>

      {creating || editing ? (
        <TransactionForm
          kind={editing?.kind ?? kind}
          batch={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={async () => {
            setCreating(false);
            setEditing(null);
            await afterChange();
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title="Tranzaksiyani o‘chirish"
          message={`${formatHuman(removing.date)} sanasidagi tranzaksiya o‘chiriladi. Tarixda saqlanadi, lekin hisob-kitobga kirmaydi.`}
          confirmText="O'chirish"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            void (async () => {
              try {
                await call('tx.delete', { id: target.batchId });
                toast('Tranzaksiya o‘chirildi', 'success');
                await afterChange();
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
