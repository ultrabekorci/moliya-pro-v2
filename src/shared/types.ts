/**
 * Domen modeli — server va klient uchun yagona manba.
 *
 * Muhim qoidalar:
 *  - Har bir yozuv barqaror UUID `id` ga ega. Jadval qator raqami HECH QAChON
 *    identifikator sifatida ishlatilmaydi (v1 dagi "qator surilib ketdi" xatosi).
 *  - Pul har doim butun son — minor birlikda (tiyin/cent). Float yig'indi xatosi yo'q.
 *  - Sana har doim `YYYY-MM-DD` matn. `Date` obyekti saqlanmaydi → vaqt mintaqasi
 *    muammosi tug'ilmaydi.
 */

/** ISO 4217 kodi, masalan "UZS", "USD". */
export type CurrencyCode = string;

/** `YYYY-MM-DD` ko'rinishidagi kalendar sana. */
export type IsoDate = string;

/** ISO 8601 timestamp (UTC), masalan `2026-08-17T09:12:33.000Z`. */
export type IsoTimestamp = string;

/** Pul miqdori — minor birlikda (masalan 12.34 USD → 1234). */
export type MinorUnits = number;

// ---------------------------------------------------------------------------
// Ruxsatlar
// ---------------------------------------------------------------------------

export const RESOURCES = [
  'income',
  'expense',
  'transfer',
  'dashboard',
  'catalog',
  'members',
  'config',
  'audit',
  'payroll',
  'debt',
] as const;

export type Resource = (typeof RESOURCES)[number];

export const ACTIONS = ['view', 'create', 'edit', 'delete'] as const;

export type Action = (typeof ACTIONS)[number];

export type Permissions = {
  [R in Resource]?: Partial<Record<Action, boolean>>;
};

export const ROLES = ['owner', 'admin', 'manager', 'operator', 'viewer'] as const;

export type Role = (typeof ROLES)[number];

// ---------------------------------------------------------------------------
// Katalog (sozlanuvchi ma'lumotnomalar)
// ---------------------------------------------------------------------------

/** Xarajatlarni firmalar o'rtasida taqsimlash usuli. */
export const EXPENSE_ALLOCATIONS = ['direct', 'proRataIncome', 'equal'] as const;
export type ExpenseAllocation = (typeof EXPENSE_ALLOCATIONS)[number];

/**
 * Firma / biznes yo'nalishi. v1 da "Greenpen" va "Smartmiz" kodga qotirib
 * yozilgan edi; endi bu oddiy katalog yozuvi — dastur ichida qo'shiladi.
 */
export interface Firm {
  id: string;
  name: string;
  active: boolean;
  /** Firmaga bevosita bog'lanmagan (umumiy) xarajatlar qanday taqsimlanadi. */
  expenseAllocation: ExpenseAllocation;
  sortOrder: number;
}

/** To'lov usuli qaysi formada ko'rinadi. */
export const ACCOUNT_USAGES = ['income', 'expense', 'both'] as const;
export type AccountUsage = (typeof ACCOUNT_USAGES)[number];

/**
 * To'lov usuli — hisob yoki kanal.
 *
 * `settlesIntoId` bo'sh bo'lsa bu HISOB: pul shu yerda turadi va balansi bor
 * (Naqd, Bank, Dollar). To'ldirilgan bo'lsa bu KANAL: puli o'zida qolmaydi,
 * ko'rsatilgan hisobga tushadi (Uzcard, Humo, Perechisleniya → Bank).
 *
 * Ikkisi bitta jadvalda, chunki formada ular bitta ro'yxat bo'lib chiqadi:
 * foydalanuvchi «qaysi yo'l bilan» deb tanlaydi, dastur esa pulni to'g'ri
 * hisobga yozadi.
 */
export interface Account {
  id: string;
  name: string;
  currency: CurrencyCode;
  active: boolean;
  /** `false` bo'lsa hisob balans panelida ko'rsatilmaydi (lekin hisoblanadi). */
  showInBalance: boolean;
  /** `null` — bu haqiqiy hisob. Aks holda puli tushadigan hisob `id` si. */
  settlesIntoId: string | null;
  usage: AccountUsage;
  sortOrder: number;
}

/** Kanalmi (puli boshqa hisobga tushadimi). */
export function isChannel(account: Pick<Account, 'settlesIntoId'>): boolean {
  return account.settlesIntoId !== null;
}

/** Savdo nuqtasi. Firma bilan bog'lanish nom ichidagi matn orqali emas, `firmId` orqali. */
export interface Point {
  id: string;
  name: string;
  /** `null` — firmaga bog'lanmagan: chiqimi umumiy hisoblanadi. */
  firmId: string | null;
  active: boolean;
  /**
   * `true` bo'lsa bu nuqta tushumi daromad statistikasiga kirmaydi
   * (v1 dagi qotirib yozilgan "DONIYOR AKA / KASSA / DIREKTOR" ro'yxati o'rniga).
   */
  excludeFromRevenue: boolean;
  sortOrder: number;
}

export const CATEGORY_KINDS = ['income', 'expense', 'both'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

/** Kirim/chiqim kategoriyasi. */
export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  /** Tanlangan ikonka; `null` — nomiga qarab avtomatik. */
  icon: string | null;
  active: boolean;
  sortOrder: number;
}

export type CatalogEntity = Firm | Account | Point | Category;

export interface Catalog {
  firms: Firm[];
  accounts: Account[];
  points: Point[];
  categories: Category[];
}

// ---------------------------------------------------------------------------
// Foydalanuvchilar
// ---------------------------------------------------------------------------

export const USER_STATUSES = ['active', 'blocked'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** Kirish usullari. */
export const AUTH_PROVIDERS = ['password', 'google', 'telegram'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

/**
 * Hisob (shaxs). Tashkilotdan MUSTAQIL: bitta odam bir nechta tashkilotga
 * a'zo bo'lishi mumkin, huquqlari esa har bir tashkilotda alohida.
 */
export interface PublicUser {
  id: string;
  email: string | null;
  /** Eski (email'siz) hisoblar uchun foydalanuvchi nomi. */
  login: string | null;
  displayName: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  /** Parol o'rnatilganmi — faqat Google/Telegram bilan kirgan hisobda `false`. */
  hasPassword: boolean;
  /** Ulangan kirish usullari. */
  providers: AuthProvider[];
  createdAt: IsoTimestamp;
  lastLoginAt: IsoTimestamp | null;
}

/** Tashkilot (workspace) — barcha moliyaviy ma'lumot shunga tegishli. */
export interface Organization {
  id: string;
  name: string;
  slug: string;
  createdAt: IsoTimestamp;
}

/** Foydalanuvchining MA'LUM BIR tashkilotdagi a'zoligi. */
export interface Membership {
  organization: Organization;
  role: Role;
  status: UserStatus;
  permissions: Permissions;
  joinedAt: IsoTimestamp;
}

/** Tashkilot a'zosi — "Xodimlar" ro'yxati uchun. */
export interface OrganizationMember {
  userId: string;
  email: string | null;
  login: string | null;
  displayName: string;
  avatarUrl: string | null;
  role: Role;
  status: UserStatus;
  permissions: Permissions;
  joinedAt: IsoTimestamp;
  lastLoginAt: IsoTimestamp | null;
  /** `true` — bu yozuv hali qabul qilinmagan taklif. */
  pending: boolean;
  /** Taklif yozuvining identifikatori (faqat `pending` bo'lganda). */
  inviteId: string | null;
}

// ---------------------------------------------------------------------------
// Tranzaksiyalar
// ---------------------------------------------------------------------------

export const TRANSACTION_KINDS = ['income', 'expense', 'transfer'] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

/**
 * Bitta pul harakati.
 *
 * `amountMinor` HAR DOIM `accountId` hisobining o'z valyutasida saqlanadi.
 * Bu v1 dagi eng og'riqli xatoni butunlay yo'q qiladi: dollar chiqimini
 * tahrirlaganda summa qayta kursga ko'paytirilmaydi, chunki UZS ekvivalenti
 * alohida (`baseAmountMinor`) va faqat hisobot uchun saqlanadi.
 */
export interface Transaction {
  id: string;
  /** Bitta amalda kiritilgan qatorlarni bog'laydi (masalan: Naqd + P2P tushumi). */
  batchId: string;
  date: IsoDate;
  kind: TransactionKind;

  firmId: string | null;
  pointId: string | null;
  categoryId: string | null;

  /** income: pul kirgan hisob. expense/transfer: pul chiqqan hisob. */
  accountId: string;
  /**
   * Pul qaysi yo'l bilan kelgani/ketgani. `null` — hisobning o'zi tanlangan.
   * Balansga ta'sir qilmaydi: pul baribir `accountId` da turadi.
   */
  channelId: string | null;
  amountMinor: MinorUnits;
  currency: CurrencyCode;

  /** Faqat `transfer` uchun: pul tushgan hisob. */
  counterAccountId: string | null;
  counterAmountMinor: MinorUnits | null;
  counterCurrency: CurrencyCode | null;

  /** Hisobot valyutasiga (base) o'tkazish uchun ishlatilgan kurs. */
  fxRate: number;
  /** Hisobot valyutasidagi ekvivalent — faqat statistika uchun. */
  baseAmountMinor: MinorUnits;

  note: string;

  createdAt: IsoTimestamp;
  createdBy: string;
  updatedAt: IsoTimestamp;
  updatedBy: string;
  /** Yumshoq o'chirish — moliyaviy tarix hech qachon yo'qolmaydi. */
  deletedAt: IsoTimestamp | null;
  deletedBy: string | null;
}

/** Bir amalda kiritilgan tranzaksiyalar guruhi (UI uchun). */
export interface TransactionBatch {
  batchId: string;
  date: IsoDate;
  kind: TransactionKind;
  firmId: string | null;
  pointId: string | null;
  categoryId: string | null;
  note: string;
  entries: Transaction[];
  updatedAt: IsoTimestamp;
  updatedBy: string;
}

// ---------------------------------------------------------------------------
// Konfiguratsiya
// ---------------------------------------------------------------------------

export interface AppConfig {
  /** Hisobot valyutasi — barcha umumlashtirilgan ko'rsatkichlar shunda. */
  baseCurrency: CurrencyCode;
  organizationName: string;
  /** Sessiya amal qilish muddati (daqiqa). */
  sessionTtlMinutes: number;
  /** Ketma-ket muvaffaqiyatsiz urinishlar soni — undan keyin login vaqtincha bloklanadi. */
  maxLoginAttempts: number;
  loginLockoutMinutes: number;
  /** Bitta tranzaksiya uchun maksimal summa (major birlikda). */
  maxTransactionAmount: number;
  maxNoteLength: number;
  /** Umumiy (firmasiz) xarajatlarni taqsimlash usuli. */
  sharedExpenseAllocation: ExpenseAllocation;
  /** Valyuta kursini avtomatik olish uchun manba. `none` — faqat qo'lda. */
  fxProvider: 'cbu.uz' | 'none';
}

export interface CurrencyMeta {
  code: CurrencyCode;
  decimals: number;
  symbol: string;
}

// ---------------------------------------------------------------------------
// Hisobotlar
// ---------------------------------------------------------------------------

export interface AccountBalance {
  accountId: string;
  name: string;
  currency: CurrencyCode;
  balanceMinor: MinorUnits;
  /** Hisobot valyutasidagi taxminiy ekvivalent (joriy kurs bo'yicha). */
  baseBalanceMinor: MinorUnits;
  showInBalance: boolean;
  sortOrder: number;
}

/** Bitta harakat — hisob varaqasidagi qator. */
export interface AccountLedgerMove {
  id: string;
  batchId: string;
  date: IsoDate;
  kind: TransactionKind;
  /** SHU hisob nuqtai nazaridan: kirim musbat, chiqim va o'tkazma manfiy. */
  deltaMinor: MinorUnits;
  /** Harakatdan keyingi qoldiq (hisobning o'z valyutasida). */
  balanceAfterMinor: MinorUnits;
  pointId: string | null;
  categoryId: string | null;
  /** O'tkazmaning ikkinchi tomoni — shu hisob emas, qarshi hisob. */
  counterAccountId: string | null;
  note: string;
}

/**
 * Bitta hisobning varaqasi: davr boshidagi va oxiridagi qoldiq, kunlik
 * qoldiq tarixi va so'nggi harakatlar. Barcha summalar hisobning O'Z
 * valyutasida — bu yerda hisobot valyutasiga o'girish yo'q.
 */
export interface AccountLedger {
  accountId: string;
  currency: CurrencyCode;
  /** Davr boshlanishidan oldingi qoldiq. */
  openingMinor: MinorUnits;
  /** Davr oxiridagi qoldiq. */
  closingMinor: MinorUnits;
  /** Davr ichidagi kirim va chiqim (o'tkazmalar ham hisobga kiradi). */
  inMinor: MinorUnits;
  outMinor: MinorUnits;
  /** Har kun oxiridagi qoldiq — faqat harakat bo'lgan kunlar. */
  history: { date: IsoDate; balanceMinor: MinorUnits }[];
  /** Butun tarixdagi birinchi harakat sanasi. */
  firstDate: IsoDate | null;
  /** Shu hisobga tegishli yozuvlar soni (butun tarix). */
  entryCount: number;
  /** Davrdagi so'nggi harakatlar — eng yangisi birinchi. */
  moves: AccountLedgerMove[];
}

export interface PeriodTotals {
  incomeMinor: MinorUnits;
  expenseMinor: MinorUnits;
  profitMinor: MinorUnits;
}

export interface TrendPoint {
  key: string;
  incomeMinor: MinorUnits;
  expenseMinor: MinorUnits;
}

export interface NamedTotal {
  id: string;
  name: string;
  totalMinor: MinorUnits;
}

/**
 * Bitta firmaning davr yakuni — taqsimlangan umumiy xarajat bilan.
 * Dashboarddagi firma kartalari uchun: faqat kirim emas, foyda ham ko'rinadi.
 */
export interface FirmCard {
  id: string;
  name: string;
  incomeMinor: MinorUnits;
  expenseMinor: MinorUnits;
  profitMinor: MinorUnits;
  marginPercent: number | null;
}

export interface DashboardStats {
  baseCurrency: CurrencyCode;
  current: PeriodTotals;
  previous: PeriodTotals;
  trend: TrendPoint[];
  byFirm: NamedTotal[];
  byPoint: NamedTotal[];
  byCategory: NamedTotal[];
  byAccount: NamedTotal[];
  /**
   * Oldingi davrning o'sha kesimlari. Jamlanmaning o'zi «nima bo'ldi» ni
   * aytadi, lekin «nima O'ZGARDI» ni aytmaydi — eng qiziq savol esa shu.
   */
  previousByPoint: NamedTotal[];
  previousByCategory: NamedTotal[];
  /** Firmalar bo'yicha to'liq yakun (umumiy xarajat taqsimlangan holda). */
  firmCards: FirmCard[];
  transactionCount: number;
}

export interface ReportColumn {
  /** Firma `id` si yoki `NO_FIRM`. */
  id: string;
  name: string;
  incomeMinor: MinorUnits;
  /** Kirim hisoblar bo'yicha — jadvalning ichki satrlari uchun. */
  incomeByAccount: Record<string, MinorUnits>;
  /** Firmaga bevosita bog'langan xarajat. */
  directExpenseMinor: MinorUnits;
  /** Umumiy xarajatdan shu firmaga tekkan ulush. */
  sharedExpenseMinor: MinorUnits;
  expenseMinor: MinorUnits;
  profitMinor: MinorUnits;
  /** Foydaning kirimdagi ulushi. Kirim nol bo'lsa — `null`. */
  marginPercent: number | null;
}

export interface FirmReport {
  /** Ustunlar: faol firmalar, kerak bo'lsa oxirida «Firmasiz». */
  columns: ReportColumn[];
  /** «Jami» ustuni — ustunlar yig'indisi bilan AYNAN teng bo'lishi kerak. */
  total: ReportColumn;
  /** Kirim satrlarida ko'rsatiladigan hisoblar, katalog tartibida. */
  accountIds: string[];
  /** Taqsimlanadigan umumiy xarajatning butun summasi. */
  sharedTotalMinor: MinorUnits;
  allocation: ExpenseAllocation;
  /** Har bir firmaning umumiy xarajatdagi ulushi (foizda) — izoh uchun. */
  sharedShares: { id: string; name: string; percent: number }[];
}

export interface DateRange {
  start: IsoDate;
  end: IsoDate;
}

export interface TransactionFilter {
  range?: DateRange;
  kinds?: TransactionKind[];
  firmId?: string | null;
  pointId?: string | null;
  accountId?: string | null;
  categoryId?: string | null;
  search?: string;
  includeDeleted?: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
}

/**
 * Yozuvlar ro'yxati. `total` — filtrga tushgan guruhlar SONI, `totalMinor` esa
 * ularning yig'indisi (hisobot valyutasida). Yig'indi butun tanlov bo'yicha
 * serverda hisoblanadi — bitta sahifadagi qatorlardan chiqarib bo'lmaydi.
 */
export interface TransactionPage extends Page<TransactionBatch> {
  totalMinor: MinorUnits;
}

// ---------------------------------------------------------------------------
// Oylik (ish haqi)
// ---------------------------------------------------------------------------

export const EMPLOYEE_KINDS = ['percent', 'fixed'] as const;
export type EmployeeKind = (typeof EMPLOYEE_KINDS)[number];

export const PAYROLL_STATUSES = ['draft', 'closed'] as const;
export type PayrollStatus = (typeof PAYROLL_STATUSES)[number];

export const EARNING_KINDS = ['salary', 'bonus'] as const;
export type EarningKind = (typeof EARNING_KINDS)[number];

/** Oylik oladigan odam. Ilova foydalanuvchisi bo'lishi SHART emas. */
export interface Employee {
  id: string;
  name: string;
  kind: EmployeeKind;
  /** `fixed` uchun oylik stavka (hisobot valyutasida). `percent` da 0. */
  baseSalaryMinor: MinorUnits;
  active: boolean;
  sortOrder: number;
  note: string;
}

/** Ushlab qolish turi — avans, plastik, qarzdorlik… */
export interface DeductionType {
  id: string;
  name: string;
  active: boolean;
  sortOrder: number;
}

/** `YYYY-MM` ko'rinishidagi oy. */
export type IsoMonth = string;

export interface PayrollEarning {
  id: string;
  /** Qaysi oy uchun hisoblangan. Joriy oydan eski bo'lishi mumkin. */
  period: IsoMonth;
  kind: EarningKind;
  amountMinor: MinorUnits;
  note: string;
}

export interface PayrollDeduction {
  id: string;
  deductionTypeId: string;
  amountMinor: MinorUnits;
}

export interface PayrollPayment {
  id: string;
  date: IsoDate;
  amountMinor: MinorUnits;
  /** Qaysi hisobdan to'langan. `null` — kassadan tashqari manba. */
  accountId: string | null;
  /** Yaratilgan chiqim yozuvi. `null` — chiqim yozuvi yaratilmagan. */
  batchId: string | null;
  note: string;
}

/** Jadvaldagi bitta satr — bitta xodim va uning hisob-kitobi. */
export interface PayrollLine {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeKind: EmployeeKind;
  note: string;
  sortOrder: number;
  earnings: PayrollEarning[];
  deductions: PayrollDeduction[];
  payments: PayrollPayment[];
}

/** Bitta oyning oylik jadvali. */
export interface Payroll {
  id: string;
  period: IsoMonth;
  status: PayrollStatus;
  note: string;
  currency: CurrencyCode;
  lines: PayrollLine[];
  /** Jadvalda ustun bo'lib chiqadigan ushlab qolish turlari. */
  deductionTypes: DeductionType[];
  updatedAt: IsoTimestamp;
}

/** Ro'yxatdagi qisqa ko'rinish. */
export interface PayrollSummary {
  id: string;
  period: IsoMonth;
  status: PayrollStatus;
  currency: CurrencyCode;
  employeeCount: number;
  earnedMinor: MinorUnits;
  deductedMinor: MinorUnits;
  payableMinor: MinorUnits;
  paidMinor: MinorUnits;
  remainingMinor: MinorUnits;
}

/** Bitta satrning hisob-kitobi — `computeLine` qaytaradi. */
export interface PayrollLineTotals {
  earnedMinor: MinorUnits;
  deductedMinor: MinorUnits;
  /** Qo'lga tegishi kerak: hisoblangan − ushlab qolingan. */
  payableMinor: MinorUnits;
  paidMinor: MinorUnits;
  /** Hali to'lanmagan qism. Manfiy bo'lsa — ortiqcha to'langan. */
  remainingMinor: MinorUnits;
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export interface AuditEntry {
  id: string;
  at: IsoTimestamp;
  userId: string;
  userLogin: string;
  action: string;
  entity: string;
  entityId: string;
  details: string;
}

// ---------------------------------------------------------------------------
// Qarzlar
// ---------------------------------------------------------------------------

/** `payable` — biz qarzdormiz, `receivable` — bizga qarzdor. */
export const DEBT_DIRECTIONS = ['payable', 'receivable'] as const;
export type DebtDirection = (typeof DEBT_DIRECTIONS)[number];

export const DEBT_STATUSES = ['active', 'closed'] as const;
export type DebtStatus = (typeof DEBT_STATUSES)[number];

/**
 * Qarz majburiyati.
 *
 * Bank krediti ham, tanishdan olingan pul ham, birovga berilgan qarz ham
 * bitta shakl. Kredit — shu shaklning foizi va muddati bor turi.
 * `counterparty` erkin matn: kodda bank va odam farqlanmaydi.
 */
export interface Debt {
  id: string;
  direction: DebtDirection;
  counterparty: string;
  name: string;
  contractNumber: string;
  firmId: string | null;
  currency: CurrencyCode;
  principalMinor: MinorUnits;
  /** Muddat oyda. `0` — belgilanmagan. */
  termMonths: number;
  startDate: IsoDate;
  /** Qaytarish sanasi. `null` — belgilanmagan. */
  dueDate: IsoDate | null;
  /** «Bu oyga reja». `0` — reja yo'q. */
  monthlyPlanMinor: MinorUnits;
  status: DebtStatus;
  note: string;
  sortOrder: number;
}

/**
 * Bir to'lov. Uch qismi alohida: asosiy qarz qarzni kamaytiradi, foiz va
 * penya esa xarajat. Oddiy qarzda oxirgi ikkisi nol bo'lib qolaveradi.
 */
export interface DebtPayment {
  id: string;
  debtId: string;
  date: IsoDate;
  principalMinor: MinorUnits;
  interestMinor: MinorUnits;
  penaltyMinor: MinorUnits;
  /** Kassadagi yozuv. Yo'nalishga qarab kirim yoki chiqim. */
  batchId: string | null;
  note: string;
}

export interface DebtTotals {
  paidPrincipalMinor: MinorUnits;
  paidInterestMinor: MinorUnits;
  paidPenaltyMinor: MinorUnits;
  /** Uchalasining yig'indisi — kassadan o'tgan umumiy pul. */
  paidTotalMinor: MinorUnits;
  remainingPrincipalMinor: MinorUnits;
  /** To'langan asosiy qarzning ulushi. Summa nol bo'lsa `null`. */
  progressPercent: number | null;
  /** Muddat oxirigacha qolgan kun. Muddat belgilanmagan bo'lsa `null`. */
  daysLeft: number | null;
  /** Muddati o'tgan va qoldiq bor. */
  overdue: boolean;
  lastPaymentDate: IsoDate | null;
}

export interface DebtView extends Debt {
  totals: DebtTotals;
  payments: DebtPayment[];
}

/** Kesim: qarshi tomon yoki valyuta bo'yicha, yo'nalish ichida. */
export interface DebtGroup {
  key: string;
  direction: DebtDirection;
  currency: CurrencyCode;
  count: number;
  principalMinor: MinorUnits;
  paidPrincipalMinor: MinorUnits;
  paidInterestMinor: MinorUnits;
  paidPenaltyMinor: MinorUnits;
  remainingPrincipalMinor: MinorUnits;
}

/** Valyuta bo'yicha sof holat: qarzdorlik ayirib tashlangan. */
export interface DebtPosition {
  currency: CurrencyCode;
  payableMinor: MinorUnits;
  receivableMinor: MinorUnits;
  /** `receivable - payable`. Manfiy bo'lsa qarzdormiz. */
  netMinor: MinorUnits;
}

export interface DebtSummary {
  debts: DebtView[];
  byCounterparty: DebtGroup[];
  positions: DebtPosition[];
}
