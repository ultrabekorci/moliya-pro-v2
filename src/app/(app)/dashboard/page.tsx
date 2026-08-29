'use client';

/**
 * Dashboard: qoldiq lentasi, KPI plitalari, dinamika grafigi, kesimlar va
 * so'nggi yozuvlar. Ketma-ketlik bitta savolga bo'ysunadi — «pul qancha va
 * qayerda», keyin «davr ichida nima bo'ldi».
 *
 * Firma tanlovi katalogdan keladi — hech qanday firma nomi kodda yozilmagan.
 */

import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { BarList, ChangeList, StatTile, TrendChart } from '@/components/charts';
import { EmptyState, Select, Spinner } from '@/components/ui';
import { previousPeriod, resolvePeriod } from '@/shared/dates';
import type { PeriodPreset } from '@/shared/dates';
import { growthPercent } from '@/shared/stats';
import { buildInsights } from '@/shared/insights';
import { formatMinor } from '@/shared/money';
import type { DashboardStats, DateRange, Transaction } from '@/shared/types';
import { BalanceHero, FirmCards, InsightPanel, RecentFeed } from './panels';

const PERIOD_LABELS: Record<PeriodPreset, string> = {
  today: 'Bugun',
  this_month: 'Shu oy',
  last_month: "O'tgan oy",
  this_quarter: 'Shu chorak',
  this_year: 'Shu yil',
  last_year: "O'tgan yil",
  all: 'Butun davr',
  custom: 'Boshqa davr',
};

/** Kundalik to'rtta davr — almashtirgichda. Qolganlari yonidagi ro'yxatda. */
const TAB_PRESETS: PeriodPreset[] = ['this_month', 'last_month', 'this_quarter', 'this_year'];
const MORE_PRESETS: PeriodPreset[] = ['today', 'last_year', 'all', 'custom'];

const DELTA_LABELS: Partial<Record<PeriodPreset, string>> = {
  today: 'Bugungi o‘zgarish',
  this_month: 'Oy boshidan o‘zgarish',
  last_month: 'O‘tgan oydagi o‘zgarish',
  this_quarter: 'Chorak boshidan',
  this_year: 'Yil boshidan',
  last_year: 'O‘tgan yildagi o‘zgarish',
};

/** Foyda marjasi — foydaning kirimdagi ulushi. Kirim bo'lmasa ma'nosi yo'q. */
function margin(profitMinor: number, incomeMinor: number): number | null {
  return incomeMinor > 0 ? (profitMinor / incomeMinor) * 100 : null;
}

function percentText(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1).replace('.', ',')}%`;
}

const FEED_LIMIT = 6;

export default function DashboardPage() {
  const { catalog, today, baseCurrency, balances, allowed } = useApp();
  const { toast } = useToast();

  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [firmId, setFirmId] = useState('');
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [range, setRange] = useState<DateRange | null>(null);
  const [feed, setFeed] = useState<Transaction[]>([]);
  const [feedLoading, setFeedLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setFeedLoading(true);
    setError('');
    const resolved = resolvePeriod(preset, today, { start: customStart, end: customEnd });
    setRange(resolved);

    // So'nggi yozuvlar davrga bog'liq emas — ular «hozir nima bo'lyapti» ni
    // ko'rsatadi, shuning uchun faqat firma bo'yicha filtrlanadi.
    const feedPromise = call('tx.list', {
      filter: firmId ? { firmId } : {},
      limit: FEED_LIMIT,
      offset: 0,
    })
      .then((page) => setFeed(page.items))
      .catch(() => setFeed([]))
      .finally(() => setFeedLoading(false));

    try {
      const result = await call('tx.dashboard', {
        range: resolved,
        previousRange: previousPeriod(preset, resolved, today),
        firmId: firmId || null,
      });
      setStats(result);
    } catch (caught) {
      setError(errorMessage(caught));
      toast(errorMessage(caught), 'error');
    } finally {
      setLoading(false);
    }
    await feedPromise;
  }, [preset, firmId, customStart, customEnd, today, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!allowed('dashboard', 'view')) {
    return <EmptyState title="Ruxsat yo‘q" hint="Dashboardni ko‘rish huquqi berilmagan." />;
  }

  const currency = stats?.baseCurrency || baseCurrency;
  const visibleBalances = balances.filter((balance) => balance.showInBalance);
  const totalMinor = visibleBalances.reduce((sum, balance) => sum + balance.baseBalanceMinor, 0);

  // Davr bugun bilan tugamasa, joriy qoldiqqa nisbatan foiz chalg'itadi:
  // qoldiq «hozirgi», o'zgarish esa o'tmishdagi. Bunday holda foiz berilmaydi.
  const endsToday = range !== null && range.end >= today;
  const deltaMinor = stats ? stats.current.profitMinor : null;
  const opening = totalMinor - (deltaMinor ?? 0);
  const deltaPercent = endsToday && deltaMinor !== null && opening > 0 ? (deltaMinor / opening) * 100 : null;

  const currentMargin = stats ? margin(stats.current.profitMinor, stats.current.incomeMinor) : null;
  const previousMargin = stats ? margin(stats.previous.profitMinor, stats.previous.incomeMinor) : null;

  // Xulosalar klientda hisoblanadi: ma'lumot allaqachon kelgan, server bilan
  // yana bir marta gaplashishning hojati yo'q.
  const insights =
    stats && range
      ? buildInsights(stats, {
          today,
          range,
          money: (minor) => formatMinor(minor, currency, { maxDecimals: 0 }),
        })
      : [];

  return (
    <>
      <div className="page-head">
        <h1 className="page-head__title">Dashboard</h1>

        <div className="segmented" role="tablist" aria-label="Davr">
          {TAB_PRESETS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={preset === item}
              className={`segmented__item${preset === item ? ' segmented__item--active' : ''}`}
              onClick={() => setPreset(item)}
            >
              {PERIOD_LABELS[item]}
            </button>
          ))}
        </div>

        <div className="page-head__right">
          <Select
            compact
            value={MORE_PRESETS.includes(preset) ? preset : ''}
            onChange={(value) => {
              if (value) setPreset(value as PeriodPreset);
            }}
            placeholder="Boshqa davr"
            options={MORE_PRESETS.map((item) => ({ value: item, label: PERIOD_LABELS[item] }))}
          />
          <Select
            compact
            value={firmId}
            onChange={setFirmId}
            placeholder="Barcha firmalar"
            options={catalog.firms.filter((firm) => firm.active).map((firm) => ({ value: firm.id, label: firm.name }))}
          />
        </div>
      </div>

      {preset === 'custom' ? (
        <div className="filters__custom">
          <input
            className="input input--compact"
            type="date"
            value={customStart}
            onChange={(event) => setCustomStart(event.target.value)}
          />
          <span>—</span>
          <input
            className="input input--compact"
            type="date"
            value={customEnd}
            onChange={(event) => setCustomEnd(event.target.value)}
          />
        </div>
      ) : null}

      <BalanceHero
        balances={balances}
        baseCurrency={baseCurrency}
        deltaLabel={DELTA_LABELS[preset] ?? 'Davr ichidagi o‘zgarish'}
        deltaMinor={deltaMinor}
        deltaPercent={deltaPercent}
        meta={stats ? `${stats.transactionCount} yozuv` : ''}
      />

      {loading ? <Spinner label="Hisoblanmoqda…" /> : null}
      {!loading && error ? <EmptyState title="Ma’lumotni yuklab bo‘lmadi" hint={error} /> : null}

      {!loading && stats ? (
        <div className="dashboard__content">
          <div className="stat-grid stat-grid--4">
            <StatTile
              label="Kirim"
              valueMinor={stats.current.incomeMinor}
              currency={currency}
              deltaPercent={growthPercent(stats.current.incomeMinor, stats.previous.incomeMinor)}
            />
            <StatTile
              label="Chiqim"
              valueMinor={stats.current.expenseMinor}
              currency={currency}
              deltaPercent={growthPercent(stats.current.expenseMinor, stats.previous.expenseMinor)}
              inverse
            />
            <StatTile
              label="Foyda"
              valueMinor={stats.current.profitMinor}
              currency={currency}
              deltaPercent={growthPercent(stats.current.profitMinor, stats.previous.profitMinor)}
            />
            <StatTile
              label="Foyda marjasi"
              text={percentText(currentMargin)}
              hint={
                previousMargin === null
                  ? 'oldingi davrda kirim yo‘q'
                  : `oldingi davr ${percentText(previousMargin)}`
              }
            />
          </div>

          <InsightPanel items={insights} />

          <section className="panel">
            <div className="panel__head">
              <h2 className="panel__title">Kirim va chiqim dinamikasi</h2>
            </div>
            <div className="panel__body">
              <TrendChart points={stats.trend} currency={currency} />
            </div>
          </section>

          <section className="panel">
            <div className="panel__head">
              <h2 className="panel__title">Firmalar yakuni</h2>
              <span className="panel__hint">umumiy xarajat taqsimlangan holda</span>
            </div>
            <div className="panel__body">
              <FirmCards cards={stats.firmCards} currency={currency} />
            </div>
          </section>

          <div className="panel-grid">
            <section className="panel">
              <div className="panel__head">
                <h2 className="panel__title">Savdo nuqtalari — o‘zgarish</h2>
              </div>
              <div className="panel__body">
                <ChangeList
                  current={stats.byPoint}
                  previous={stats.previousByPoint}
                  currency={currency}
                  emptyText="Savdo nuqtalari bo‘yicha ma’lumot yo‘q"
                />
              </div>
            </section>
            <section className="panel">
              <div className="panel__head">
                <h2 className="panel__title">Chiqim kategoriyalari — o‘zgarish</h2>
              </div>
              <div className="panel__body">
                <ChangeList
                  current={stats.byCategory}
                  previous={stats.previousByCategory}
                  currency={currency}
                  emptyText="Kategoriyalar bo‘yicha ma’lumot yo‘q"
                  inverse
                />
              </div>
            </section>
          </div>

          <section className="panel">
            <div className="panel__head">
              <h2 className="panel__title">To‘lov usullari bo‘yicha kirim</h2>
            </div>
            <div className="panel__body">
              <BarList items={stats.byAccount} currency={currency} />
            </div>
          </section>

          <RecentFeed rows={feed} loading={feedLoading} />

          {/* Rang yagona ajratuvchi belgi bo'lib qolmasligi uchun raqamli xulosa matnda ham. */}
          <p className="dashboard__summary">
            Jami kirim: <strong>{formatMinor(stats.current.incomeMinor, currency, { maxDecimals: 0 })}</strong> · Jami
            chiqim: <strong>{formatMinor(stats.current.expenseMinor, currency, { maxDecimals: 0 })}</strong> · Valyuta:{' '}
            {currency}
          </p>
        </div>
      ) : null}
    </>
  );
}
