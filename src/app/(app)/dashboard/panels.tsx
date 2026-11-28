'use client';

/**
 * Dashboard'ning ikkita yirik bo'lagi: yuqoridagi qoldiq lentasi va
 * pastdagi so'nggi tranzaksiyalar jadvali. Sahifaning o'zi ma'lumot yig'ish bilan
 * band bo'lgani uchun chizish shu yerga ajratilgan.
 */

import Link from 'next/link';
import { useApp } from '@/components/providers';
import { Icon } from '@/components/icons';
import { AccountIcon, categoryIconOf } from '@/components/entity-icons';
import type { IconName } from '@/components/icons';
import { formatMinor } from '@/shared/money';
import { formatHuman } from '@/shared/dates';
import type { AccountBalance, DateRange, FirmCard, Transaction, TransactionKind } from '@/shared/types';
import type { Insight, InsightTone } from '@/shared/insights';
import { useEffect, useState } from 'react';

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

  const KIND_ICON: Record<TransactionKind, IconName> = { income: 'arrowUp', expense: 'arrowDown', transfer: 'transactions' };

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
                        <Icon
                          name={tx.kind === 'expense' ? categoryIconOf(categoryById(tx.categoryId)) : KIND_ICON[tx.kind]}
                          size={16}
                        />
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
                      <AccountIcon account={accountById(tx.accountId)} size={15} />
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
 * «Diqqat» — avtomatik xulosalar, interaktiv.
 *
 *  - karta bosilsa tegishli yozuvlar (yoki hisobot) ochiladi;
 *  - turi bo'yicha filtr: hammasi / ogohlantirishlar / ijobiy;
 *  - «×» bilan yopiladi — shu davr uchun brauzerda eslab qolinadi.
 * Hech narsa topilmasa blok umuman ko'rsatilmaydi — bo'sh quti shovqin.
 */
export function InsightPanel({
  items,
  range,
  periodKey,
}: {
  items: readonly Insight[];
  range: DateRange | null;
  periodKey: string;
}) {
  const storageKey = `moliya.insights.hidden.${periodKey}`;
  const [hidden, setHidden] = useState<string[]>([]);
  const [filter, setFilter] = useState<'all' | InsightTone>('all');

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      setHidden(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      setHidden([]);
    }
  }, [storageKey]);

  const persist = (next: string[]): void => {
    setHidden(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // brauzer saqlashni bloklagan bo'lishi mumkin
    }
  };

  if (items.length === 0) return null;

  const visible = items.filter((item) => !hidden.includes(item.id));
  const shown = visible.filter((item) => filter === 'all' || item.tone === filter);
  const count = (tone: InsightTone): number => visible.filter((item) => item.tone === tone).length;

  const hrefOf = (item: Insight): string | null => {
    if (!item.link) return null;
    if (item.link.to === 'reports') return '/reports';
    const query = new URLSearchParams({ kind: item.link.kind });
    if (item.link.pointId) query.set('point', item.link.pointId);
    if (item.link.categoryId) query.set('category', item.link.categoryId);
    if (range) {
      query.set('start', range.start);
      query.set('end', range.end);
    }
    return `/transactions?${query.toString()}`;
  };

  const TONE_ICON: Record<InsightTone, IconName> = { good: 'trending', warning: 'zap', neutral: 'sparkles' };
  const FILTERS: { id: 'all' | InsightTone; label: string; count: number }[] = [
    { id: 'all', label: 'Hammasi', count: visible.length },
    { id: 'warning', label: 'Ogohlantirish', count: count('warning') },
    { id: 'good', label: 'Ijobiy', count: count('good') },
    { id: 'neutral', label: 'Ma’lumot', count: count('neutral') },
  ];

  return (
    <section className="card-x insights-card">
      <div className="card-x__head">
        <span className="chip-icon chip-icon--sm tone-amber">
          <Icon name="bell" size={16} />
        </span>
        <h2 className="card-x__title">Diqqat</h2>
        <span className="count-pill">{visible.length}</span>
        <div className="insight-filters" role="tablist" aria-label="Xulosa turi">
          {FILTERS.filter((item) => item.id === 'all' || item.count > 0).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={`insight-filter insight-filter--${item.id}${filter === item.id ? ' insight-filter--active' : ''}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <span>{item.count}</span>
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="insights-card__empty">
          Hammasi ko‘rib chiqildi.{' '}
          {hidden.length > 0 ? (
            <button type="button" className="link-button" onClick={() => persist([])}>
              Yopilganlarni qaytarish ({hidden.length})
            </button>
          ) : null}
        </p>
      ) : (
        <ul className="insights">
          {shown.map((item) => {
            const href = hrefOf(item);
            const body = (
              <>
                <span className="insight__mark" aria-hidden="true">
                  <Icon name={TONE_ICON[item.tone]} size={15} />
                </span>
                <span className="insight__body">
                  <strong className="insight__title">{item.title}</strong>
                  <span className="insight__detail">{item.detail}</span>
                  {href ? (
                    <span className="insight__cta">
                      {item.link?.to === 'reports' ? 'Hisobotda ko‘rish' : 'Yozuvlarni ko‘rish'}
                      <Icon name="arrowUp" size={13} />
                    </span>
                  ) : null}
                </span>
              </>
            );
            return (
              <li className={`insight insight--${item.tone}${href ? ' insight--link' : ''}`} key={item.id}>
                {href ? (
                  <Link className="insight__link" href={href}>
                    {body}
                  </Link>
                ) : (
                  <div className="insight__link">{body}</div>
                )}
                <button
                  type="button"
                  className="insight__close"
                  aria-label="Yopish"
                  title="Yopish"
                  onClick={() => persist([...hidden, item.id])}
                >
                  <Icon name="close" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > 0 && hidden.length > 0 ? (
        <button type="button" className="link-button insights-card__restore" onClick={() => persist([])}>
          Yopilganlarni qaytarish ({hidden.length})
        </button>
      ) : null}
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
