'use client';

/**
 * Dashboard'ning ikkita yirik bo'lagi: yuqoridagi qoldiq lentasi va
 * pastdagi so'nggi yozuvlar jadvali. Sahifaning o'zi ma'lumot yig'ish bilan
 * band bo'lgani uchun chizish shu yerga ajratilgan.
 */

import Link from 'next/link';
import { useApp } from '@/components/providers';
import { formatMinor } from '@/shared/money';
import { formatHuman } from '@/shared/dates';
import type { AccountBalance, Transaction, TransactionKind } from '@/shared/types';

const KIND_LABELS: Record<TransactionKind, string> = {
  income: 'Kirim',
  expense: 'Chiqim',
  transfer: "O'tkazma",
};

/**
 * Qoldiq lentasi — «Pulim qancha va qayerda?» degan savolga birinchi javob.
 *
 * Umumiy qoldiq hisobot valyutasida, hisoblar esa o'z valyutasida ko'rsatiladi:
 * ular boshqa-boshqa narsalar va bir ustunga qo'shib qo'yilsa chalg'itadi.
 */
export function BalanceHero({
  balances,
  baseCurrency,
  deltaLabel,
  deltaMinor,
  deltaPercent,
  meta,
}: {
  balances: readonly AccountBalance[];
  baseCurrency: string;
  deltaLabel: string;
  deltaMinor: number | null;
  deltaPercent: number | null;
  meta: string;
}) {
  const visible = balances.filter((balance) => balance.showInBalance);
  const total = visible.reduce((sum, balance) => sum + balance.baseBalanceMinor, 0);
  const currencies = new Set(visible.map((balance) => balance.currency));

  // Ulush faqat musbat qoldiqlardan hisoblanadi — manfiy hisob lentani buzmasin.
  const positiveTotal = visible.reduce((sum, b) => sum + Math.max(b.baseBalanceMinor, 0), 0) || 1;

  const arrow = deltaMinor === null ? '' : deltaMinor > 0 ? '▲ ' : deltaMinor < 0 ? '▼ ' : '';
  const deltaTone = deltaMinor === null || deltaMinor === 0 ? '' : deltaMinor > 0 ? ' hero__delta--up' : ' hero__delta--down';

  return (
    <section className="hero">
      <div className="hero__top">
        <div className="hero__main">
          <span className="hero__label">Umumiy qoldiq · hozir</span>
          <strong className="hero__value">{formatMinor(total, baseCurrency, { maxDecimals: 0 })}</strong>
          <span className="hero__meta">
            {visible.length} hisob · {currencies.size} valyuta{meta ? ` · ${meta}` : ''}
          </span>
        </div>

        {deltaMinor !== null ? (
          <div className="hero__side">
            <span className="hero__side-label">{deltaLabel}</span>
            <strong className={`hero__delta${deltaTone}`}>
              {arrow}
              {formatMinor(Math.abs(deltaMinor), baseCurrency, { maxDecimals: 0 })}
            </strong>
            {deltaPercent !== null ? (
              <span className="hero__side-hint">
                {deltaPercent > 0 ? '+' : ''}
                {deltaPercent.toFixed(1).replace('.', ',')}%
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {visible.length > 0 ? (
        <div className="hero__accounts">
          {visible.map((balance) => {
            const share = Math.max(0, Math.min(100, (Math.max(balance.baseBalanceMinor, 0) / positiveTotal) * 100));
            const foreign = balance.currency !== baseCurrency;
            return (
              <div className="hero__account" key={balance.accountId}>
                <span className="hero__account-name" title={balance.name}>
                  {balance.name}
                </span>
                <strong
                  className={`hero__account-value${balance.balanceMinor < 0 ? ' hero__account-value--negative' : ''}`}
                >
                  {formatMinor(balance.balanceMinor, balance.currency, { withSymbol: true })}
                </strong>
                <span className="hero__account-track">
                  <span className="hero__account-fill" style={{ width: `${share}%` }} />
                </span>
                <span className="hero__account-note">
                  {foreign
                    ? `≈ ${formatMinor(balance.baseBalanceMinor, baseCurrency, { maxDecimals: 0 })}`
                    : `${share.toFixed(0)}% ulush`}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

/** So'nggi yozuvlar — dashboarddan yozuvlarga o'tishning eng qisqa yo'li. */
export function RecentFeed({ rows, loading }: { rows: readonly Transaction[]; loading: boolean }) {
  const { accountById, pointById, categoryById } = useApp();

  const describe = (tx: Transaction): string => {
    if (tx.kind === 'transfer') {
      const target = accountById(tx.counterAccountId);
      return target ? `→ ${target.name}` : "O'tkazma";
    }
    const named = tx.kind === 'income' ? pointById(tx.pointId) : categoryById(tx.categoryId);
    return named?.name ?? (tx.note.trim() || '—');
  };

  return (
    <section className="panel">
      <div className="panel__head">
        <h2 className="panel__title">So‘nggi yozuvlar</h2>
        <Link className="panel__action" href="/yozuvlar">
          Barchasi →
        </Link>
      </div>

      {loading ? (
        <p className="panel__empty">Yuklanmoqda…</p>
      ) : rows.length === 0 ? (
        <p className="panel__empty">Hozircha yozuv yo‘q</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Sana</th>
                <th>Tur</th>
                <th>Nuqta / kategoriya</th>
                <th>Hisob</th>
                <th className="align-right">Summa</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((tx) => (
                <tr key={tx.id}>
                  <td className="feed__date">{formatHuman(tx.date)}</td>
                  <td>
                    <span className={`kind-tag kind-tag--${tx.kind}`}>{KIND_LABELS[tx.kind]}</span>
                  </td>
                  <td>{describe(tx)}</td>
                  <td>{accountById(tx.accountId)?.name ?? '—'}</td>
                  {/* Rang `td` da emas, `span` da: `.table td` rang qoidasi
                      klass bo'yicha ustunroq va uni bosib ketardi. */}
                  <td className="align-right">
                    <span className={`amount amount--${tx.kind}`}>
                      {formatMinor(tx.amountMinor, tx.currency, { withSymbol: true })}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
