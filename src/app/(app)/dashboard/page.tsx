'use client';

/**
 * Dashboard: KPI plitalari, dinamika grafigi va kesimlar.
 * Firma tanlovi katalogdan keladi — hech qanday firma nomi kodda yozilmagan.
 */

import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import { BarList, StatTile, TrendChart } from '@/components/charts';
import { Card, EmptyState, Select, Spinner } from '@/components/ui';
import { PERIOD_PRESETS, previousPeriod, resolvePeriod } from '@/shared/dates';
import type { PeriodPreset } from '@/shared/dates';
import { growthPercent } from '@/shared/stats';
import { formatMinor } from '@/shared/money';
import type { DashboardStats } from '@/shared/types';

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

export default function DashboardPage() {
  const { catalog, today, baseCurrency, allowed } = useApp();
  const { toast } = useToast();

  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [firmId, setFirmId] = useState('');
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const range = resolvePeriod(preset, today, { start: customStart, end: customEnd });
    try {
      const result = await call('tx.dashboard', {
        range,
        previousRange: previousPeriod(preset, range, today),
        firmId: firmId || null,
      });
      setStats(result);
    } catch (caught) {
      setError(errorMessage(caught));
      toast(errorMessage(caught), 'error');
    } finally {
      setLoading(false);
    }
  }, [preset, firmId, customStart, customEnd, today, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!allowed('dashboard', 'view')) {
    return <EmptyState title="Ruxsat yo‘q" hint="Dashboardni ko‘rish huquqi berilmagan." />;
  }

  const currency = stats?.baseCurrency || baseCurrency;

  return (
    <>
      <div className="dashboard__hero">
        <div>
          <p className="dashboard__eyebrow">Moliyaviy markaz</p>
          <h1>Dashboard</h1>
          <p className="dashboard__lead">Biznesingizning bugungi holatini bir qarashda kuzating.</p>
        </div>
        <div className="dashboard__hero-mark" aria-hidden="true">↗</div>
      </div>
      <div className="dashboard__toolbar">
        <div className="dashboard__toolbar-copy">
          <span className="dashboard__toolbar-label">Ko‘rsatkichlar davri</span>
          <span className="dashboard__toolbar-hint">Taqqoslash avtomatik hisoblanadi</span>
        </div>
        <div className="filters">
        <Select
          compact
          value={preset}
          onChange={(value) => setPreset(value as PeriodPreset)}
          options={PERIOD_PRESETS.map((item) => ({ value: item, label: PERIOD_LABELS[item] }))}
        />
        <Select
          compact
          value={firmId}
          onChange={setFirmId}
          placeholder="Barcha firmalar"
          options={catalog.firms.filter((firm) => firm.active).map((firm) => ({ value: firm.id, label: firm.name }))}
        />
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
        </div>
      </div>

      {loading ? <Spinner label="Hisoblanmoqda…" /> : null}
      {!loading && error ? <EmptyState title="Ma’lumotni yuklab bo‘lmadi" hint={error} /> : null}

      {!loading && stats ? (
        <div className="dashboard__content">
          <div className="stat-grid">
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
            <StatTile label="Yozuvlar soni" text={String(stats.transactionCount)} hint="tanlangan davrda" />
          </div>

          <Card title="Kirim va chiqim dinamikasi">
            <TrendChart points={stats.trend} currency={currency} />
          </Card>

          <div className="grid grid--2">
            <Card title="Savdo nuqtalari bo‘yicha kirim">
              <BarList items={stats.byPoint} currency={currency} />
            </Card>
            <Card title="Kategoriyalar bo‘yicha chiqim">
              <BarList items={stats.byCategory} currency={currency} />
            </Card>
          </div>

          <div className="grid grid--2">
            <Card title="Firmalar kesimi">
              <BarList items={stats.byFirm} currency={currency} emptyText="Firmalar bo‘yicha ma’lumot yo‘q" />
            </Card>
            <Card title="Hisoblar bo‘yicha kirim">
              <BarList items={stats.byAccount} currency={currency} />
            </Card>
          </div>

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
