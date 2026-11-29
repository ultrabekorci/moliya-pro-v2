/**
 * Klient ↔ server shartnomasi.
 *
 * v1 da har bir server funksiyasi alohida global funksiya edi va istalgan
 * odam ularni `google.script.run.deleteUser(3)` deb chaqira olardi. Endi
 * yagona kirish nuqtasi bor: `rpc(request)`. Har bir metod uchun kerakli
 * ruxsat server tomonda e'lon qilingan (`src/server/router.ts`) va token
 * tekshiruvidan o'tmagan chaqiruv umuman bajarilmaydi.
 */

import type {
  AccountBalance,
  AccountUsage,
  AccountLedger,
  DeductionType,
  EarningKind,
  Employee,
  EmployeeKind,
  IsoMonth,
  Payroll,
  PayrollStatus,
  PayrollSummary,
  FirmReport,
  AppConfig,
  AuditEntry,
  AuthProvider,
  Catalog,
  CurrencyCode,
  DebtDirection,
  DebtStatus,
  DebtSummary,
  DashboardStats,
  DateRange,
  IsoDate,
  Membership,
  MinorUnits,
  Organization,
  OrganizationMember,
  Page,
  Permissions,
  PublicUser,
  Role,
  Transaction,
  TransactionFilter,
  TransactionKind,
  TransactionPage,
  TrendPoint,
  UserStatus,
} from './types';
import type { SliceTrend, TrendReport } from './stats';

export interface SessionInfo {
  /** Sessiya tugash vaqti (ISO 8601). Tokenning o'zi httpOnly cookie'da. */
  expiresAt: string;
  user: PublicUser;
  /** Hozir ochilgan tashkilot. `null` — foydalanuvchi hali hech qayerga a'zo emas. */
  organization: Organization | null;
  /** Shu tashkilotdagi roli va huquqlari. */
  role: Role | null;
  permissions: Permissions;
  /** Foydalanuvchi a'zo bo'lgan barcha tashkilotlar (almashtirgich uchun). */
  memberships: Membership[];
}

/** Kirish sahifasida qaysi tugmalarni ko'rsatish kerakligi. */
export interface AuthOptions {
  password: boolean;
  google: boolean;
  telegram: boolean;
  /** Telegram Login Widget uchun bot nomi. Widget faqat sof nomni tushunadi. */
  telegramBotUsername: string | null;
  /** Telegram ichidagi mini ilova yoqilganmi (`initData` bilan kirish). */
  telegramMiniApp: boolean;
  /** Email yuborish sozlanganmi — parolni tiklash mavjudmi. */
  emailEnabled: boolean;
}

/** Telegram bot orqali kirish urinishi boshlandi. */
export interface TelegramLoginStart {
  /** `t.me` havolasi — brauzer shuni ochadi. */
  url: string;
  /** Holatni so'rashda kerak. Havolaga tushmaydi. */
  linkCode: string;
  pollKey: string;
  /** Botdagi xabarda ham shu turadi — odam mosligini tekshiradi. */
  confirmCode: string;
}

/**
 * Kirish urinishining holati.
 *
 * `ok` bo'lganda sessiya allaqachon ochilgan (cookie shu javob bilan
 * qo'yiladi), shuning uchun natijada to'liq `SessionInfo` qaytadi.
 */
export type TelegramLoginStatus =
  | { status: 'pending' }
  | { status: 'expired' }
  | { status: 'ok'; session: SessionInfo };

/**
 * Telegramni MAVJUD hisobga ulash holati.
 *
 * Kirishdan farqi: yangi sessiya ochilmaydi, shunchaki hisobga yana bitta
 * kirish usuli qo'shiladi.
 */
export type TelegramLinkStatus = { status: 'pending' } | { status: 'expired' } | { status: 'ok' };

/**
 * Telegram mini ilovasidan kirish.
 *
 * `initData` — Telegram bergan imzolangan satr (`window.Telegram.WebApp`).
 * Undagi Telegram ID imzo tekshirilgandan keyingina hisobga olinadi.
 */
export interface TelegramWebAppInput {
  initData: string;
  /** Taklif havolasi orqali kelgan bo'lsa. `initData` dagi `start_param` ham bo'ladi. */
  inviteToken?: string | null;
  /** Telegram hech bir akkauntga ulanmagan bo'lsa — yangisini ochish (foydalanuvchi tanlovi). */
  allowCreate?: boolean;
}

export interface SignUpInput {
  email: string;
  password: string;
  displayName?: string;
  /** Taklif havolasi orqali kelgan bo'lsa. */
  inviteToken?: string | null;
}

export interface SignInInput {
  /** Email yoki eski uslubdagi login. */
  identifier: string;
  password: string;
}

export interface CreateOrganizationInput {
  name: string;
}

export interface InviteMemberInput {
  email: string;
  role: Role;
  permissions?: Permissions;
}

export interface UpdateMemberInput {
  userId: string;
  role: Role;
  status?: UserStatus;
  permissions?: Permissions;
}

export interface InvitePreview {
  organizationName: string;
  email: string;
  role: Role;
  /** Shu email bilan hisob allaqachon bormi. */
  accountExists: boolean;
}

/** Ilova ishga tushganda kerak bo'ladigan hamma narsa — bitta so'rovda. */
export interface Bootstrap {
  organization: Organization;
  config: AppConfig;
  catalog: Catalog;
  balances: AccountBalance[];
  rates: Record<string, number>;
  today: IsoDate;
  serverTimeZone: string;
  /** AI xulosasi sozlanganmi — sozlanmagan tugma ko'rsatilmaydi. */
  aiEnabled: boolean;
}

export interface AmountInput {
  accountId: string;
  /** Foydalanuvchi kiritgan matn — server o'zi minor birlikka aylantiradi. */
  amount: string;
}

export interface SaveTransactionInput {
  /** Mavjud guruhni tahrirlash uchun. Bo'sh bo'lsa — yangi yozuv. */
  batchId?: string | null;
  kind: TransactionKind;
  date: IsoDate;
  pointId?: string | null;
  firmId?: string | null;
  categoryId?: string | null;
  note?: string;
  /** `income` uchun: bir nechta hisobga bir vaqtda tushum. */
  entries?: AmountInput[];
  /** `expense` va `transfer` uchun: pul chiqadigan hisob va summa. */
  accountId?: string;
  amount?: string;
  /** Faqat `transfer`: pul tushadigan hisob va u yerdagi summa. */
  counterAccountId?: string | null;
  counterAmount?: string | null;
}

export interface CatalogItemInput {
  id?: string | null;
  name: string;
  active?: boolean;
  sortOrder?: number;
  /** Foydalanuvchi o'xshash nom borligini ko'rib, baribir saqlashni tanladi. */
  allowSimilar?: boolean;
}

export interface FirmInput extends CatalogItemInput {
  expenseAllocation?: AppConfig['sharedExpenseAllocation'];
}

export interface AccountInput extends CatalogItemInput {
  currency: CurrencyCode;
  showInBalance?: boolean;
  /** Bo'sh — haqiqiy hisob. To'ldirilgan — puli shu hisobga tushadigan kanal. */
  settlesIntoId?: string | null;
  usage?: AccountUsage;
}

export interface PointInput extends CatalogItemInput {
  firmId: string;
  excludeFromRevenue?: boolean;
}

export interface CategoryInput extends CatalogItemInput {
  /** Eski mijozlar uchun qabul qilinadi, lekin e'tiborsiz: hamma kategoriya — chiqim. */
  kind?: 'income' | 'expense' | 'both';
  icon?: string | null;
}

export interface DashboardQuery {
  range: DateRange;
  previousRange: DateRange;
  firmId?: string | null;
}

export interface BalanceQuery {
  asOf?: IsoDate | null;
}

export interface EmployeeInput {
  id?: string | null;
  name: string;
  kind: EmployeeKind;
  baseSalaryMinor?: number;
  active?: boolean;
  sortOrder?: number;
  note?: string;
  allowSimilar?: boolean;
}

export interface DeductionTypeInput {
  id?: string | null;
  name: string;
  active?: boolean;
  sortOrder?: number;
  allowSimilar?: boolean;
}

export interface PayrollLineInput {
  lineId: string;
  note?: string;
  earnings?: { period: IsoMonth; kind?: EarningKind; amountMinor: number; note?: string }[];
  deductions?: { deductionTypeId: string; amountMinor: number }[];
}

export interface PayrollPayInput {
  lineId: string;
  date: IsoDate;
  amountMinor: number;
  /** Kassadan chiqim yozuvi yaratilsinmi. */
  postExpense?: boolean;
  accountId?: string | null;
  /** `postExpense` bo'lsa majburiy — chiqim kategoriyasi. */
  categoryId?: string | null;
  note?: string;
}

export interface DebtInput {
  id?: string | null;
  name: string;
  contractNumber?: string;
  /** Ixtiyoriy: kredit birorta firmaga tegishli bo'lmasligi mumkin. */
  firmId?: string | null;
  currency: CurrencyCode;
  principalMinor: number;
  termMonths?: number;
  startDate: IsoDate;
  status?: DebtStatus;
  /** Yo'nalish: biz qarzdormizmi yoki bizga qarzdormi. */
  direction?: DebtDirection;
  counterparty?: string;
  dueDate?: IsoDate | null;
  monthlyPlanMinor?: number;
  note?: string;
  sortOrder?: number;
}

export interface DebtPayInput {
  debtId: string;
  date: IsoDate;
  principalMinor?: number;
  interestMinor?: number;
  penaltyMinor?: number;
  /** Kassadan chiqim yozuvi yaratilsinmi. */
  postExpense?: boolean;
  accountId?: string | null;
  /** `postExpense` bo'lsa majburiy. */
  categoryId?: string | null;
  note?: string;
}

// ---------------------------------------------------------------------------
// Fayldan import
// ---------------------------------------------------------------------------

export const IMPORT_KINDS = ['payroll', 'transactions'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const REFERENCE_KINDS = [
  'employee',
  'deductionType',
  'firm',
  'point',
  'account',
  'category',
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/** `mapTo` kaliti: nom turli ma'lumotnomalarda takrorlanishi mumkin. */
export function referenceKey(kind: ReferenceKind, name: string): string {
  return `${kind}:${name}`;
}

/**
 * `mapTo` qiymati shu prefiks bilan boshlansa — u ilovadagi yozuvning `id` si
 * emas, SHU FAYLDAGI boshqa nom. Bir faylning o'zida bitta narsa ikki xil
 * yozilgan bo'lishi odatiy hol («Perechislenie» va «Perechisleniya»); shunda
 * ikkitasi emas, bitta yozuv ochiladi va satrlar birga tushadi.
 */
export const FILE_REFERENCE_PREFIX = 'file:';

/** Faylda uchragan, lekin ilovada hali yo'q ma'lumotnoma yozuvi. */
export interface MissingReference {
  kind: ReferenceKind;
  name: string;
  /** Faylda necha marta uchradi — qaysi biri muhimligini ko'rsatadi. */
  count: number;
  /** Qo'shimcha tafsilot: xodim turi, nuqtaning firmasi va h.k. */
  hint?: string;
  /**
   * Shu nomga o'xshaydigan yozuvlar, eng yaqini birinchi: ilovadagi yozuv
   * yoki `FILE_REFERENCE_PREFIX` bilan — shu fayldagi boshqa nom.
   * Bu faqat taklif, oldindan tanlab qo'yilmaydi: noto'g'ri birlashtirishni
   * keyin sezmay qolish mumkin.
   */
  suggestions?: { id: string; name: string }[];
}

export interface ImportPreview {
  kind: ImportKind;
  fileName: string;
  /** Nuqta nomiga qarab taklif qilingan firma: nuqta nomi -> firma `id`. */
  firmSuggestions?: Record<string, string>;
  /**
   * «Mavjudiga bog'lash» ro'yxati: turi -> ilovadagi yozuvlar. Faqat
   * yetishmayotgan turlar uchun to'ldiriladi — hisoblar yuztadan oshishi
   * mumkin, ularni bekorga jo'natishning hojati yo'q.
   */
  options?: Partial<Record<ReferenceKind, { id: string; name: string }[]>>;
  /**
   * Yangi hisob «qayerga tushadi» uchun tanlov: ilovadagi mustaqil hisoblar
   * va shu fayldagi boshqa hisob nomlari (`FILE_REFERENCE_PREFIX` bilan).
   */
  settleTargets?: { id: string; name: string }[];
  /** «12 oy, 43 xodim» kabi qisqa xulosa. */
  summary: { label: string; value: string }[];
  /** Tasdiqlansa yaratiladigan ma'lumotnoma yozuvlari. */
  missing: MissingReference[];
  /** Import qilishga xalaqit bermaydigan, lekin ko'rsatilishi kerak holatlar. */
  warnings: string[];
  /** Import qilib bo'lmasligining sabablari. */
  errors: string[];
}

export interface ImportFileInput {
  kind: ImportKind;
  fileName: string;
  /** Fayl mazmuni base64 ko'rinishida. */
  fileBase64: string;
  /** Oylik uchun: varaq nomlarida yil yo'q, shuning uchun alohida beriladi. */
  year?: number;
}

export interface ImportApplyInput extends ImportFileInput {
  /** Foydalanuvchi yaratishga rozilik bergan yozuvlar. */
  create: { kind: ReferenceKind; name: string }[];
  /**
   * «Mavjudiga bog'lash»: `referenceKey(turi, nom)` -> mavjud yozuv `id`.
   * Fayldagi nom o'sha yozuvning taxallusiga aylanadi, ya'ni satrlari
   * mavjud yozuvga tushadi va yangisi YARATILMAYDI — `create` da tursa ham.
   */
  mapTo?: Record<string, string>;
  /**
   * Yangi savdo nuqtasi qaysi firmaga: nuqta nomi -> firma `id`.
   * Berilmagan nuqta FIRMASIZ yaratiladi — bu xato emas, ba'zi nuqtalar
   * (umumiy kassa, direktor xarajati) hech qaysi firmaga tegishli emas.
   */
  pointFirm?: Record<string, string>;
  /** Yangi hisobning valyutasi: nom -> ISO kod. Berilmasa hisobot valyutasi. */
  accountCurrency?: Record<string, string>;
  /**
   * Yangi hisob qaysi hisobga tushadi: nom -> mavjud hisob `id` si yoki
   * `FILE_REFERENCE_PREFIX` bilan shu fayldagi boshqa hisob nomi.
   * Berilgan hisob KANALGA aylanadi: puli o'zida turmaydi.
   */
  accountSettlesInto?: Record<string, string>;
}

export interface ImportResult {
  created: { label: string; count: number }[];
  imported: { label: string; count: number }[];
  warnings: string[];
}

export interface ImportTemplate {
  fileName: string;
  /** CSV matni — brauzer uni faylga saqlaydi. */
  content: string;
  /** Ustunlar nima uchun kerakligi. */
  notes: string[];
}

export interface ReportQuery {
  range: DateRange;
  previousRange: DateRange;
  firmId?: string | null;
  pointId?: string | null;
  accountId?: string | null;
}

export interface ReportResult {
  baseCurrency: CurrencyCode;
  stats: DashboardStats;
  /** Taqqoslash grafigi uchun oldingi davrning egri chizig'i. */
  previousTrend: TrendPoint[];
  firmReport: FirmReport;
  /** Oylar (uzun davrda yillar) bo'yicha firma kesimi. */
  trendReport: TrendReport;
  /** Savdo nuqtalari va chiqim kategoriyalari — oylar kesimida. */
  pointTrend: SliceTrend;
  categoryTrend: SliceTrend;
}

/** Hisobot uchun AI xulosasi. */
export interface AiSummary {
  /** `false` — `GEMINI_API_KEY` sozlanmagan, tugma ko'rsatilmaydi. */
  available: boolean;
  text: string;
  /** Qaysi model javob bergani — nosozlikni topish uchun. */
  model?: string;
}

export interface AccountLedgerQuery {
  accountId: string;
  range: DateRange;
  /** So'nggi harakatlar soni. */
  limit?: number;
}

export interface FxQuery {
  date: IsoDate;
  currency: CurrencyCode;
}

export interface FxRateResult {
  currency: CurrencyCode;
  rate: number;
  /** Kurs aslida qaysi kunga tegishli (dam olish kunlarida oldingi kun bo'lishi mumkin). */
  effectiveDate: IsoDate;
  source: string;
}

export interface ManualFxInput {
  date: IsoDate;
  currency: CurrencyCode;
  rate: number;
}

export interface ListTransactionsQuery {
  filter?: TransactionFilter;
  offset?: number;
  limit?: number;
  /** Guruhlangan ko'rinish (Kirim jadvali uchun) yoki tekis ro'yxat. */
  grouped?: boolean;
}

export interface DeleteInput {
  id: string;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

/** Kirish ekranida kerak bo'ladigan, maxfiy bo'lmagan holat. */
export interface AppStatus {
  /** Ochiq ro'yxatdan o'tish yoqilganmi. */
  signUpEnabled: boolean;
  appName: string;
}

/** Metod nomi → (parametr, natija) juftligi. */
export interface ApiContract {
  'app.status': { params: Record<string, never>; result: AppStatus };
  'auth.options': { params: Record<string, never>; result: AuthOptions };
  'auth.signUp': { params: SignUpInput; result: SessionInfo };
  'auth.signIn': { params: SignInInput; result: SessionInfo };
  'auth.logout': { params: Record<string, never>; result: { ok: true } };
  'auth.session': { params: Record<string, never>; result: SessionInfo };
  'auth.changePassword': { params: ChangePasswordInput; result: { ok: true } };
  'auth.setPassword': { params: { password: string }; result: { ok: true } };
  'auth.requestPasswordReset': { params: { email: string }; result: { ok: true } };
  'auth.resetPassword': { params: { token: string; password: string }; result: { ok: true } };
  'auth.verifyEmail': { params: { token: string }; result: { ok: true } };
  'auth.resendVerification': { params: Record<string, never>; result: { ok: true } };
  'auth.unlinkProvider': { params: { provider: AuthProvider }; result: { ok: true } };
  'auth.telegramStart': { params: { inviteToken?: string | null }; result: TelegramLoginStart };
  'auth.telegramCheck': { params: { linkCode: string; pollKey: string }; result: TelegramLoginStatus };
  'auth.telegramWebApp': { params: TelegramWebAppInput; result: SessionInfo };
  'auth.telegramLink': { params: { linkCode: string; pollKey: string }; result: TelegramLinkStatus };

  'org.create': { params: CreateOrganizationInput; result: { id: string } };
  'org.switch': { params: { organizationId: string }; result: SessionInfo };
  'org.rename': { params: { name: string }; result: Organization };
  'org.leave': { params: Record<string, never>; result: { ok: true } };
  'org.members': { params: Record<string, never>; result: OrganizationMember[] };
  'org.invite': { params: InviteMemberInput; result: { id: string; inviteUrl: string | null } };
  'org.cancelInvite': { params: DeleteInput; result: { ok: true } };
  'org.updateMember': { params: UpdateMemberInput; result: { ok: true } };
  'org.removeMember': { params: { userId: string }; result: { ok: true } };
  'org.invitePreview': { params: { token: string }; result: InvitePreview };
  'org.acceptInvite': { params: { token: string }; result: SessionInfo };

  'app.bootstrap': { params: Record<string, never>; result: Bootstrap };

  'tx.list': { params: ListTransactionsQuery; result: Page<Transaction> };
  'tx.listGrouped': { params: ListTransactionsQuery; result: TransactionPage };
  'tx.save': { params: SaveTransactionInput; result: { batchId: string } };
  'tx.delete': { params: DeleteInput; result: { ok: true } };
  'tx.balances': { params: BalanceQuery; result: AccountBalance[] };
  /** Bir nechta sana uchun qoldiqlar bitta so'rovda (kichik grafiklar). */
  'tx.balanceHistory': { params: { dates: IsoDate[] }; result: Record<string, number[]> };
  'tx.accountLedger': { params: AccountLedgerQuery; result: AccountLedger };
  'tx.dashboard': { params: DashboardQuery; result: DashboardStats };
  'tx.report': { params: ReportQuery; result: ReportResult };

  'debt.list': { params: Record<string, never>; result: DebtSummary };
  'debt.save': { params: DebtInput; result: { id: string } };
  'debt.delete': { params: DeleteInput; result: { ok: true } };
  'debt.pay': { params: DebtPayInput; result: { id: string } };
  'debt.deletePayment': { params: DeleteInput; result: { ok: true } };
  'ai.summary': { params: ReportQuery; result: AiSummary };

  'catalog.get': { params: Record<string, never>; result: Catalog };
  'catalog.saveFirm': { params: FirmInput; result: { id: string } };
  'catalog.saveAccount': { params: AccountInput; result: { id: string } };
  'catalog.savePoint': { params: PointInput; result: { id: string } };
  'catalog.saveCategory': { params: CategoryInput; result: { id: string } };
  'catalog.deleteFirm': { params: DeleteInput; result: { ok: true } };
  'catalog.deleteAccount': { params: DeleteInput; result: { ok: true } };
  'catalog.deletePoint': { params: DeleteInput; result: { ok: true } };
  'catalog.deleteCategory': { params: DeleteInput; result: { ok: true } };

  'config.get': { params: Record<string, never>; result: AppConfig };
  'config.save': { params: Partial<AppConfig>; result: AppConfig };

  'fx.rate': { params: FxQuery; result: FxRateResult };
  'fx.setManual': { params: ManualFxInput; result: FxRateResult };

  'payroll.employees': { params: Record<string, never>; result: Employee[] };
  'payroll.saveEmployee': { params: EmployeeInput; result: Employee };
  'payroll.deleteEmployee': { params: DeleteInput; result: { ok: true } };
  'payroll.deductionTypes': { params: Record<string, never>; result: DeductionType[] };
  'payroll.saveDeductionType': { params: DeductionTypeInput; result: DeductionType };
  'payroll.deleteDeductionType': { params: DeleteInput; result: { ok: true } };

  'payroll.list': { params: Record<string, never>; result: PayrollSummary[] };
  'payroll.get': { params: { id: string }; result: Payroll };
  'payroll.create': { params: { period: IsoMonth }; result: Payroll };
  'payroll.setStatus': { params: { id: string; status: PayrollStatus }; result: Payroll };
  'payroll.delete': { params: DeleteInput; result: { ok: true } };
  'payroll.saveLine': { params: PayrollLineInput; result: Payroll };
  'payroll.addLine': { params: { payrollId: string; employeeId: string }; result: Payroll };
  'payroll.removeLine': { params: { lineId: string }; result: Payroll };
  'payroll.pay': { params: PayrollPayInput; result: Payroll };
  'payroll.deletePayment': { params: DeleteInput; result: Payroll };

  'import.template': {
    params: { kind: ImportKind; period?: IsoMonth; extraMonths?: number };
    result: ImportTemplate;
  };
  'import.preview': { params: ImportFileInput; result: ImportPreview };
  'import.apply': { params: ImportApplyInput; result: ImportResult };

  'audit.list': { params: { offset?: number; limit?: number }; result: Page<AuditEntry> };
}

export type ApiMethod = keyof ApiContract;
export type ApiParams<M extends ApiMethod> = ApiContract[M]['params'];
export type ApiResult<M extends ApiMethod> = ApiContract[M]['result'];

/**
 * So'rovda token YO'Q: u `httpOnly` cookie'da yuriydi, ya'ni JavaScript uni
 * o'qiy olmaydi va XSS orqali o'g'irlab bo'lmaydi.
 */
export interface RpcRequest<M extends ApiMethod = ApiMethod> {
  method: M;
  params: ApiParams<M>;
}

export type RpcResponse<M extends ApiMethod = ApiMethod> =
  | { ok: true; data: ApiResult<M> }
  | { ok: false; error: RpcError };

export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'VALIDATION',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface RpcError {
  code: ErrorCode;
  message: string;
  /** Qaysi maydon xato — forma validatsiyasi uchun. */
  field?: string;
}

/** Klientda ham, serverda ham ishlatiladigan xato sinfi. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly field?: string;

  constructor(code: ErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (field !== undefined) this.field = field;
  }

  toRpcError(): RpcError {
    return this.field === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, field: this.field };
  }
}

export function validationError(message: string, field?: string): AppError {
  return new AppError('VALIDATION', message, field);
}

/** Hisobot valyutasidagi summani ko'rsatish uchun yordamchi tur. */
export interface BaseAmount {
  minor: MinorUnits;
  currency: CurrencyCode;
}
