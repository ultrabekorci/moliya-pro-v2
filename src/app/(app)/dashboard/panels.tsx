'use client';

/**
 * Dashboard'ning ikkita yirik bo'lagi: yuqoridagi qoldiq lentasi va
 * pastdagi so'nggi tranzaksiyalar jadvali. Sahifaning o'zi ma'lumot yig'ish bilan
 * band bo'lgani uchun chizish shu yerga ajratilgan.
 */

import Link from 'next/link';
import { useApp } from '@/components/providers';
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';
import { formatMinor } from '@/shared/money';
import { formatHuman } from '@/shared/dates';
import type { AccountBalance, FirmCard, Transaction, TransactionKind } from '@/shared/types';
import type { Insight } from '@/shared/insights';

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
                {foreign ? (
                  <span className="hero__account-note">
                    ≈ {formatMinor(balance.baseBalanceMinor, baseCurrency, { maxDecimals: 0 })}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

/** So'nggi tranzaksiyalar — ro'yxatga o'tishning eng qisqa yo'li. */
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

  const KIND_ICON: Record<TransactionKind, IconName> = { income: 'arrowDown', expense: 'arrowUp', transfer: 'transactions' };

  return (
    <section className="card-x card-x--flush">
      <div className="card-x__head">
        <h2 className="card-x__title">So‘nggi tranzaksiyalar</h2>
        {rows.length > 0 ? <span className="count-pill">{rows.length}</span> : null}
        <Link className="card-x__action" href="/transactions">
          Barchasi
        </Link>
      </div>

      {loading ? (
        <p className="panel__empty">Yuklanmoqda…</p>
      ) : rows.length === 0 ? (
        <p className="panel__empty">Hozircha tranzaksiya yo‘q</p>
      ) : (
        <div className="table-wrap">
          <table className="table feed-table">
            <thead>
              <tr>
                <th>Tranzaksiya</th>
                <th>Tur</th>
                <th>Hisob</th>
                <th>Sana</th>
                <th className="align-right">Summa</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((tx) => (
                <tr key={tx.id}>
                  <td>
                    <span className="feed-cell">
                      <span className={`feed-cell__avatar feed-cell__avatar--${tx.kind}`}>
                        <Icon name={KIND_ICON[tx.kind]} size={16} />
                      </span>
                      <span className="feed-cell__text">
                        <strong>{describe(tx)}</strong>
                        {tx.note.trim() ? <span>{tx.note}</span> : null}
                      </span>
                    </span>
                  </td>
                  <td>
                    <span className={`kind-tag kind-tag--${tx.kind}`}>{KIND_LABELS[tx.kind]}</span>
                  </td>
                  <td>
                    <span className="feed-account">
                      <Icon name="card" size={15} />
                      {accountById(tx.accountId)?.name ?? '—'}
                    </span>
                  </td>
                  <td className="feed__date">{formatHuman(tx.date)}</td>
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

/**
 * «Diqqat» — avtomatik xulosalar.
 *
 * Har bir qatorda xulosa va uning raqamli asosi turadi: foydalanuvchi
 * «−34%» ni ko'rib, yonidagi ikkala summadan uni o'zi tekshira oladi.
 * Hech narsa topilmasa blok umuman ko'rsatilmaydi — bo'sh quti shovqin.
 */
export function InsightPanel({ items }: { items: readonly Insight[] }) {
  if (items.length === 0) return null;

  const mark: Record<Insight['tone'], string> = { good: '▲', warning: '!', neutral: '•' };

  return (
    <section className="card-x">
      <div className="card-x__head">
        <h2 className="card-x__title">Diqqat</h2>
      </div>
      <ul className="insights">
        {items.map((item) => (
          <li className={`insight insight--${item.tone}`} key={item.id}>
            <span className="insight__mark" aria-hidden="true">
              {mark[item.tone]}
            </span>
            <span className="insight__body">
              <strong className="insight__title">{item.title}</strong>
              <span className="insight__detail">{item.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Firma kartalari — bitta ustunli ro'yxat o'rniga.
 *
 * Firmaning kirimi o'zi bir narsani aytmaydi: xarajati katta bo'lsa, katta
 * kirim ham zarar bo'lishi mumkin. Shuning uchun kartada foyda va marja ham
 * bor — hisobotdagi jadval bilan bir xil hisobdan (umumiy xarajat
 * taqsimlangan holda).
 */
export function FirmCards({ cards, currency }: { cards: readonly FirmCard[]; currency: string }) {
  if (cards.length === 0) return <p className="viz__empty">Firmalar bo‘yicha ma’lumot yo‘q</p>;

  return (
    <div className="firm-cards">
      {cards.map((card) => (
        <div className="firm-card" key={card.id}>
          <span className="firm-card__name">{card.name}</span>
          <strong
            className={`firm-card__profit${card.profitMinor < 0 ? ' firm-card__profit--negative' : ''}`}
          >
            {formatMinor(card.profitMinor, currency, { maxDecimals: 0 })}
          </strong>
          <span className="firm-card__label">foyda</span>
          <dl className="firm-card__rows">
            <div>
              <dt>Kirim</dt>
              <dd>{formatMinor(card.incomeMinor, currency, { maxDecimals: 0 })}</dd>
            </div>
            <div>
              <dt>Chiqim</dt>
              <dd>{formatMinor(card.expenseMinor, currency, { maxDecimals: 0 })}</dd>
            </div>
            <div>
              <dt>Marja</dt>
              <dd>
                {card.marginPercent === null
                  ? '—'
                  : `${card.marginPercent.toFixed(1).replace('.', ',')}%`}
              </dd>
            </div>
          </dl>
        </div>
      ))}
    </div>
  );
}
