/**
 * Avtomatik xulosalar — dashboarddagi «Diqqat» bloki.
 *
 * Bu AI emas, qoidalar. Har bir xulosa raqamdan kelib chiqadi va uni
 * foydalanuvchi o'zi tekshirib ko'ra oladi: «−34%» yozilgan bo'lsa, yonida
 * ikkala summa ham turadi. Taxmin qilinmaydi, «menimcha» degan gap yo'q.
 *
 * Shovqin bo'lmasligi uchun har bir qoida ostona bilan cheklangan: mayda
 * o'zgarish e'lon qilinmaydi, aks holda blok har kuni to'lib ketadi va
 * o'qilmay qo'yiladi.
 */

import type { DashboardStats, DateRange, IsoDate, MinorUnits, NamedTotal } from './types';

export type InsightTone = 'good' | 'warning' | 'neutral';

export interface Insight {
  /** Barqaror kalit — React ro'yxati va testlar uchun. */
  id: string;
  tone: InsightTone;
  title: string;
  /** Raqamli asos: xulosa qayerdan chiqqani shu yerda ko'rinadi. */
  detail: string;
  /** Bosilganda nima ochiladi: tegishli yozuvlar yoki hisobot. */
  link?: InsightLink;
}

export type InsightLink =
  | { to: 'transactions'; kind: 'income' | 'expense'; pointId?: string; categoryId?: string }
  | { to: 'reports' };

export interface InsightOptions {
  /** Bugun — davr tugaganini bilish va prognoz uchun. */
  today: IsoDate;
  range: DateRange;
  /** Summani matnga aylantiruvchi: modul valyuta formatini bilmaydi. */
  money: (minor: MinorUnits) => string;
}

/** Sezilarli deb hisoblanadigan eng kichik o'zgarish. */
const MIN_PERCENT = 15;
/** Shundan kichik summadagi o'zgarish e'lon qilinmaydi. */
const MIN_SHARE = 0.05;
/** Marja necha punktga o'zgarsa aytiladi. */
const MARGIN_POINTS = 3;
/** Bitta nuqta daromadning shunchasidan ko'pini bersa — bog'liqlik belgisi. */
const CONCENTRATION = 0.45;

const percent = (value: number): string => `${value > 0 ? '+' : ''}${value.toFixed(0)}%`;
const points = (value: number): string => `${value > 0 ? '+' : ''}${value.toFixed(1).replace('.', ',')} p.p.`;

function marginOf(incomeMinor: MinorUnits, profitMinor: MinorUnits): number | null {
  return incomeMinor > 0 ? (profitMinor / incomeMinor) * 100 : null;
}

/** Kunlar soni (ikkala chekka ham kiradi). */
function dayCount(start: IsoDate, end: IsoDate): number {
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return 0;
  return Math.round((to - from) / 86_400_000) + 1;
}

interface Change {
  id: string;
  name: string;
  now: MinorUnits;
  then: MinorUnits;
  deltaMinor: MinorUnits;
  percent: number | null;
}

/** Ikki kesimni `id` bo'yicha juftlaydi — nom o'zgarsa ham mos keladi. */
function changes(current: readonly NamedTotal[], previous: readonly NamedTotal[]): Change[] {
  const before = new Map(previous.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const result: Change[] = [];

  for (const item of current) {
    seen.add(item.id);
    const then = before.get(item.id)?.totalMinor ?? 0;
    result.push({
      id: item.id,
      name: item.name,
      now: item.totalMinor,
      then,
      deltaMinor: item.totalMinor - then,
      percent: then > 0 ? ((item.totalMinor - then) / then) * 100 : null,
    });
  }

  // Butunlay yo'qolganlar ham muhim: nuqta ishlamay qolgani shu yerda ko'rinadi.
  for (const item of previous) {
    if (seen.has(item.id)) continue;
    result.push({ id: item.id, name: item.name, now: 0, then: item.totalMinor, deltaMinor: -item.totalMinor, percent: -100 });
  }
  return result;
}

/** O'zgarish e'lon qilishga arziydimi: ham nisbiy, ham mutlaq jihatdan. */
function worthTelling(change: Change, total: MinorUnits): boolean {
  if (total <= 0) return false;
  if (Math.abs(change.deltaMinor) < total * MIN_SHARE) return false;
  return change.percent === null || Math.abs(change.percent) >= MIN_PERCENT;
}

export function buildInsights(stats: DashboardStats, options: InsightOptions): Insight[] {
  const { money, range, today } = options;
  const found: Insight[] = [];
  const { current, previous } = stats;

  // -- Chiqim kirimdan tez o'syaptimi -----------------------------------------
  if (previous.incomeMinor > 0 && previous.expenseMinor > 0 && current.incomeMinor > 0) {
    const incomeGrowth = ((current.incomeMinor - previous.incomeMinor) / previous.incomeMinor) * 100;
    const expenseGrowth = ((current.expenseMinor - previous.expenseMinor) / previous.expenseMinor) * 100;
    if (expenseGrowth - incomeGrowth >= 10 && expenseGrowth > 0) {
      found.push({
        id: 'expense-outpaces-income',
        tone: 'warning',
        title: 'Chiqim kirimdan tez o‘syapti',
        detail: `Kirim ${percent(incomeGrowth)}, chiqim ${percent(expenseGrowth)} — farq ${(expenseGrowth - incomeGrowth).toFixed(0)} punkt.`,
        link: { to: 'transactions', kind: 'expense' },
      });
    }
  }

  // -- Marja o'zgarishi -------------------------------------------------------
  const marginNow = marginOf(current.incomeMinor, current.profitMinor);
  const marginThen = marginOf(previous.incomeMinor, previous.profitMinor);
  if (marginNow !== null && marginThen !== null) {
    const shift = marginNow - marginThen;
    if (Math.abs(shift) >= MARGIN_POINTS) {
      found.push({
        id: 'margin-shift',
        tone: shift > 0 ? 'good' : 'warning',
        title: shift > 0 ? 'Foyda marjasi o‘sdi' : 'Foyda marjasi tushdi',
        detail: `${marginThen.toFixed(1).replace('.', ',')}% → ${marginNow.toFixed(1).replace('.', ',')}% (${points(shift)}).`,
        link: { to: 'reports' },
      });
    }
  }

  // -- Nuqtalar: eng katta o'sish va eng katta pasayish ------------------------
  const pointChanges = changes(stats.byPoint, stats.previousByPoint).filter((change) =>
    worthTelling(change, current.incomeMinor),
  );
  const grew = [...pointChanges].sort((a, b) => b.deltaMinor - a.deltaMinor)[0];
  const fell = [...pointChanges].sort((a, b) => a.deltaMinor - b.deltaMinor)[0];

  // O'sish e'lon qilinmagan bo'lsa, pasayish o'sha yozuv bo'lsa ham chiqadi:
  // ro'yxatda yagona o'zgarish qolganda uni yashirib qo'ymaslik kerak.
  const showGrew = grew !== undefined && grew.deltaMinor > 0;
  if (showGrew) {
    found.push({
      id: `point-up-${grew.name}`,
      tone: 'good',
      title: `${grew.name} — eng katta o‘sish`,
      detail:
        grew.then === 0
          ? `Bu davrda ${money(grew.now)}, oldingi davrda umuman bo‘lmagan.`
          : `${money(grew.then)} → ${money(grew.now)} (${grew.percent === null ? '—' : percent(grew.percent)}).`,
      link: { to: 'transactions', kind: 'income', pointId: grew.id },
    });
  }
  if (fell && fell.deltaMinor < 0 && !(showGrew && fell.name === grew.name)) {
    found.push({
      id: `point-down-${fell.name}`,
      tone: 'warning',
      title: `${fell.name} — eng katta pasayish`,
      detail:
        fell.now === 0
          ? `Oldingi davrda ${money(fell.then)} edi, bu davrda yozuv yo‘q.`
          : `${money(fell.then)} → ${money(fell.now)} (${fell.percent === null ? '—' : percent(fell.percent)}).`,
      link: { to: 'transactions', kind: 'income', pointId: fell.id },
    });
  }

  // -- Eng ko'p o'sgan chiqim kategoriyasi -------------------------------------
  const categoryChanges = changes(stats.byCategory, stats.previousByCategory).filter((change) =>
    worthTelling(change, current.expenseMinor),
  );
  const costUp = [...categoryChanges].sort((a, b) => b.deltaMinor - a.deltaMinor)[0];
  if (costUp && costUp.deltaMinor > 0) {
    found.push({
      id: `cost-up-${costUp.name}`,
      tone: 'warning',
      title: `«${costUp.name}» chiqimi oshdi`,
      detail:
        costUp.then === 0
          ? `Bu davrda ${money(costUp.now)} — oldingi davrda bunday chiqim yo‘q edi.`
          : `${money(costUp.then)} → ${money(costUp.now)} (${costUp.percent === null ? '—' : percent(costUp.percent)}).`,
      link: { to: 'transactions', kind: 'expense', categoryId: costUp.id },
    });
  }

  // -- Daromadning bitta nuqtaga bog'liqligi ----------------------------------
  const biggest = stats.byPoint[0];
  if (biggest && current.incomeMinor > 0) {
    const share = biggest.totalMinor / current.incomeMinor;
    if (share >= CONCENTRATION && stats.byPoint.length > 1) {
      found.push({
        id: 'concentration',
        tone: 'neutral',
        title: `Daromadning ${(share * 100).toFixed(0)}% — bitta nuqtadan`,
        detail: `${biggest.name}: ${money(biggest.totalMinor)}. Qolgan ${stats.byPoint.length - 1} nuqta birgalikda ${money(current.incomeMinor - biggest.totalMinor)}.`,
        link: { to: 'transactions', kind: 'income', pointId: biggest.id },
      });
    }
  }

  // -- Davr oxiriga prognoz ---------------------------------------------------
  // Faqat davr DAVOM ETAYOTGAN bo'lsa: tugagan davr uchun prognoz ma'nosiz.
  if (today >= range.start && today < range.end) {
    const elapsed = dayCount(range.start, today);
    const total = dayCount(range.start, range.end);
    if (elapsed >= 3 && total > elapsed && current.incomeMinor > 0) {
      const projected = Math.round((current.incomeMinor / elapsed) * total);
      found.push({
        id: 'forecast',
        tone: 'neutral',
        title: 'Shu sur’atda davr oxirigacha',
        detail: `≈ ${money(projected)} kirim. Hozir ${elapsed} kunda ${money(current.incomeMinor)}, davr ${total} kun.`,
        link: { to: 'reports' },
      });
    }
  }

  return found;
}
