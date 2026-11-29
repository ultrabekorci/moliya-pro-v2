/**
 * Fayldan import — ilova ichidan, buyruq satrisiz.
 *
 * Ikki bosqichli: avval `preview` faylni o'qib nima bo'lishini aytadi va
 * ilovada YO'Q ma'lumotnoma yozuvlarini sanab beradi, so'ng foydalanuvchi
 * tasdiqlagan yozuvlar bilan `apply` chaqiriladi.
 *
 * Ikki bosqich ataylab: fayldagi nomdagi kichik xato (ortiqcha bo'shliq,
 * boshqacha yozilish) jimgina yangi xodim yoki yangi kategoriya yaratib
 * yuborsa, buni keyin topish va tuzatish juda qiyin bo'lardi.
 */

import { randomUUID } from 'node:crypto';
import { normalizeName } from '@/shared/names';
import { and, asc, eq } from 'drizzle-orm';
import { db, transactional } from '@/db';
import {
  accounts,
  categories,
  deductionTypes,
  employees,
  firms,
  points,
  transactions,
  payrollDeductions,
  payrollEarnings,
  payrollLines,
  payrollPayments,
  payrolls,
} from '@/db/schema';
import type { AccountRow } from '@/db/schema';
import { AppError, FILE_REFERENCE_PREFIX } from '@/shared/api';
import type {
  ImportApplyInput,
  ImportFileInput,
  ImportPreview,
  ImportResult,
  ImportTemplate,
  MissingReference,
  ReferenceKind,
} from '@/shared/api';
import { readSheets } from '../import/source';
import { collectStaff, planSheet } from '../import/payroll';
import { hasOriginalMarker, originalAmount, planTransactions, usageFromRows } from '../import/transactions';
import type { SheetPlan } from '../import/payroll';
import { similarNames } from '@/shared/match';
import type { NamedRow } from '@/shared/match';
import { minorToMajor, parseAmountToMinor } from '@/shared/money';
import { todayIso } from '@/shared/dates';
import { formatMonth, isIsoMonth, monthOf, shiftMonth } from '@/shared/payroll';
import type { AccountUsage } from '@/shared/types';
import { getConfig } from './config';
import type { Actor } from './audit';

const USAGE_HINT: Record<AccountUsage, string> = {
  income: 'faqat kirimda',
  expense: 'faqat chiqimda',
  both: 'kirim va chiqimda',
};

/** Yo'lakdagi chegara bilan mos: base64 taxminan uchdan bir qism qo'shadi. */
const MAX_BYTES = 3 * 1024 * 1024;

/**
 * Nomlarni solishtirish kaliti — katalogdagi validator bilan bir xil:
 * fayldagi «BRILOG oʻyinchoq» mavjud «Brilog o'yinchoq» ga bog'lanadi, dublikat ochilmaydi.
 */
const key = (name: string): string => normalizeName(name) || name.trim().toLowerCase();

function decode(input: ImportFileInput): Buffer {
  const data = Buffer.from(input.fileBase64, 'base64');
  if (data.length === 0) throw new AppError('VALIDATION', 'Fayl bo‘sh');
  if (data.length > MAX_BYTES) throw new AppError('VALIDATION', 'Fayl 3 MB dan katta');
  return data;
}

/** Oylik varaqlarini o'qiydi va rejasini qaytaradi. */
async function readPayroll(
  organizationId: string,
  input: ImportFileInput,
): Promise<{ plans: SheetPlan[]; currency: string }> {
  const config = await getConfig(organizationId);
  const year = Number(input.year) || new Date().getFullYear();
  const sheets = readSheets(input.fileName, decode(input));

  const plans = sheets
    .map((sheet) => planSheet(sheet, year, config.baseCurrency))
    .filter((plan): plan is SheetPlan => plan !== null);

  if (plans.length === 0) {
    throw new AppError(
      'VALIDATION',
      'Hech qaysi varaqda «F.I.SH» ustuni topilmadi. Shablonni yuklab olib, ustun nomlarini solishtiring.',
    );
  }
  return { plans, currency: config.baseCurrency };
}

/**
 * Yetishmayotgan har bir nomga o'xshashlarini biriktiradi va «mavjudiga
 * bog'lash» uchun ro'yxatni yig'adi.
 *
 * `missing` joyida to'ldiriladi: taklif ayni shu qatorga tegishli, uni
 * alohida jadvalda yuborish keyin ikkalasini moslashtirishni talab qilardi.
 */
function attachOptions(
  missing: MissingReference[],
  pools: Partial<Record<ReferenceKind, NamedRow[]>>,
): ImportPreview['options'] {
  const options: Partial<Record<ReferenceKind, NamedRow[]>> = {};

  for (const item of missing) {
    const pool = pools[item.kind] ?? [];

    // Fayl ichidagi juftlik. Taklif faqat KATTAROQ guruh tomon beriladi:
    // 6 satrli «Perechislenie» 136 satrli «Perechisleniya» ga qo'shiladi,
    // aksincha emas — shunda ikkala qator bir-birini ko'rsatib turmaydi.
    // Satrlari teng bo'lsa yo'nalish nom tartibi bilan tanlanadi.
    const mates: NamedRow[] = missing
      .filter(
        (other) =>
          other.kind === item.kind &&
          (other.count > item.count || (other.count === item.count && other.name < item.name)),
      )
      .map((other) => ({ id: `${FILE_REFERENCE_PREFIX}${other.name}`, name: other.name }));

    const alike = similarNames(item.name, [...pool, ...mates]);
    if (alike.length > 0) item.suggestions = alike;
    if (pool.length > 0) options[item.kind] = pool;
  }

  return Object.keys(options).length > 0 ? options : undefined;
}

/** «O'xshashi bor» ogohlantirishi — dropdown'ni ochmasdan ham ko'rinsin. */
function alikeWarning(missing: MissingReference[]): string[] {
  const count = missing.filter((item) => (item.suggestions?.length ?? 0) > 0).length;
  if (count === 0) return [];
  return [
    `${count} ta nom boshqa nomga o‘xshaydi — bitta narsa ikki xil yozilgan bo‘lishi mumkin. ` +
      'Yangisini qo‘shish o‘rniga ro‘yxatdan mavjudiga bog‘lang.',
  ];
}

export async function preview(organizationId: string, input: ImportFileInput): Promise<ImportPreview> {
  if (input.kind === 'payroll') return previewPayroll(organizationId, input);
  return previewTransactions(organizationId, input);
}

async function previewPayroll(organizationId: string, input: ImportFileInput): Promise<ImportPreview> {
  const { plans } = await readPayroll(organizationId, input);
  const staff = collectStaff(plans);
  const typeNames = [...new Set(plans.flatMap((plan) => plan.deductionNames))];

  const [existingStaff, existingTypes, existingPayrolls] = await Promise.all([
    db.select().from(employees).where(eq(employees.organizationId, organizationId)),
    db.select().from(deductionTypes).where(eq(deductionTypes.organizationId, organizationId)),
    db.select({ period: payrolls.period }).from(payrolls).where(eq(payrolls.organizationId, organizationId)),
  ]);

  const haveStaff = new Set(existingStaff.map((row) => key(row.name)));
  const haveTypes = new Set(existingTypes.map((row) => key(row.name)));
  const havePeriods = new Set(existingPayrolls.map((row) => row.period));

  const missing: MissingReference[] = [];
  for (const person of staff) {
    if (haveStaff.has(key(person.name))) continue;
    const count = plans.filter((plan) => plan.rows.some((row) => key(row.name) === key(person.name))).length;
    missing.push({
      kind: 'employee',
      name: person.name,
      count,
      hint: person.percent ? 'foizli' : 'fiksli',
    });
  }
  for (const name of typeNames) {
    if (haveTypes.has(key(name))) continue;
    missing.push({ kind: 'deductionType', name, count: plans.length });
  }

  const options = attachOptions(missing, {
    employee: existingStaff.map((row) => ({ id: row.id, name: row.name })),
    deductionType: existingTypes.map((row) => ({ id: row.id, name: row.name })),
  });

  const fresh = plans.filter((plan) => !havePeriods.has(plan.period));
  const skipped = plans.filter((plan) => havePeriods.has(plan.period));

  const warnings = [...alikeWarning(missing), ...plans.flatMap((plan) => plan.mismatches)];
  if (skipped.length > 0) {
    warnings.unshift(
      `${skipped.map((plan) => plan.period).join(', ')} — bu oylar allaqachon bor, ular o‘tkazib yuboriladi.`,
    );
  }

  const rows = fresh.reduce((sum, plan) => sum + plan.rows.length, 0);
  const payments = fresh.reduce(
    (sum, plan) => sum + plan.rows.filter((row) => row.paidMinor !== 0).length,
    0,
  );

  return {
    kind: 'payroll',
    fileName: input.fileName,
    options,
    summary: [
      { label: 'Oylar', value: fresh.length === 0 ? 'yangi oy yo‘q' : fresh.map((p) => p.period).join(', ') },
      { label: 'Satrlar', value: String(rows) },
      { label: 'Xodimlar', value: `${staff.length} ta (${missing.filter((m) => m.kind === 'employee').length} tasi yangi)` },
      { label: 'To‘lovlar', value: String(payments) },
    ],
    missing,
    warnings,
    errors: fresh.length === 0 ? ['Faylda yangi oy yo‘q — hammasi allaqachon import qilingan.'] : [],
  };
}

// ---------------------------------------------------------------------------
// Qo'llash
// ---------------------------------------------------------------------------

export async function apply(
  organizationId: string,
  input: ImportApplyInput,
  actor: Actor,
): Promise<ImportResult> {
  if (input.kind === 'payroll') return applyPayroll(organizationId, input, actor);
  return applyTransactions(organizationId, input, actor);
}

/** Foydalanuvchi tasdiqlagan nomlar to'plami. */
function approved(input: ImportApplyInput, kind: ReferenceKind): Set<string> {
  return new Set((input.create ?? []).filter((item) => item.kind === kind).map((item) => key(item.name)));
}

/** Shu tur uchun tanlangan «mavjudiga bog'lash» juftliklari. */
function links(input: ImportApplyInput, kind: ReferenceKind): { name: string; id: string }[] {
  const prefix = `${kind}:`;
  return Object.entries(input.mapTo ?? {})
    .filter(([entry, id]) => entry.startsWith(prefix) && id !== '')
    .map(([entry, id]) => ({ name: entry.slice(prefix.length), id }));
}

/** Bog'langan nomlar: bularga yangi yozuv ochilmaydi. */
function linked(input: ImportApplyInput, kind: ReferenceKind): Set<string> {
  return new Set(links(input, kind).map((link) => key(link.name)));
}

/**
 * Fayldagi nomni MAVJUD yozuvga taxallus qilib indeksga qo'shadi.
 *
 * Shundan keyin nom bo'yicha barcha qidiruvlar o'sha yozuvni topadi: satrlari
 * to'g'ri joyga tushadi. `id` faqat shu tashkilotning o'z yozuvlari orasidan
 * izlanadi — klient yuborgan begona `id` shunchaki e'tiborsiz qoladi.
 */
function linkExisting<T extends { id: string }>(
  index: Map<string, T>,
  input: ImportApplyInput,
  kind: ReferenceKind,
): void {
  const byId = new Map([...index.values()].map((row) => [row.id, row]));
  for (const link of links(input, kind)) {
    if (link.id.startsWith(FILE_REFERENCE_PREFIX)) continue;
    const row = byId.get(link.id);
    if (row) index.set(key(link.name), row);
  }
}

/**
 * Fayl ichidagi bog'lanish: bir nomni o'sha faylning boshqa nomiga qo'shadi.
 *
 * Manzil nomi shu importning o'zida yangi yaratilgan bo'lishi mumkin,
 * shuning uchun bu yaratish tsikllaridan KEYIN chaqiriladi.
 */
function linkWithinFile<T>(index: Map<string, T>, input: ImportApplyInput, kind: ReferenceKind): void {
  for (const link of links(input, kind)) {
    if (!link.id.startsWith(FILE_REFERENCE_PREFIX)) continue;
    const target = index.get(key(link.id.slice(FILE_REFERENCE_PREFIX.length)));
    if (target !== undefined) index.set(key(link.name), target);
  }
}

async function applyPayroll(
  organizationId: string,
  input: ImportApplyInput,
  actor: Actor,
): Promise<ImportResult> {
  const { plans } = await readPayroll(organizationId, input);
  const staff = collectStaff(plans);
  const typeNames = [...new Set(plans.flatMap((plan) => plan.deductionNames))];

  const okStaff = approved(input, 'employee');
  const okTypes = approved(input, 'deductionType');
  const created: ImportResult['created'] = [];
  const warnings: string[] = [];

  // Hammasi BITTA tranzaksiyada — xato bo'lsa xodim/tur/jadvallar yarim qolmaydi.
  return transactional(async (tx) => {
    // -- Xodimlar --------------------------------------------------------------
    const existingStaff = await tx.select().from(employees).where(eq(employees.organizationId, organizationId));
    const staffId = new Map(existingStaff.map((row) => [key(row.name), row.id]));
    let newStaff = 0;

    // «Mavjudiga bog'lash»: fayldagi nom mavjud xodimning taxallusiga aylanadi.
    const staffIds = new Set(existingStaff.map((row) => row.id));
    const mappedStaff = linked(input, 'employee');
    for (const link of links(input, 'employee')) {
      if (staffIds.has(link.id)) staffId.set(key(link.name), link.id);
    }

    for (const person of staff) {
      if (staffId.has(key(person.name)) || mappedStaff.has(key(person.name))) continue;
      if (!okStaff.has(key(person.name))) {
        warnings.push(`«${person.name}» xodimi qo‘shilmadi — satrlari o‘tkazib yuborildi.`);
        continue;
      }
      const inserted = await tx
        .insert(employees)
        .values({
          organizationId,
          name: person.name,
          kind: person.percent ? 'percent' : 'fixed',
          baseSalaryMinor: person.baseSalaryMinor,
          sortOrder: person.sortOrder,
        })
        .returning();
      const row = inserted[0];
      if (row) {
        staffId.set(key(row.name), row.id);
        newStaff += 1;
      }
    }
    if (newStaff > 0) created.push({ label: 'Xodim', count: newStaff });
    // Fayl ichida ikki xil yozilgan ism endi bitta xodimga tushadi.
    linkWithinFile(staffId, input, 'employee');

    // -- Ushlab qolish turlari -------------------------------------------------
    const existingTypes = await tx
      .select()
      .from(deductionTypes)
      .where(eq(deductionTypes.organizationId, organizationId));
    const typeId = new Map(existingTypes.map((row) => [key(row.name), row.id]));
    let newTypes = 0;

    const typeIds = new Set(existingTypes.map((row) => row.id));
    const mappedTypes = linked(input, 'deductionType');
    for (const link of links(input, 'deductionType')) {
      if (typeIds.has(link.id)) typeId.set(key(link.name), link.id);
    }

    for (const [index, name] of typeNames.entries()) {
      if (typeId.has(key(name)) || mappedTypes.has(key(name))) continue;
      if (!okTypes.has(key(name))) {
        warnings.push(`«${name}» ushlab qolish turi qo‘shilmadi — bu ustun tashlab ketiladi.`);
        continue;
      }
      const inserted = await tx
        .insert(deductionTypes)
        .values({ organizationId, name, sortOrder: (index + 1) * 10 })
        .returning();
      const row = inserted[0];
      if (row) {
        typeId.set(key(row.name), row.id);
        newTypes += 1;
      }
    }
    if (newTypes > 0) created.push({ label: 'Ushlab qolish turi', count: newTypes });
    linkWithinFile(typeId, input, 'deductionType');

    // -- Oylik jadvallari ------------------------------------------------------
    const existing = await tx
      .select({ period: payrolls.period })
      .from(payrolls)
      .where(eq(payrolls.organizationId, organizationId));
    const havePeriods = new Set(existing.map((row) => row.period));

    let months = 0;
    let lines = 0;
    let payments = 0;

    for (const plan of [...plans].sort((a, b) => a.period.localeCompare(b.period))) {
      if (havePeriods.has(plan.period)) continue;

      {
        const inserted = await tx
          .insert(payrolls)
          .values({
            organizationId,
            period: plan.period,
            status: 'closed',
            note: `Import: ${input.fileName} · ${plan.sheetName}`,
            createdBy: actor.id,
            updatedBy: actor.id,
          })
          .returning();
        const payroll = inserted[0];
        if (!payroll) continue;
        months += 1;

        for (const [index, row] of plan.rows.entries()) {
          const employeeId = staffId.get(key(row.name));
          if (!employeeId) continue;

          const line = (
            await tx
              .insert(payrollLines)
              .values({ payrollId: payroll.id, employeeId, sortOrder: (index + 1) * 10 })
              .returning()
          )[0];
          if (!line) continue;
          lines += 1;

          if (row.earnings.length > 0) {
            await tx.insert(payrollEarnings).values(
              row.earnings.map((item) => ({
                lineId: line.id,
                period: item.period,
                kind: 'salary',
                amountMinor: item.amountMinor,
              })),
            );
          }

          const deductions = row.deductions
            .map((item) => ({ lineId: line.id, deductionTypeId: typeId.get(key(item.name)), amountMinor: item.amountMinor }))
            .filter((item): item is { lineId: string; deductionTypeId: string; amountMinor: number } =>
              item.deductionTypeId !== undefined,
            );
          if (deductions.length > 0) await tx.insert(payrollDeductions).values(deductions);

          // Eski to'lovlar tarixiy: kassadan chiqim yozuvi YARATILMAYDI, chunki
          // o'sha pul allaqachon harakat qilgan.
          if (row.paidMinor !== 0) {
            await tx.insert(payrollPayments).values({
              lineId: line.id,
              date: endOfMonth(plan.period),
              amountMinor: row.paidMinor,
              note: `Import: ${plan.sheetName}`,
              createdBy: actor.id,
            });
            payments += 1;
          }
        }
      }
    }

    return {
      created,
      imported: [
        { label: 'Oy jadvali', count: months },
        { label: 'Satr', count: lines },
        { label: 'To‘lov', count: payments },
      ],
      warnings: [...warnings, ...plans.flatMap((plan) => plan.mismatches)],
    };
  });
}

/** `2026-06` → `2026-06-30`. */
function endOfMonth(period: string): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${period}-${String(day).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Shablon
// ---------------------------------------------------------------------------

/**
 * Bo'sh shablon.
 *
 * Oylik shabloni ILOVADAGI ma'lumotdan yig'iladi: ushlab qolish ustunlari
 * sozlangan turlardan, satrlar esa faol xodimlardan. Shuning uchun uni
 * yuklab olishdan oldin Sozlamalar → «Ushlab qolish turlari» va «Xodimlar»
 * to'ldirilgan bo'lishi kerak — aks holda shablon bo'sh chiqadi.
 *
 * Oylar ham qat'iy emas: odatda bitta joriy oy yetadi, lekin o'qituvchiga
 * eski oy uchun to'lov kelsa, o'sha oy ham ustun bo'lib qo'shiladi.
 */
export async function template(
  organizationId: string,
  params: { kind: string; period?: string; extraMonths?: number },
): Promise<ImportTemplate> {
  if (params.kind !== 'payroll') return transactionsTemplate();

  const config = await getConfig(organizationId);
  const period = isIsoMonth(params.period) ? params.period : monthOf(todayIso(process.env.APP_TIMEZONE || 'UTC'));
  const extra = Math.min(Math.max(Math.trunc(Number(params.extraMonths) || 0), 0), 6);

  const [types, staff] = await Promise.all([
    db
      .select()
      .from(deductionTypes)
      .where(eq(deductionTypes.organizationId, organizationId))
      .orderBy(asc(deductionTypes.sortOrder), asc(deductionTypes.name)),
    db
      .select()
      .from(employees)
      .where(eq(employees.organizationId, organizationId))
      .orderBy(asc(employees.sortOrder), asc(employees.name)),
  ]);

  const activeTypes = types.filter((row) => row.active);
  const activeStaff = staff.filter((row) => row.active);

  // Eng eskisi chapda, joriy oy o'ngda — Excel'dagi tartib shunday.
  const months: string[] = [];
  for (let back = extra; back >= 0; back -= 1) months.push(shiftMonth(period, -back));

  const columns = [
    '№',
    'F.I.SH',
    ...activeTypes.map((row) => row.name),
    'UMUMIY QARZ',
    ...months.map((item) => formatMonth(item).toUpperCase()),
    'JAMI OYLIK',
    'OLISH KERAK OYLIK',
    'QOLGAN',
  ];

  const rows = activeStaff.map((person, index) => {
    const salary = person.kind === 'fixed' ? minorToMajor(person.baseSalaryMinor, config.baseCurrency) : 0;
    return [
      String(index + 1),
      person.name,
      ...activeTypes.map(() => '0'),
      '0',
      // Fiksli stavka joriy oy ustuniga oldindan qo'yiladi, eskilariga nol.
      ...months.map((_, position) => (position === months.length - 1 ? String(salary) : '0')),
      String(salary),
      String(salary),
      '0',
    ];
  });

  const notes = [
    'Faylni Excel bilan oching va to‘ldiring. `.xlsx` qilib saqlasangiz ham bo‘ladi.',
    `Ushlab qolish ustunlari — Sozlamalardagi turlaringiz (${activeTypes.length} ta). Yangisi kerak bo‘lsa avval o‘sha yerda qo‘shing yoki shu yerga yangi ustun qo‘shing: nomi bo‘yicha tanib olinadi.`,
    `Oy ustunlari: ${months.map(formatMonth).join(', ')}. Eski oy uchun to‘lov kelgan bo‘lsa, «Qo‘shimcha oy» ni oshirib qaytadan yuklab oling.`,
    '«JAMI OYLIK» qo‘lda yozilgan son bo‘lsa xodim fiksli, formula bo‘lsa foizli deb olinadi.',
    'Bir nechta oyni birdaniga import qilmoqchi bo‘lsangiz, har oyga alohida varaq oching va varaqni oy nomi bilan atang.',
  ];
  if (activeTypes.length === 0) {
    notes.unshift('Diqqat: ushlab qolish turlari sozlanmagan — shablonda o‘sha ustunlar yo‘q.');
  }
  if (activeStaff.length === 0) {
    notes.unshift('Diqqat: faol xodim yo‘q — shablonda faqat sarlavha qatori bor.');
  }

  return {
    fileName: `oylik-${period}.csv`,
    content: [columns, ...rows].map((row) => row.join(';')).join('\r\n'),
    notes,
  };
}

function transactionsTemplate(): ImportTemplate {
  const columns = ['Sana', 'Firma', 'Savdo nuqtasi', 'Kategoriya', "To'lov turi", 'Kirim', 'Chiqim', 'Izoh', 'ID'];
  const examples = [
    ['2026-08-01', '', 'Chorsu do‘koni', 'Savdo tushumi', 'Naqd', '1500000', '0', 'kunlik tushum', '1001'],
    ['2026-08-01', '', 'Chorsu do‘koni', 'Savdo tushumi', 'Uzcard', '450000', '0', '', '1001'],
    ['2026-08-02', '', '', 'Ijara', 'Bank', '0', '8000000', 'avgust uchun', '1002'],
    ['2026-08-03', '', 'Transfer', "O'tkazma", 'Naqd -> Bank', '5000000', '5000000', '', '1003'],
  ];

  return {
    fileName: 'kirim-chiqim-shablon.csv',
    content: [columns.join(';'), ...examples.map((row) => row.join(';'))].join('\r\n'),
    notes: [
      'Faylni Excel bilan oching va to‘ldiring. `.xlsx` qilib saqlasangiz ham bo‘ladi.',
      '«Firma» ustuni bo‘sh qolsa ham bo‘ladi — firma savdo nuqtasi orqali aniqlanadi.',
      '«ID» bir xil bo‘lgan satrlar BITTA yozuv: bitta savdo bir necha to‘lov turiga bo‘linsa shunday yoziladi.',
      'O‘tkazma: «To‘lov turi» ustuniga «Naqd -> Bank» deb yozing. «Chiqim» — chiqqan summa, «Kirim» — tushgan summa (valyuta boshqa bo‘lsa raqamlar ham har xil bo‘ladi).',
      'Kirim satrida «Chiqim» 0, chiqim satrida «Kirim» 0 bo‘lsin.',
    ],
  };
}

// ---------------------------------------------------------------------------
// Kirim / chiqim
// ---------------------------------------------------------------------------

/** Ilovada bor ma'lumotnomalarni nom bo'yicha topish uchun. */
async function catalogIndex(organizationId: string) {
  const [firmRows, pointRows, accountRows, categoryRows] = await Promise.all([
    db.select().from(firms).where(eq(firms.organizationId, organizationId)),
    db.select().from(points).where(eq(points.organizationId, organizationId)),
    db.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
    db.select().from(categories).where(eq(categories.organizationId, organizationId)),
  ]);
  return {
    firmRows,
    point: new Map(pointRows.map((row) => [key(row.name), row])),
    account: new Map(accountRows.map((row) => [key(row.name), row])),
    category: new Map(categoryRows.map((row) => [key(row.name), row])),
    firm: new Map(firmRows.map((row) => [key(row.name), row])),
  };
}

async function previewTransactions(organizationId: string, input: ImportFileInput): Promise<ImportPreview> {
  const config = await getConfig(organizationId);
  const sheets = readSheets(input.fileName, decode(input));
  const plan = planTransactions(sheets, process.env.APP_TIMEZONE || 'UTC');

  if (plan.rows.length === 0) {
    throw new AppError(
      'VALIDATION',
      'Varaqda «Sana» ustuni topilmadi yoki bironta ham yozuv o‘qilmadi. Shablonni yuklab olib solishtiring.',
    );
  }

  const index = await catalogIndex(organizationId);
  const missing: MissingReference[] = [];

  const usage = usageFromRows(plan.rows);
  for (const [name, count] of plan.accounts) {
    if (!index.account.has(key(name))) {
      const where = usage.get(key(name)) ?? 'both';
      missing.push({
        kind: 'account',
        name,
        count,
        hint: `${config.baseCurrency} · ${USAGE_HINT[where]}`,
      });
    }
  }
  for (const [name, count] of plan.points) {
    if (!index.point.has(key(name))) missing.push({ kind: 'point', name, count });
  }
  for (const [name, count] of plan.categories) {
    if (!index.category.has(key(name))) missing.push({ kind: 'category', name, count });
  }
  for (const name of plan.firms) {
    if (!index.firm.has(key(name))) missing.push({ kind: 'firm', name, count: 1 });
  }

  const options = attachOptions(missing, {
    account: [...index.account.values()].map((row) => ({ id: row.id, name: row.name })),
    point: [...index.point.values()].map((row) => ({ id: row.id, name: row.name })),
    category: [...index.category.values()].map((row) => ({ id: row.id, name: row.name })),
    firm: index.firmRows.map((row) => ({ id: row.id, name: row.name })),
  });

  const warnings = [...alikeWarning(missing), ...plan.skipped.slice(0, 50)];

  // Faqat kirimda uchragan usullar odatda bitta bank hisobiga tushadi
  // (Uzcard, Humo, Perechisleniya). Buni taxmin qilmaymiz — aytamiz.
  const inflowOnly = [...plan.accounts.keys()].filter(
    (name) => !index.account.has(key(name)) && usage.get(key(name)) === 'income',
  );
  if (inflowOnly.length > 1) {
    warnings.unshift(
      `${inflowOnly.join(', ')} — faylda faqat kirimda uchradi. Agar bu pullar bitta bank hisobiga ` +
        'tushsa, quyida «qayerga tushadi» ustunidan o‘sha hisobni tanlang: balans bo‘linib ketmaydi, ' +
        'lekin qaysi yo‘l bilan qancha kelgani saqlanadi.',
    );
  }

  // Nomga qarab taxmin qilish xavfli: «Dollar» nomli kassaning ustunidagi
  // raqamlar so'mda bo'lishi mumkin. Shuning uchun izohga qaraymiz — u yerda
  // «Aslida: $800 @ 12004.75» tursa, hisob rostdan chet el hisobi.
  for (const name of plan.accounts.keys()) {
    if (index.account.has(key(name))) continue;
    const marked = plan.rows.filter(
      (row) => key(row.accountName) === key(name) && hasOriginalMarker(row.note),
    ).length;
    if (marked === 0) continue;
    warnings.unshift(
      `«${name}» — ${marked} ta qatorning izohida asl valyuta summasi bor ` +
        '(masalan «Aslida: $800 @ 12004.75»). Bu chet el hisobi: valyuta kodini quyida ' +
        `o‘zgartiring (masalan USD). O‘sha qatorlarda ustundagi son ${config.baseCurrency} ` +
        'deb, qolganlarida hisobning o‘z valyutasida deb o‘qiladi.',
    );
  }

  const namedForeign = [...plan.accounts.keys()].filter(
    (name) => !index.account.has(key(name)) && /dollar|usd|\$|eur|evro/i.test(name),
  );
  if (namedForeign.length > 0) {
    warnings.push(
      `${namedForeign.join(', ')} — nomi chet el valyutasiga o‘xshaydi. Valyuta kodini FAQAT ` +
        `fayldagi raqamlar haqiqatan o‘sha valyutada bo‘lsa o‘zgartiring; ular ${config.baseCurrency} ` +
        'da yozilgan bo‘lsa tegmang.',
    );
  }

  // Nuqta nomining ichida firma nomi turgan bo'lsa (masalan «Smartmiz PODVAL»)
  // — o'sha firmani taklif qilamiz. Foydalanuvchi baribir tasdiqlaydi.
  const firmSuggestions: Record<string, string> = {};
  for (const name of plan.points.keys()) {
    if (index.point.has(key(name))) continue;
    const lower = key(name);
    const match = index.firmRows.find((firm) => lower.includes(key(firm.name)));
    if (match) firmSuggestions[name] = match.id;
  }

  // «Qayerga tushadi» ro'yxati: ilovadagi mustaqil hisoblar va shu fayldagi
  // boshqa hisob nomlari — Bank ham hali yaratilmagan bo'lishi mumkin.
  const settleTargets = [
    ...[...index.account.values()]
      .filter((row) => row.settlesIntoId === null)
      .map((row) => ({ id: row.id, name: row.name })),
    ...[...plan.accounts.keys()]
      .filter((name) => !index.account.has(key(name)))
      .map((name) => ({ id: `${FILE_REFERENCE_PREFIX}${name}`, name })),
  ];

  const kinds = plan.rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.kind] = (acc[row.kind] ?? 0) + 1;
    return acc;
  }, {});

  return {
    kind: 'transactions',
    fileName: input.fileName,
    firmSuggestions,
    options,
    settleTargets,
    summary: [
      { label: 'Davr', value: plan.range ? `${plan.range.start} — ${plan.range.end}` : '—' },
      { label: 'Yozuvlar', value: `${new Set(plan.rows.map((row) => row.batchKey)).size} ta guruh, ${plan.rows.length} satr` },
      {
        label: 'Turlari',
        value: `kirim ${kinds.income ?? 0} · chiqim ${kinds.expense ?? 0} · o‘tkazma ${kinds.transfer ?? 0}`,
      },
      { label: 'O‘qilmagan', value: String(plan.skipped.length) },
    ],
    missing,
    warnings,
    errors: [],
  };
}

async function applyTransactions(
  organizationId: string,
  input: ImportApplyInput,
  actor: Actor,
): Promise<ImportResult> {
  const config = await getConfig(organizationId);
  const sheets = readSheets(input.fileName, decode(input));
  const plan = planTransactions(sheets, process.env.APP_TIMEZONE || 'UTC');
  const index = await catalogIndex(organizationId);

  // Bog'lanishlar hamma narsadan oldin: shundan keyin nom «yo'q» emas, ya'ni
  // quyidagi yaratish tsikllari uni o'zi o'tkazib yuboradi.
  linkExisting(index.firm, input, 'firm');
  linkExisting(index.account, input, 'account');
  linkExisting(index.point, input, 'point');
  linkExisting(index.category, input, 'category');

  // Hammasi BITTA tranzaksiyada: o'rtada xato bo'lsa hech narsa yozilmaydi,
  // ya'ni yarim saqlangan import va qayta yuklashdagi dublikatlar bo'lmaydi.
  return transactional(async (tx) => {
    const created: ImportResult['created'] = [];
    const warnings: string[] = [...plan.skipped.slice(0, 50)];
    const wanted = (kind: ReferenceKind): Set<string> => approved(input, kind);
    const currencyOf = (name: string): string =>
      (input.accountCurrency?.[name] ?? config.baseCurrency).toUpperCase().slice(0, 3);

    // -- Firmalar --------------------------------------------------------------
    const okFirms = wanted('firm');
    const mapped = (kind: ReferenceKind): Set<string> => linked(input, kind);
    const mappedFirms = mapped('firm');
    let newFirms = 0;
    for (const name of plan.firms) {
      if (index.firm.has(key(name)) || mappedFirms.has(key(name)) || !okFirms.has(key(name))) continue;
      const row = (await tx.insert(firms).values({ organizationId, name }).returning())[0];
      if (row) {
        index.firm.set(key(row.name), row);
        newFirms += 1;
      }
    }
    if (newFirms > 0) created.push({ label: 'Firma', count: newFirms });

    // -- Hisoblar --------------------------------------------------------------
    const okAccounts = wanted('account');
    const mappedAccounts = mapped('account');
    const usage = usageFromRows(plan.rows);
    let newAccounts = 0;
    for (const name of plan.accounts.keys()) {
      if (index.account.has(key(name)) || mappedAccounts.has(key(name)) || !okAccounts.has(key(name))) continue;
      const row = (
        await tx
          .insert(accounts)
          .values({
            organizationId,
            name,
            currency: currencyOf(name),
            // Kirim va chiqim ro'yxatlari fayldagi haqiqiy ishlatilishdan
            // olinadi — keyin Sozlamalardan o'zgartirsa bo'ladi.
            usage: usage.get(key(name)) ?? 'both',
          })
          .returning()
      )[0];
      if (row) {
        index.account.set(key(row.name), row);
        newAccounts += 1;
      }
    }
    if (newAccounts > 0) created.push({ label: 'Hisob', count: newAccounts });

    // Kanal ulanishi hisoblar yaratilgandan KEYIN: «Uzcard → Bank» dagi Bank
    // ham shu importda ochilgan bo'lishi mumkin.
    let channels = 0;
    for (const [name, raw] of Object.entries(input.accountSettlesInto ?? {})) {
      const account = index.account.get(key(name));
      if (!account || raw === '' || account.settlesIntoId) continue;

      const target = raw.startsWith(FILE_REFERENCE_PREFIX)
        ? index.account.get(key(raw.slice(FILE_REFERENCE_PREFIX.length)))
        : [...index.account.values()].find((row) => row.id === raw);

      if (!target || target.id === account.id || target.settlesIntoId) continue;
      if (target.currency.toUpperCase() !== account.currency.toUpperCase()) {
        warnings.push(`«${name}» → «${target.name}»: valyutalari har xil, ulanmadi.`);
        continue;
      }

      await tx
        .update(accounts)
        .set({ settlesIntoId: target.id, updatedAt: new Date() })
        .where(and(eq(accounts.id, account.id), eq(accounts.organizationId, organizationId)));
      index.account.set(key(name), { ...account, settlesIntoId: target.id });
      channels += 1;
    }
    if (channels > 0) created.push({ label: 'Kanal ulanishi', count: channels });

    // -- Nuqtalar --------------------------------------------------------------
    const okPoints = wanted('point');
    const mappedPoints = mapped('point');
    let newPoints = 0;
    const validFirm = new Set([...index.firm.values()].map((row) => row.id));
    for (const name of plan.points.keys()) {
      if (index.point.has(key(name)) || mappedPoints.has(key(name)) || !okPoints.has(key(name))) continue;
      // Firma berilmagan bo'lsa nuqta firmasiz qoladi — chiqimi umumiy bo'ladi.
      const chosen = input.pointFirm?.[name];
      const firmId = chosen && validFirm.has(chosen) ? chosen : null;
      const row = (await tx.insert(points).values({ organizationId, name, firmId }).returning())[0];
      if (row) {
        index.point.set(key(row.name), row);
        newPoints += 1;
      }
    }
    if (newPoints > 0) created.push({ label: 'Savdo nuqtasi', count: newPoints });

    // -- Kategoriyalar ---------------------------------------------------------
    const okCategories = wanted('category');
    const mappedCategories = mapped('category');
    let newCategories = 0;
    for (const name of plan.categories.keys()) {
      if (index.category.has(key(name)) || mappedCategories.has(key(name)) || !okCategories.has(key(name))) {
        continue;
      }
      const row = (
        await tx.insert(categories).values({ organizationId, name, kind: 'expense' }).returning()
      )[0];
      if (row) {
        index.category.set(key(row.name), row);
        newCategories += 1;
      }
    }
    if (newCategories > 0) created.push({ label: 'Kategoriya', count: newCategories });

    // Fayl ichida ikki xil yozilgan nomlar endi bitta yozuvga tushadi. Bu
    // yaratishdan keyin: manzil nomi shu importda yangi ochilgan bo'lishi mumkin.
    linkWithinFile(index.firm, input, 'firm');
    linkWithinFile(index.account, input, 'account');
    linkWithinFile(index.point, input, 'point');
    linkWithinFile(index.category, input, 'category');

    // -- Yozuvlar --------------------------------------------------------------
    // Bir xil `ID` li satrlar bitta guruh: bitta savdodan tushgan pul bir necha
    // to'lov turiga bo'lingan bo'lishi mumkin.
    const batchIds = new Map<string, string>();
    const records: (typeof transactions.$inferInsert)[] = [];
    /** Chet el valyutasida, lekin kurssiz qolgan yozuvlar soni. */
    let noRate = 0;

    // Kanal orqali kelgan pul o'sha kanalda turmaydi: summa maqsad hisobiga
    // yoziladi, kanal esa «qaysi yo'l bilan» degan savol uchun saqlanadi.
    const byId = new Map([...index.account.values()].map((row) => [row.id, row]));
    const settle = (row: AccountRow): AccountRow => (row.settlesIntoId ? (byId.get(row.settlesIntoId) ?? row) : row);

    for (const row of plan.rows) {
      const chosen = index.account.get(key(row.accountName));
      if (!chosen) {
        warnings.push(`${row.rowNumber}-qator: «${row.accountName}» hisobi yo‘q — tashlab ketildi`);
        continue;
      }
      const account = settle(chosen);
      const channelId = chosen.id === account.id ? null : chosen.id;

      let batchId = batchIds.get(row.batchKey);
      if (!batchId) {
        batchId = randomUUID();
        batchIds.set(row.batchKey, batchId);
      }

      const base = {
        organizationId,
        batchId,
        date: row.date,
        note: row.note,
        createdBy: actor.id,
        updatedBy: actor.id,
      };

      if (row.kind === 'transfer') {
        const counter = index.account.get(key(row.counterAccountName));
        if (!counter) {
          warnings.push(`${row.rowNumber}-qator: «${row.counterAccountName}» hisobi yo‘q — tashlab ketildi`);
          continue;
        }
        const target = settle(counter);
        const outMinor = parseAmountToMinor(String(row.outAmount), account.currency);
        const inMinor = parseAmountToMinor(String(row.inAmount), target.currency);
        records.push({
          ...base,
          kind: 'transfer',
          accountId: account.id,
          channelId,
          amountMinor: outMinor,
          currency: account.currency,
          counterAccountId: target.id,
          counterAmountMinor: inMinor,
          counterCurrency: target.currency,
          fxRate: 1,
          // O'tkazma statistikaga kirmaydi, shuning uchun bazaviy summa 0.
          baseAmountMinor: 0,
        });
        continue;
      }

      const point = row.pointName === '' ? null : (index.point.get(key(row.pointName)) ?? null);
      const category = row.categoryName === '' ? null : (index.category.get(key(row.categoryName)) ?? null);
      const amount = row.kind === 'income' ? row.inAmount : row.outAmount;

      // Chet el hisobida ustundagi son ikki xil bo'lishi mumkin: izohda
      // «Aslida: $800 @ 12004.75» tursa — son SO'M, aks holda son dollarda.
      // Buni ajratmasa 161 mln so'm 161 mln dollar bo'lib ketadi.
      const isBase = account.currency.toUpperCase() === config.baseCurrency.toUpperCase();
      const original = isBase ? null : originalAmount(row.note, amount);

      if (!isBase && !original && hasOriginalMarker(row.note)) {
        warnings.push(
          `${row.rowNumber}-qator: izohdagi «Aslida» summasi ustundagi songa mos kelmadi — tashlab ketildi`,
        );
        continue;
      }

      const amountMinor = parseAmountToMinor(
        String(original ? original.amount : amount),
        account.currency,
      );
      let baseAmountMinor = 0;
      if (isBase) {
        baseAmountMinor = amountMinor;
      } else if (original) {
        // Kurs yozuv paytida ishlatilgani — bugungisi emas.
        baseAmountMinor = parseAmountToMinor(original.baseAmount.toFixed(2), config.baseCurrency);
      } else {
        noRate += 1;
      }

      records.push({
        ...base,
        kind: row.kind,
        firmId: point?.firmId ?? null,
        pointId: point?.id ?? null,
        categoryId: category?.id ?? null,
        accountId: account.id,
        channelId,
        amountMinor,
        currency: account.currency,
        fxRate: original ? original.rate : 1,
        // Kurssiz chet el yozuvi hisobotda 0 bo'lib turadi — jimgina taxminiy
        // kurs qo'llash hisobotni buzardi.
        baseAmountMinor,
      });
    }

    if (noRate > 0) {
      warnings.push(
        `${noRate} ta yozuv chet el valyutasida va kursi ko‘rsatilmagan — ular hisobot ` +
          'jamlanmasiga 0 bo‘lib kiradi (eski faylda ham shunday edi). Sozlamalar → Valyuta ' +
          'kursi bo‘limiga o‘sha sanalar kursini qo‘shib, yozuvni saqlasangiz o‘zi hisoblanadi.',
      );
    }

    // Bir necha ming qator bitta so'rovga sig'maydi — bo'laklab yoziladi.
    for (let start = 0; start < records.length; start += 1000) {
      await tx.insert(transactions).values(records.slice(start, start + 1000));
    }

    return {
      created,
      imported: [
        { label: 'Yozuv', count: batchIds.size },
        { label: 'Satr', count: records.length },
      ],
      warnings,
    };
  });
}
