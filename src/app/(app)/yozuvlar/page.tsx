'use client';

/**
 * Kirim / Chiqim / O'tkazma ro'yxati, balans paneli va kiritish formasi.
 *
 * Tahrirlash va o'chirish tugmalari HAR UCHALA bo'limda bir xil qoida bilan
 * ruxsatga qarab ko'rsatiladi; haqiqiy tekshiruv esa serverda.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  IconButton,
  Pager,
  Spinner,
} from '@/components/ui';
import { TransactionForm } from './transaction-form';
import { formatHuman } from '@/shared/dates';
import { formatMinor } from '@/shared/money';
import type { Page, TransactionBatch, TransactionKind } from '@/shared/types';

const KIND_LABELS: Record<TransactionKind, string> = {
  income: 'Kirim',
  expense: 'Chiqim',
  transfer: "O'tkazma",
};

const PAGE_SIZE = 50;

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
  const [page, setPage] = useState<Page<TransactionBatch> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<TransactionBatch | null>(null);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<TransactionBatch | null>(null);
  const [balanceDate, setBalanceDate] = useState(app.today);

  // Qidiruv har bosishda emas, to'xtagandan keyin yuboriladi.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const filter: Record<string, unknown> = { kinds: [kind] };
      if (debouncedSearch !== '') filter.search = debouncedSearch;
      if (start && end) filter.range = { start, end };
      else if (start) filter.range = { start, end: '2999-12-31' };
      else if (end) filter.range = { start: '1970-01-01', end };

      const result = await call('tx.listGrouped', {
        filter: filter as never,
        offset,
        limit: PAGE_SIZE,
      });
      setPage(result);
    } catch (error) {
      toast(errorMessage(error), 'error');
      setPage(null);
    } finally {
      setLoading(false);
    }
  }, [kind, debouncedSearch, start, end, offset, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const afterChange = useCallback(async () => {
    await Promise.all([load(), app.refreshBalances(balanceDate === app.today ? null : balanceDate)]);
  }, [load, app, balanceDate]);

  if (visibleKinds.length === 0) {
    return <EmptyState title="Ruxsat yo‘q" hint="Sizga yozuvlarni ko‘rish huquqi berilmagan." />;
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
    return batch.entries.map((entry) => app.accountById(entry.accountId)?.name ?? '—').join(', ');
  };

  return (
    <>
      <Card
        title="Hisoblar qoldig‘i"
        actions={
          <>
            <span className="card__hint">Sana:</span>
            <input
              className="input input--compact"
              type="date"
              value={balanceDate}
              max={app.today}
              onChange={(event) => {
                setBalanceDate(event.target.value);
                void app.refreshBalances(event.target.value || null);
              }}
            />
          </>
        }
      >
        {app.balances.filter((balance) => balance.showInBalance).length === 0 ? (
          <EmptyState title="Hisoblar yo‘q" hint="Sozlamalar → Hisoblar bo‘limidan qo‘shing." />
        ) : (
          <div className="balance-grid">
            {app.balances
              .filter((balance) => balance.showInBalance)
              .map((balance) => (
                <div className="balance" key={balance.accountId}>
                  <span className="balance__name">{balance.name}</span>
                  <strong
                    className={`balance__value${balance.balanceMinor < 0 ? ' balance__value--negative' : ''}`}
                  >
                    {formatMinor(balance.balanceMinor, balance.currency, { withSymbol: true })}
                  </strong>
                </div>
              ))}
          </div>
        )}
      </Card>

      <div className="toolbar">
        <div className="tabs" role="tablist">
          {visibleKinds.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={kind === item}
              className={`tab${kind === item ? ' tab--active' : ''}`}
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
          <Button variant="primary" onClick={() => setCreating(true)}>
            + {KIND_LABELS[kind]}
          </Button>
        ) : null}
      </div>

      <div className="filters">
        <input
          className="input input--compact"
          type="search"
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
            setOffset(0);
          }}
        >
          Tozalash
        </Button>
      </div>

      {loading ? (
        <Spinner />
      ) : (
        <>
          <DataTable<TransactionBatch>
            rows={page?.items ?? []}
            rowKey={(batch) => batch.batchId}
            empty={<EmptyState title="Yozuv topilmadi" hint="Filtrlarni o‘zgartiring yoki yangi yozuv qo‘shing." />}
            columns={[
              { header: 'Sana', width: '130px', render: (batch) => formatHuman(batch.date) },
              kind === 'income'
                ? { header: 'Savdo nuqtasi', render: (batch) => app.pointById(batch.pointId)?.name ?? '—' }
                : kind === 'expense'
                  ? { header: 'Kategoriya', render: (batch) => app.categoryById(batch.categoryId)?.name ?? '—' }
                  : { header: 'Yo‘nalish', render: (batch) => accountsOf(batch) },
              ...(kind === 'transfer'
                ? []
                : [{ header: 'Hisob', render: (batch: TransactionBatch) => accountsOf(batch) }]),
              {
                header: 'Summa',
                align: 'right' as const,
                render: (batch) => <span className={`amount amount--${batch.kind}`}>{amountOf(batch)}</span>,
              },
              { header: 'Izoh', render: (batch) => batch.note || '—' },
              ...(canEdit || canDelete
                ? [
                    {
                      header: '',
                      width: '90px',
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
          <Pager offset={offset} limit={PAGE_SIZE} total={page?.total ?? 0} onChange={setOffset} />
        </>
      )}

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
          title="Yozuvni o‘chirish"
          message={`${formatHuman(removing.date)} sanasidagi yozuv o‘chiriladi. Tarixda saqlanadi, lekin hisob-kitobga kirmaydi.`}
          confirmText="O'chirish"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            void (async () => {
              try {
                await call('tx.delete', { id: target.batchId });
                toast('Yozuv o‘chirildi', 'success');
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
