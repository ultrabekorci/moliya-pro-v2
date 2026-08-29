'use client';

/**
 * Sozlamalar: ma'lumotnomalar, xodimlar, umumiy parametrlar, valyuta kursi,
 * amallar tarixi.
 *
 * Firmalar, hisoblar va savdo nuqtalari shu yerdan boshqariladi — kodda
 * hech qanday biznes nomi yozilmagan.
 */

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { call, errorMessage } from '@/lib/api';
import { useApp, useToast } from '@/components/providers';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Field,
  FormError,
  IconButton,
  Modal,
  Select,
  Spinner,
  useFormSubmit,
} from '@/components/ui';
import { ACTION_LABELS, isOwner, RESOURCE_LABELS, ROLE_DEFAULTS, ROLE_LABELS } from '@/shared/permissions';
import { ACTIONS, EMPLOYEE_KINDS, EXPENSE_ALLOCATIONS, RESOURCES, ROLES } from '@/shared/types';
import type {
  Account,
  Action,
  AppConfig,
  AuditEntry,
  AuthProvider,
  Category,
  DeductionType,
  Employee,
  EmployeeKind,
  ExpenseAllocation,
  Firm,
  OrganizationMember,
  Permissions,
  Point,
  Resource,
  Role,
  UserStatus,
} from '@/shared/types';
import type { Column } from '@/components/ui';
import { ImportSection } from './import-section';
import { ALLOCATION_LABELS, CatalogEditor, USAGE_LABELS } from '@/components/catalog-editor';
import type { CatalogKind, EditorState } from '@/components/catalog-editor';
import { formatMinor, minorToMajor, parseAmountToMinor } from '@/shared/money';
import type { MailTestResult } from '@/shared/api';
import { checkPasswordStrength } from '@/shared/validation';

type Section =
  | 'general'
  | 'fx'
  | 'import'
  | 'firms'
  | 'accounts'
  | 'points'
  | 'categories'
  | 'employees'
  | 'deductions'
  | 'members'
  | 'audit'
  | 'profile'
  | 'providers';

interface SectionItem {
  id: Section;
  label: string;
  /** Yon menyuda nom yonida turadigan son. */
  count?: number;
  visible: boolean;
}

export default function SettingsPage() {
  const app = useApp();

  const canConfig = app.allowed('config', 'view');
  const canCatalog = app.allowed('catalog', 'view');
  const canMembers = app.allowed('members', 'view');
  const canAudit = app.allowed('audit', 'view');
  const canPayroll = app.allowed('payroll', 'view');

  const groups: { label: string; items: SectionItem[] }[] = [
    {
      label: 'Tashkilot',
      items: [
        { id: 'general', label: 'Umumiy', visible: canConfig },
        { id: 'fx', label: 'Valyuta kursi', visible: canConfig },
        { id: 'import', label: 'Fayldan import', visible: canConfig },
      ],
    },
    {
      label: 'Ma’lumotnomalar',
      items: [
        { id: 'firms', label: 'Firmalar', count: app.catalog.firms.length, visible: canCatalog },
        { id: 'accounts', label: 'Hisoblar', count: app.catalog.accounts.length, visible: canCatalog },
        { id: 'points', label: 'Savdo nuqtalari', count: app.catalog.points.length, visible: canCatalog },
        { id: 'categories', label: 'Kategoriyalar', count: app.catalog.categories.length, visible: canCatalog },
      ],
    },
    {
      label: 'Oylik',
      items: [
        { id: 'employees', label: 'Xodimlar (oylik)', visible: canPayroll },
        { id: 'deductions', label: 'Ushlab qolish turlari', visible: canPayroll },
      ],
    },
    {
      label: 'Jamoa',
      items: [
        { id: 'members', label: 'Xodimlar', visible: canMembers },
        { id: 'audit', label: 'Amallar tarixi', visible: canAudit },
      ],
    },
    {
      label: 'Shaxsiy',
      items: [
        // Shaxsiy bo'limlar tashkilot huquqlariga bog'liq emas — har doim ochiq.
        { id: 'profile', label: 'Hisobim', visible: true },
        { id: 'providers', label: 'Kirish usullari', visible: true },
      ],
    },
  ];

  const available = groups.flatMap((group) => group.items.filter((item) => item.visible));
  const [section, setSection] = useState<Section>(available[0]?.id ?? 'profile');

  return (
    <div className="settings">
      <nav className="settings__nav" aria-label="Sozlamalar bo‘limlari">
        <div className="settings__nav-head">
          <h1 className="settings__title">Sozlamalar</h1>
          <span className="settings__subtitle">
            {app.organization.name} · {ROLE_LABELS[app.role].toLowerCase()}
          </span>
        </div>

        {groups.map((group) => {
          const items = group.items.filter((item) => item.visible);
          if (items.length === 0) return null;
          return (
            <div className="settings__group" key={group.label}>
              <span className="settings__group-label">{group.label}</span>
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`settings__link${section === item.id ? ' settings__link--active' : ''}`}
                  aria-current={section === item.id ? 'true' : undefined}
                  onClick={() => setSection(item.id)}
                >
                  {item.label}
                  {item.count === undefined ? null : <span className="settings__count">{item.count}</span>}
                </button>
              ))}
            </div>
          );
        })}
      </nav>

      <div className="settings__body">
        {section === 'general' ? <GeneralSection /> : null}
        {section === 'fx' ? <FxSection /> : null}
        {section === 'import' ? <ImportSection /> : null}
        {section === 'firms' ? <CatalogSection kind="firm" /> : null}
        {section === 'accounts' ? <CatalogSection kind="account" /> : null}
        {section === 'points' ? <CatalogSection kind="point" /> : null}
        {section === 'categories' ? <CatalogSection kind="category" /> : null}
        {section === 'employees' ? <EmployeesSection /> : null}
        {section === 'deductions' ? <DeductionTypesSection /> : null}
        {section === 'members' ? <MembersTab /> : null}
        {section === 'audit' ? <AuditTab /> : null}
        {section === 'profile' ? <ProfileSection /> : null}
        {section === 'providers' ? <ProvidersCard /> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ma'lumotnomalar
// ---------------------------------------------------------------------------

const DELETE_METHOD = {
  firm: 'catalog.deleteFirm',
  account: 'catalog.deleteAccount',
  point: 'catalog.deletePoint',
  category: 'catalog.deleteCategory',
} as const;

const CATEGORY_KIND_LABELS: Record<Category['kind'], string> = {
  income: 'Kirim',
  expense: 'Chiqim',
  both: 'Ikkalasi',
};

const SECTION_TEXT: Record<CatalogKind, { title: string; add: string; about: string; empty: string }> = {
  firm: {
    title: 'Firmalar',
    add: '+ Firma',
    about: 'Savdo nuqtalari firmaga bog‘lanadi — hisobotdagi kesim shundan chiqadi.',
    empty: 'Birinchi firmani qo‘shing — savdo nuqtalari shunga bog‘lanadi.',
  },
  account: {
    title: 'Hisoblar (to‘lov turlari)',
    add: '+ Hisob',
    about: 'Naqd, Uzcard, Bank, Dollar kassa… Qoldiqlar Hisoblar bo‘limida ko‘rinadi.',
    empty: 'Naqd, Uzcard, Bank, Dollar kassa… nechta kerak bo‘lsa.',
  },
  point: {
    title: 'Savdo nuqtalari',
    add: '+ Nuqta',
    about: 'Kirim formasida shu ro‘yxat chiqadi. Nuqta tanlansa firma o‘zi aniqlanadi.',
    empty: 'Kirim yozuvlari savdo nuqtasiga bog‘lanadi — birinchisini qo‘shing.',
  },
  category: {
    title: 'Kategoriyalar',
    add: '+ Kategoriya',
    about: 'Chiqim formasida shu ro‘yxat chiqadi. Turi qaysi formada ko‘rinishini belgilaydi.',
    empty: 'Chiqim yozuvlari kategoriyaga bog‘lanadi — birinchisini qo‘shing.',
  },
};

/**
 * Ma'lumotnoma bo'limi. To'rtala ro'yxat bitta komponentda: tahrirlash oynasi
 * va o'chirish tasdig'i ular uchun bir xil, faqat ustunlar farq qiladi.
 */
function CatalogSection({ kind }: { kind: CatalogKind }) {
  const app = useApp();
  const { toast } = useToast();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);

  const canEdit = app.allowed('catalog', 'edit');
  const canDelete = app.allowed('catalog', 'delete');
  const text = SECTION_TEXT[kind];

  const actions = (id: string, name: string, open: () => void) => (
    <div className="row-actions">
      {canEdit ? <IconButton label="Tahrirlash" icon="✎" onClick={open} /> : null}
      {canDelete ? <IconButton label="O'chirish" icon="🗑" danger onClick={() => setRemoving({ id, name })} /> : null}
    </div>
  );

  const status = <T extends { active: boolean }>(): Column<T> => ({
    header: 'Holat',
    width: '110px',
    render: (row) => <Badge ok={row.active}>{row.active ? 'Faol' : 'Nofaol'}</Badge>,
  });

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">{text.title}</h2>
          <p className="settings__section-about">{text.about}</p>
        </div>
        {canEdit ? (
          <Button variant="primary" onClick={() => setEditor({ kind })}>
            {text.add}
          </Button>
        ) : null}
      </div>

      <section className="panel">
        {kind === 'firm' ? (
          <DataTable<Firm>
            rows={app.catalog.firms}
            rowKey={(firm) => firm.id}
            empty={<EmptyState title="Firmalar yo‘q" hint={text.empty} />}
            columns={[
              { header: 'Nom', render: (firm) => firm.name },
              { header: 'Umumiy xarajat', render: (firm) => ALLOCATION_LABELS[firm.expenseAllocation] },
              {
                header: 'Nuqtalar',
                align: 'right',
                width: '100px',
                render: (firm) => String(app.catalog.points.filter((point) => point.firmId === firm.id).length),
              },
              status<Firm>(),
              {
                header: '',
                align: 'right',
                width: '90px',
                render: (firm) => actions(firm.id, firm.name, () => setEditor({ kind: 'firm', firm })),
              },
            ]}
          />
        ) : null}

        {kind === 'account' ? (
          <DataTable<Account>
            rows={app.catalog.accounts}
            rowKey={(account) => account.id}
            empty={<EmptyState title="Hisoblar yo‘q" hint={text.empty} />}
            columns={[
              { header: 'Nom', render: (account) => account.name },
              { header: 'Valyuta', width: '100px', render: (account) => account.currency },
              {
                header: 'Qayerga tushadi',
                width: '150px',
                render: (account) =>
                  account.settlesIntoId
                    ? (app.accountById(account.settlesIntoId)?.name ?? '—')
                    : 'o‘zida turadi',
              },
              { header: 'Ko‘rinadi', width: '140px', render: (account) => USAGE_LABELS[account.usage] },
              {
                header: 'Balansda',
                width: '110px',
                render: (account) => (account.settlesIntoId ? '—' : account.showInBalance ? 'Ha' : "Yo'q"),
              },
              status<Account>(),
              {
                header: '',
                align: 'right',
                width: '90px',
                render: (account) => actions(account.id, account.name, () => setEditor({ kind: 'account', account })),
              },
            ]}
          />
        ) : null}

        {kind === 'point' ? (
          <DataTable<Point>
            rows={app.catalog.points}
            rowKey={(point) => point.id}
            empty={<EmptyState title="Savdo nuqtalari yo‘q" hint={text.empty} />}
            columns={[
              { header: 'Nom', render: (point) => point.name },
              { header: 'Firma', render: (point) => app.firmById(point.firmId)?.name ?? '—' },
              {
                header: 'Daromadga kiradi',
                width: '150px',
                render: (point) => (point.excludeFromRevenue ? "Yo'q" : 'Ha'),
              },
              status<Point>(),
              {
                header: '',
                align: 'right',
                width: '90px',
                render: (point) => actions(point.id, point.name, () => setEditor({ kind: 'point', point })),
              },
            ]}
          />
        ) : null}

        {kind === 'category' ? (
          <DataTable<Category>
            rows={app.catalog.categories}
            rowKey={(category) => category.id}
            empty={<EmptyState title="Kategoriyalar yo‘q" hint={text.empty} />}
            columns={[
              { header: 'Nom', render: (category) => category.name },
              { header: 'Turi', width: '130px', render: (category) => CATEGORY_KIND_LABELS[category.kind] },
              status<Category>(),
              {
                header: '',
                align: 'right',
                width: '90px',
                render: (category) =>
                  actions(category.id, category.name, () => setEditor({ kind: 'category', category })),
              },
            ]}
          />
        ) : null}
      </section>

      {kind === 'category' ? <CategoryPreview /> : null}

      {editor ? <CatalogEditor state={editor} onClose={() => setEditor(null)} /> : null}

      {removing ? (
        <ConfirmDialog
          title="O‘chirish"
          message={`«${removing.name}» o‘chirilsinmi?`}
          confirmText="O'chirish"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            void (async () => {
              try {
                await call(DELETE_METHOD[kind], { id: target.id });
                toast('O‘chirildi', 'success');
                await app.refreshCatalog();
              } catch (error) {
                // Ishlatilayotgan yozuvni o'chirish taqiqlangan — server sababini tushuntiradi.
                toast(errorMessage(error), 'error');
              }
            })();
          }}
        />
      ) : null}
    </>
  );
}

/** Kategoriyalar chiqim formasida qanday ko'rinishini ko'rsatadi. */
function CategoryPreview() {
  const app = useApp();
  const visible = app.catalog.categories.filter((category) => category.active && category.kind !== 'income');

  return (
    <section className="panel">
      <div className="panel__head">
        <h3 className="panel__title">Chiqim formasida shunday ko‘rinadi</h3>
      </div>
      <div className="panel__body">
        {visible.length === 0 ? (
          <p className="settings__section-about">Faol chiqim kategoriyasi yo‘q — forma bo‘sh ro‘yxat ko‘rsatadi.</p>
        ) : (
          <div className="chip-row">
            {visible.map((category) => (
              <span className="chip" key={category.id}>
                {category.name}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Oylik ma'lumotnomalari
// ---------------------------------------------------------------------------

const EMPLOYEE_KIND_LABELS: Record<EmployeeKind, string> = {
  percent: 'Foizli',
  fixed: 'Fiksli',
};

/** Oylik oladigan xodimlar. Bular ilova FOYDALANUVCHILARI emas. */
function EmployeesSection() {
  const app = useApp();
  const { toast } = useToast();
  const [rows, setRows] = useState<Employee[] | null>(null);
  const [editing, setEditing] = useState<Employee | null | undefined>(undefined);
  const [removing, setRemoving] = useState<Employee | null>(null);

  const canEdit = app.allowed('payroll', 'edit');
  const canDelete = app.allowed('payroll', 'delete');

  const load = useCallback(async () => {
    try {
      setRows(await call('payroll.employees', {}));
    } catch (error) {
      toast(errorMessage(error), 'error');
      setRows([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Xodimlar (oylik)</h2>
          <p className="settings__section-about">
            Oylik oladigan odamlar. Bu ro‘yxat ilovaga kiradigan foydalanuvchilardan alohida — ularning ko‘pi
            tizimga umuman kirmaydi.
          </p>
        </div>
        {canEdit ? (
          <Button variant="primary" onClick={() => setEditing(null)}>
            + Xodim
          </Button>
        ) : null}
      </div>

      <section className="panel">
        {rows === null ? (
          <Spinner />
        ) : (
          <DataTable<Employee>
            rows={rows}
            rowKey={(row) => row.id}
            empty={<EmptyState title="Xodimlar yo‘q" hint="Birinchi xodimni qo‘shing." />}
            columns={[
              { header: 'Ism', render: (row) => row.name },
              { header: 'Turi', width: '110px', render: (row) => EMPLOYEE_KIND_LABELS[row.kind] },
              {
                header: 'Stavka',
                align: 'right',
                width: '150px',
                render: (row) =>
                  row.kind === 'fixed'
                    ? formatMinor(row.baseSalaryMinor, app.baseCurrency, { maxDecimals: 0 })
                    : '— (qo‘lda)',
              },
              {
                header: 'Holat',
                width: '110px',
                render: (row) => <Badge ok={row.active}>{row.active ? 'Faol' : 'Nofaol'}</Badge>,
              },
              {
                header: '',
                align: 'right',
                width: '90px',
                render: (row) => (
                  <div className="row-actions">
                    {canEdit ? <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(row)} /> : null}
                    {canDelete ? (
                      <IconButton label="O'chirish" icon="🗑" danger onClick={() => setRemoving(row)} />
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </section>

      {editing !== undefined ? (
        <EmployeeEditor
          employee={editing}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setEditing(undefined);
            await load();
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title="Xodimni o‘chirish"
          message={`«${removing.name}» o‘chirilsinmi? Oylik jadvalida ishlatilgan bo‘lsa o‘chmaydi — nofaol qiling.`}
          confirmText="O'chirish"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            void (async () => {
              try {
                await call('payroll.deleteEmployee', { id: target.id });
                toast('O‘chirildi', 'success');
                await load();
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

function EmployeeEditor({
  employee,
  onClose,
  onSaved,
}: {
  employee: Employee | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const app = useApp();
  const { toast } = useToast();
  const [name, setName] = useState(employee?.name ?? '');
  const [kind, setKind] = useState<EmployeeKind>(employee?.kind ?? 'fixed');
  const [salary, setSalary] = useState(
    employee && employee.baseSalaryMinor !== 0 ? String(minorToMajor(employee.baseSalaryMinor, app.baseCurrency)) : '',
  );
  const [active, setActive] = useState(employee?.active ?? true);
  const [sortOrder, setSortOrder] = useState(String(employee?.sortOrder ?? 0));

  const form = useFormSubmit(async () => {
    await call('payroll.saveEmployee', {
      id: employee?.id ?? null,
      name,
      kind,
      baseSalaryMinor: kind === 'fixed' && salary.trim() !== '' ? parseAmountToMinor(salary, app.baseCurrency) : 0,
      active,
      sortOrder: Number(sortOrder) || 0,
    });
    toast('Saqlandi', 'success');
    await onSaved();
  });

  return (
    <Modal
      title={employee ? 'Xodimni tahrirlash' : 'Yangi xodim'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="employee-form" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="employee-form" onSubmit={form.submit}>
        <Field label="Ism">
          {(id) => (
            <input
              id={id}
              className="input"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              required
            />
          )}
        </Field>

        <Field
          label="Turi"
          hint={
            kind === 'percent'
              ? 'Summa har oy qo‘lda kiritiladi — foiz ilovadan tashqarida hisoblanadi'
              : 'Stavka oylik jadvaliga o‘zi tushadi, ustiga bonus qo‘shsa bo‘ladi'
          }
        >
          {(id) => (
            <Select
              id={id}
              value={kind}
              onChange={(value) => setKind(value as EmployeeKind)}
              options={EMPLOYEE_KINDS.map((value) => ({ value, label: EMPLOYEE_KIND_LABELS[value] }))}
            />
          )}
        </Field>

        {kind === 'fixed' ? (
          <Field label="Oylik stavka" hint={`${app.baseCurrency} da`}>
            {(id) => (
              <input
                id={id}
                className="input"
                inputMode="decimal"
                value={salary}
                onChange={(event) => setSalary(event.target.value)}
              />
            )}
          </Field>
        ) : null}

        <Field label="Tartib raqami" hint="Jadvalda shu tartibda ko‘rinadi">
          {(id) => (
            <input
              id={id}
              className="input"
              type="number"
              min={0}
              value={sortOrder}
              onChange={(event) => setSortOrder(event.target.value)}
            />
          )}
        </Field>

        <Checkbox label="Faol" checked={active} onChange={setActive} />
        <FormError message={form.error} />
      </form>
    </Modal>
  );
}

/** Ushlab qolish turlari — oylik jadvalidagi ustunlar shu ro'yxatdan chiqadi. */
function DeductionTypesSection() {
  const app = useApp();
  const { toast } = useToast();
  const [rows, setRows] = useState<DeductionType[] | null>(null);
  const [editing, setEditing] = useState<DeductionType | null | undefined>(undefined);
  const [removing, setRemoving] = useState<DeductionType | null>(null);

  const canEdit = app.allowed('payroll', 'edit');
  const canDelete = app.allowed('payroll', 'delete');

  const load = useCallback(async () => {
    try {
      setRows(await call('payroll.deductionTypes', {}));
    } catch (error) {
      toast(errorMessage(error), 'error');
      setRows([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Ushlab qolish turlari</h2>
          <p className="settings__section-about">
            Oylik jadvalida har biri alohida ustun bo‘ladi: avans, plastik, qarzdorlik… Nomini o‘zingiz qo‘yasiz.
          </p>
        </div>
        {canEdit ? (
          <Button variant="primary" onClick={() => setEditing(null)}>
            + Tur
          </Button>
        ) : null}
      </div>

      <section className="panel">
        {rows === null ? (
          <Spinner />
        ) : (
          <DataTable<DeductionType>
            rows={rows}
            rowKey={(row) => row.id}
            empty={<EmptyState title="Turlar yo‘q" hint="Masalan: Avans, Plastik, Qarzdorlik, Boshqa." />}
            columns={[
              { header: 'Nom', render: (row) => row.name },
              {
                header: 'Holat',
                width: '110px',
                render: (row) => <Badge ok={row.active}>{row.active ? 'Faol' : 'Nofaol'}</Badge>,
              },
              {
                header: '',
                align: 'right',
                width: '90px',
                render: (row) => (
                  <div className="row-actions">
                    {canEdit ? <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(row)} /> : null}
                    {canDelete ? (
                      <IconButton label="O'chirish" icon="🗑" danger onClick={() => setRemoving(row)} />
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </section>

      {editing !== undefined ? (
        <DeductionTypeEditor
          type={editing}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setEditing(undefined);
            await load();
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title="Turni o‘chirish"
          message={`«${removing.name}» o‘chirilsinmi? Jadvalda ishlatilgan bo‘lsa o‘chmaydi — nofaol qiling.`}
          confirmText="O'chirish"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            void (async () => {
              try {
                await call('payroll.deleteDeductionType', { id: target.id });
                toast('O‘chirildi', 'success');
                await load();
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

function DeductionTypeEditor({
  type,
  onClose,
  onSaved,
}: {
  type: DeductionType | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [name, setName] = useState(type?.name ?? '');
  const [active, setActive] = useState(type?.active ?? true);
  const [sortOrder, setSortOrder] = useState(String(type?.sortOrder ?? 0));

  const form = useFormSubmit(async () => {
    await call('payroll.saveDeductionType', {
      id: type?.id ?? null,
      name,
      active,
      sortOrder: Number(sortOrder) || 0,
    });
    toast('Saqlandi', 'success');
    await onSaved();
  });

  return (
    <Modal
      title={type ? 'Turni tahrirlash' : 'Yangi tur'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="deduction-form" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="deduction-form" onSubmit={form.submit}>
        <Field label="Nom" hint="Masalan: Avans, Plastik, Qarzdorlik">
          {(id) => (
            <input
              id={id}
              className="input"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              required
            />
          )}
        </Field>
        <Field label="Tartib raqami" hint="Jadvaldagi ustunlar shu tartibda">
          {(id) => (
            <input
              id={id}
              className="input"
              type="number"
              min={0}
              value={sortOrder}
              onChange={(event) => setSortOrder(event.target.value)}
            />
          )}
        </Field>
        <Checkbox label="Faol" checked={active} onChange={setActive} />
        <FormError message={form.error} />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Xodimlar
// ---------------------------------------------------------------------------

function MembersTab() {
  const app = useApp();
  const { toast } = useToast();
  const [members, setMembers] = useState<OrganizationMember[] | null>(null);
  const [editing, setEditing] = useState<OrganizationMember | null>(null);
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<OrganizationMember | null>(null);

  const load = useCallback(async () => {
    try {
      setMembers(await call('org.members', {}));
    } catch (error) {
      toast(errorMessage(error), 'error');
      setMembers([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (members === null) return <Spinner />;

  const canEdit = app.allowed('members', 'edit');
  const canInvite = app.allowed('members', 'create');
  const canDelete = app.allowed('members', 'delete');

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Xodimlar</h2>
          <p className="settings__section-about">
            Rol standart huquqlar to‘plamini beradi. Kerak bo‘lsa har bir xodimga alohida belgilash mumkin.
          </p>
        </div>
      </div>

      <Card
        title={`«${app.organization.name}» xodimlari`}
        actions={
          canInvite ? (
            <Button size="small" variant="primary" onClick={() => setInviting(true)}>
              + Taklif qilish
            </Button>
          ) : null
        }
      >
        <DataTable<OrganizationMember>
          rows={members}
          rowKey={(member) => member.inviteId ?? member.userId}
          empty={<EmptyState title="Xodimlar yo‘q" />}
          columns={[
            {
              header: 'Xodim',
              render: (member) => (
                <div className="member-cell">
                  <span>{member.displayName}</span>
                  <span className="member-cell__sub">{member.email ?? member.login ?? '—'}</span>
                </div>
              ),
            },
            { header: 'Rol', render: (member) => ROLE_LABELS[member.role] },
            {
              header: 'Holat',
              render: (member) =>
                member.pending ? (
                  <Badge ok={false}>Taklif yuborilgan</Badge>
                ) : (
                  <Badge ok={member.status === 'active'}>
                    {member.status === 'active' ? 'Faol' : 'Bloklangan'}
                  </Badge>
                ),
            },
            {
              header: 'Oxirgi kirish',
              render: (member) =>
                member.lastLoginAt ? new Date(member.lastLoginAt).toLocaleString('uz-UZ') : '—',
            },
            {
              header: '',
              align: 'right',
              width: '90px',
              render: (member) => (
                <div className="row-actions">
                  {canEdit && !member.pending && !isOwner(member.role) ? (
                    <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(member)} />
                  ) : null}
                  {canDelete && member.userId !== app.user.id && !isOwner(member.role) ? (
                    <IconButton
                      label={member.pending ? 'Taklifni bekor qilish' : "Chiqarish"}
                      icon="🗑"
                      danger
                      onClick={() => setRemoving(member)}
                    />
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      </Card>

      {inviting ? (
        <InviteModal
          onClose={() => setInviting(false)}
          onSaved={async () => {
            setInviting(false);
            await load();
          }}
        />
      ) : null}

      {editing ? (
        <MemberEditor
          member={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title={removing.pending ? 'Taklifni bekor qilish' : 'Xodimni chiqarish'}
          message={
            removing.pending
              ? `${removing.email} uchun taklif bekor qilinsinmi?`
              : `«${removing.displayName}» tashkilotdan chiqarilsinmi? Uning kiritgan yozuvlari saqlanib qoladi.`
          }
          confirmText={removing.pending ? 'Bekor qilish' : 'Chiqarish'}
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            void (async () => {
              try {
                if (target.pending && target.inviteId) {
                  await call('org.cancelInvite', { id: target.inviteId });
                } else {
                  await call('org.removeMember', { userId: target.userId });
                }
                toast('Bajarildi', 'success');
                await load();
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

/** Rol va huquqlar jadvali — taklif va tahrirlash oynalarida bir xil. */
function PermissionMatrix({
  role,
  permissions,
  onToggle,
}: {
  role: Role;
  permissions: Permissions;
  onToggle: (resource: Resource, action: Action, checked: boolean) => void;
}) {
  const locked = role === 'owner' || role === 'admin';

  return (
    <div className="field">
      <span className="field__label">Huquqlar</span>
      {locked ? (
        <p className="field__hint">Egasi va administrator barcha huquqlarga avtomatik ega.</p>
      ) : (
        <p className="field__hint">
          Bu jadval — xodimning to‘liq huquqlari. Rolni o‘zgartirsangiz standart to‘plam yuklanadi, so‘ng uni
          xohlagancha tahrirlashingiz mumkin.
        </p>
      )}
      <div className="table-wrap">
        <table className="table table--compact perm-table">
          <thead>
            <tr>
              <th>Bo‘lim</th>
              {ACTIONS.map((action) => (
                <th key={action} className="align-center">
                  {ACTION_LABELS[action]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {RESOURCES.map((resource) => (
              <tr key={resource}>
                <td>{RESOURCE_LABELS[resource]}</td>
                {ACTIONS.map((action) => (
                  <td key={action} className="align-center">
                    <input
                      type="checkbox"
                      disabled={locked}
                      checked={locked || permissions[resource]?.[action] === true}
                      onChange={(event) => onToggle(resource, action, event.target.checked)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function useRolePermissions(initialRole: Role, initialPermissions: Permissions) {
  const [role, setRole] = useState<Role>(initialRole);
  const [permissions, setPermissions] = useState<Permissions>(
    Object.keys(initialPermissions).length > 0
      ? structuredClone(initialPermissions)
      : structuredClone(ROLE_DEFAULTS[initialRole] ?? {}),
  );

  /**
   * Rol o'zgarganda jadval o'sha rolning standart huquqlari bilan to'ldiriladi —
   * admin nimani ko'rsa, o'sha saqlanadi.
   */
  const changeRole = (next: Role): void => {
    setRole(next);
    setPermissions(next === 'admin' || next === 'owner' ? {} : structuredClone(ROLE_DEFAULTS[next] ?? {}));
  };

  const toggle = (resource: Resource, action: Action, checked: boolean): void => {
    setPermissions((current) => {
      const entry = { ...(current[resource] ?? {}) };
      if (checked) entry[action] = true;
      else delete entry[action];
      const next: Permissions = { ...current };
      if (Object.keys(entry).length > 0) next[resource] = entry;
      else delete next[resource];
      return next;
    });
  };

  return { role, permissions, changeRole, toggle };
}

/** Egasi rolini faqat egasining o'zi bera oladi. */
function assignableRoles(actorRole: Role): Role[] {
  return ROLES.filter((role) => role !== 'owner' || isOwner(actorRole));
}

function InviteModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const app = useApp();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const { role, permissions, changeRole, toggle } = useRolePermissions('operator', {});

  const form = useFormSubmit(async () => {
    const result = await call('org.invite', { email, role, permissions });
    if (result.inviteUrl) {
      // Email sozlanmagan — havolani administratorning o'zi uzatadi.
      setLink(result.inviteUrl);
      toast('Taklif yaratildi — havolani xodimga yuboring', 'info');
    } else {
      toast('Taklif emailga yuborildi', 'success');
      await onSaved();
    }
  });

  if (link) {
    return (
      <Modal
        title="Taklif havolasi"
        onClose={() => void onSaved()}
        footer={<Button variant="primary" onClick={() => void onSaved()}>Yopish</Button>}
      >
        <p className="modal__message">
          Email yuborish sozlanmagan, shuning uchun havolani o‘zingiz uzating. Havola 7 kun amal qiladi.
        </p>
        <input className="input" readOnly value={link} onFocus={(event) => event.target.select()} />
      </Modal>
    );
  }

  return (
    <Modal
      title="Xodimni taklif qilish"
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="invite-form" busy={form.busy}>
            Taklif yuborish
          </Button>
        </>
      }
    >
      <form className="form" id="invite-form" onSubmit={form.submit}>
        <Field label="Email" hint="Shu manzilga qo‘shilish havolasi yuboriladi">
          {(id) => (
            <input
              id={id}
              className="input"
              type="email"
              value={email}
              maxLength={160}
              autoComplete="off"
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          )}
        </Field>

        <Field label="Rol">
          {(id) => (
            <Select
              id={id}
              value={role}
              onChange={(value) => changeRole(value as Role)}
              options={assignableRoles(app.role).map((value) => ({ value, label: ROLE_LABELS[value] }))}
            />
          )}
        </Field>

        <PermissionMatrix role={role} permissions={permissions} onToggle={toggle} />
        <FormError message={form.error} />
      </form>
    </Modal>
  );
}

function MemberEditor({
  member,
  onClose,
  onSaved,
}: {
  member: OrganizationMember;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const app = useApp();
  const { toast } = useToast();
  const [status, setStatus] = useState<UserStatus>(member.status);
  const { role, permissions, changeRole, toggle } = useRolePermissions(member.role, member.permissions);

  const form = useFormSubmit(async () => {
    await call('org.updateMember', { userId: member.userId, role, status, permissions });
    toast('Saqlandi', 'success');
    // O'z huquqlarini o'zgartirgan bo'lishi mumkin — sessiyani yangilaymiz.
    if (member.userId === app.user.id) await app.refreshSession();
    await onSaved();
  });

  return (
    <Modal
      title={member.displayName}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="member-form" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="member-form" onSubmit={form.submit}>
        <Field label="Rol">
          {(id) => (
            <Select
              id={id}
              value={role}
              onChange={(value) => changeRole(value as Role)}
              options={assignableRoles(app.role).map((value) => ({ value, label: ROLE_LABELS[value] }))}
            />
          )}
        </Field>

        <Field label="Holat" hint="Bloklangan xodim tizimga kira olmaydi">
          {(id) => (
            <Select
              id={id}
              value={status}
              onChange={(value) => setStatus(value as UserStatus)}
              options={[
                { value: 'active', label: 'Faol' },
                { value: 'blocked', label: 'Bloklangan' },
              ]}
            />
          )}
        </Field>

        <PermissionMatrix role={role} permissions={permissions} onToggle={toggle} />
        <FormError message={form.error} />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Umumiy sozlamalar
// ---------------------------------------------------------------------------

const ALLOCATION_ABOUT: Record<ExpenseAllocation, string> = {
  direct: 'Umumiy xarajat firmalarga bo‘linmaydi, faqat umumiy hisobotda ko‘rinadi.',
  proRataIncome: 'Har bir firmaga daromadi ulushiga qarab to‘g‘ri keladi.',
  equal: 'Barcha faol firmalar orasida teng bo‘linadi.',
};

const LIMIT_FIELDS: {
  key: 'sessionTtlMinutes' | 'maxTransactionAmount' | 'maxNoteLength' | 'maxLoginAttempts' | 'loginLockoutMinutes';
  label: string;
  unit: string;
  hint: string;
  min: number;
  max?: number;
}[] = [
  {
    key: 'sessionTtlMinutes',
    label: 'Sessiya muddati',
    unit: 'daqiqa',
    hint: 'Shu vaqtdan keyin qaytadan kirish so‘raladi',
    min: 5,
    max: 10080,
  },
  {
    key: 'maxTransactionAmount',
    label: 'Bitta yozuvdagi maksimal summa',
    unit: '',
    hint: 'Xatolik bilan kiritilgan ortiqcha nolni ushlaydi',
    min: 1,
  },
  {
    key: 'maxNoteLength',
    label: 'Izoh uzunligi',
    unit: 'belgi',
    hint: 'Yozuv izohiga sig‘adigan belgilar soni',
    min: 0,
    max: 2000,
  },
  {
    key: 'maxLoginAttempts',
    label: 'Kirish urinishlari',
    unit: 'marta',
    hint: 'Shundan keyin hisob vaqtincha bloklanadi',
    min: 1,
    max: 50,
  },
  {
    key: 'loginLockoutMinutes',
    label: 'Blok muddati',
    unit: 'daqiqa',
    hint: 'Bloklangan hisob shu vaqtdan keyin ochiladi',
    min: 1,
    max: 1440,
  },
];

function GeneralSection() {
  const app = useApp();
  const { toast } = useToast();
  const canEdit = app.allowed('config', 'edit');

  const [draft, setDraft] = useState<AppConfig>(app.config);
  const update = <K extends keyof AppConfig>(key: K, value: AppConfig[K]): void =>
    setDraft((current) => ({ ...current, [key]: value }));

  // Saqlanmagan o'zgarishlar soni — pastdagi panel shuni aytadi.
  const changed = (Object.keys(app.config) as (keyof AppConfig)[]).filter((key) => draft[key] !== app.config[key]);

  const form = useFormSubmit(async () => {
    await call('config.save', draft);
    toast('Sozlamalar saqlandi', 'success');
    await app.reloadAll();
  });

  return (
    <form className="settings__form" id="config-form" onSubmit={form.submit}>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Umumiy</h2>
          <p className="settings__section-about">
            Bu sozlamalar faqat shu tashkilotga tegishli. Boshqa tashkilotda alohida.
          </p>
        </div>
      </div>

      <section className="panel">
        <div className="panel__head">
          <h3 className="panel__title">Tashkilot</h3>
        </div>
        <div className="panel__body settings__grid">
          <Field label="Tashkilot nomi" hint="Sarlavhada va hisobotlarda ko‘rinadi">
            {(id) => (
              <input
                id={id}
                className="input"
                value={draft.organizationName}
                maxLength={80}
                disabled={!canEdit}
                onChange={(event) => update('organizationName', event.target.value)}
              />
            )}
          </Field>

          <Field label="Hisobot valyutasi" hint="Barcha umumiy ko‘rsatkichlar shu valyutada">
            {(id) => (
              <input
                id={id}
                className="input"
                value={draft.baseCurrency}
                maxLength={3}
                disabled={!canEdit}
                onChange={(event) => update('baseCurrency', event.target.value.toUpperCase())}
              />
            )}
          </Field>

          <div className="settings__wide">
            <span className="field__label">Umumiy xarajatlarni taqsimlash</span>
            <div className="option-cards">
              {EXPENSE_ALLOCATIONS.map((value) => (
                <label
                  key={value}
                  className={`option-card${draft.sharedExpenseAllocation === value ? ' option-card--active' : ''}`}
                >
                  <span className="option-card__top">
                    <input
                      type="radio"
                      name="allocation"
                      className="option-card__radio"
                      checked={draft.sharedExpenseAllocation === value}
                      disabled={!canEdit}
                      onChange={() => update('sharedExpenseAllocation', value)}
                    />
                    {ALLOCATION_LABELS[value]}
                  </span>
                  <span className="option-card__about">{ALLOCATION_ABOUT[value]}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel__head">
          <h3 className="panel__title">Cheklovlar va xavfsizlik</h3>
        </div>
        <div className="panel__body settings__grid">
          {LIMIT_FIELDS.map((item) => (
            <Field key={item.key} label={item.label} hint={item.hint}>
              {(id) => (
                <div className="settings__number">
                  <input
                    id={id}
                    className="input"
                    type="number"
                    min={item.min}
                    {...(item.max === undefined ? {} : { max: item.max })}
                    value={draft[item.key]}
                    disabled={!canEdit}
                    onChange={(event) => update(item.key, Number(event.target.value))}
                  />
                  {item.unit ? <span className="settings__unit">{item.unit}</span> : null}
                </div>
              )}
            </Field>
          ))}
        </div>
      </section>

      <FormError message={form.error} />

      {/* Saqlash paneli doim ko'rinib turadi — uzun formada tugmani izlash kerak emas. */}
      <div className="settings__savebar">
        <span className="settings__savebar-text">
          {changed.length === 0 ? 'Hammasi saqlangan' : `${changed.length} ta o‘zgarish saqlanmagan`}
        </span>
        <Button onClick={() => setDraft(app.config)} disabled={changed.length === 0}>
          Bekor qilish
        </Button>
        <Button
          variant="primary"
          type="submit"
          form="config-form"
          busy={form.busy}
          disabled={!canEdit || changed.length === 0}
        >
          Saqlash
        </Button>
      </div>
    </form>
  );
}

/**
 * Email sozlamasini tekshirish.
 *
 * Resend'ning xatosi shu yergacha yetkaziladi: «domen tasdiqlanmagan» yoki
 * «kalit noto'g'ri» kabi sabablar aks holda faqat server jurnalida qolib
 * ketadi va xat nega kelmayotgani umuman bilinmaydi.
 */
function MailCard() {
  const app = useApp();
  const { toast } = useToast();
  const [to, setTo] = useState(app.user.email ?? '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MailTestResult | null>(null);

  const send = async (): Promise<void> => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await call('mail.test', { to: to.trim() }));
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Email (Resend)">
      <p className="settings__section-about">
        Parolni tiklash, email tasdiqlash va taklif xatlari shu orqali ketadi. Sinov xati yuborib, sozlama
        ishlayotganini tekshiring.
      </p>

      <div className="form form--grid">
        <Field label="Qaysi manzilga" hint="Odatda o‘zingizniki">
          {(id) => (
            <input
              id={id}
              className="input"
              type="email"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          )}
        </Field>
      </div>

      <Button variant="primary" busy={busy} onClick={() => void send()}>
        Sinov xatini yuborish
      </Button>

      {result ? (
        <div className={`mail-test${result.ok ? ' mail-test--ok' : ' mail-test--fail'}`}>
          <strong>
            {result.ok
              ? `Yuborildi → ${result.to}`
              : result.configured
                ? 'Yuborilmadi'
                : 'Email sozlanmagan'}
          </strong>
          {result.from ? (
            <span>
              Jo‘natuvchi: <code>{result.from}</code>
            </span>
          ) : null}
          {result.status ? <span>Resend javobi: {result.status}</span> : null}
          {result.error ? <span>{result.error}</span> : null}
          {result.ok ? <span>Xat kelmasa «Spam» papkasini ham qarang.</span> : null}
        </div>
      ) : null}
    </Card>
  );
}

function FxSection() {
  const app = useApp();
  const canEdit = app.allowed('config', 'edit');
  const { toast } = useToast();
  const [date, setDate] = useState(app.today);
  const [currency, setCurrency] = useState('USD');
  const [rate, setRate] = useState('');
  const [result, setResult] = useState('');

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Valyuta kursi</h2>
          <p className="settings__section-about">Kurs manbasi Umumiy bo‘limida tanlanadi. Bu yerda kursni tekshirish va qo‘lda kiritish mumkin.</p>
        </div>
      </div>

      <Card title="Kursni tekshirish">
      <div className="form form--grid">
        <Field label="Sana">
          {(id) => (
            <input
              id={id}
              className="input"
              type="date"
              value={date}
              disabled={!canEdit}
              onChange={(event) => setDate(event.target.value)}
            />
          )}
        </Field>
        <Field label="Valyuta">
          {(id) => (
            <input
              id={id}
              className="input"
              value={currency}
              maxLength={3}
              disabled={!canEdit}
              onChange={(event) => setCurrency(event.target.value.toUpperCase())}
            />
          )}
        </Field>
        <Field label="Kurs" hint="Internet ishlamasa kursni qo‘lda kiriting">
          {(id) => (
            <input
              id={id}
              className="input"
              inputMode="decimal"
              value={rate}
              disabled={!canEdit}
              onChange={(event) => setRate(event.target.value)}
            />
          )}
        </Field>
      </div>

      <div className="row-actions">
        <Button
          onClick={() => {
            void (async () => {
              try {
                const found = await call('fx.rate', { date, currency });
                setResult(`${found.currency}: ${found.rate} (${found.effectiveDate}, manba: ${found.source})`);
                setRate(String(found.rate));
              } catch (error) {
                setResult(errorMessage(error));
              }
            })();
          }}
        >
          Kursni tekshirish
        </Button>
        <Button
          variant="primary"
          disabled={!canEdit}
          onClick={() => {
            void (async () => {
              try {
                const saved = await call('fx.setManual', {
                  date,
                  currency,
                  rate: Number(rate.replace(',', '.')),
                });
                setResult(`Saqlandi: ${saved.currency} = ${saved.rate}`);
                toast('Kurs saqlandi', 'success');
              } catch (error) {
                toast(errorMessage(error), 'error');
              }
            })();
          }}
        >
          Qo‘lda saqlash
        </Button>
      </div>

      {result ? <p className="field__hint">{result}</p> : null}
      </Card>

      <MailCard />
    </>
  );
}

// ---------------------------------------------------------------------------
// Shaxsiy hisob
// ---------------------------------------------------------------------------

const PROVIDER_LABELS: Record<AuthProvider, string> = {
  password: 'Email va parol',
  google: 'Google',
  telegram: 'Telegram',
};

function ProfileSection() {
  const app = useApp();

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Hisobim</h2>
          <p className="settings__section-about">
            Bu ma’lumot barcha tashkilotlarga umumiy — tashkilot huquqlariga bog‘liq emas.
          </p>
        </div>
      </div>

      <Card title="Shaxsiy ma’lumot">
        <dl className="detail-list">
          <div>
            <dt>Ism</dt>
            <dd>{app.user.displayName}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>
              {app.user.email ?? '—'}{' '}
              {app.user.email ? (
                <Badge ok={app.user.emailVerified}>
                  {app.user.emailVerified ? 'Tasdiqlangan' : 'Tasdiqlanmagan'}
                </Badge>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Tashkilotdagi rolim</dt>
            <dd>{ROLE_LABELS[app.role]}</dd>
          </div>
        </dl>
        {app.user.email && !app.user.emailVerified ? <ResendVerification /> : null}
      </Card>

      <PasswordCard />
      <LeaveOrganizationCard />
    </>
  );
}

function ResendVerification() {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  return (
    <Button
      busy={busy}
      onClick={() => {
        void (async () => {
          setBusy(true);
          try {
            await call('auth.resendVerification', {});
            toast('Tasdiqlash havolasi yuborildi', 'success');
          } catch (error) {
            toast(errorMessage(error), 'error');
          } finally {
            setBusy(false);
          }
        })();
      }}
    >
      Tasdiqlash havolasini qayta yuborish
    </Button>
  );
}

/** Ulangan kirish usullari. Oxirgi usulni uzib bo'lmaydi — server ham tekshiradi. */
function ProvidersCard() {
  const app = useApp();
  const { toast } = useToast();
  const providers = app.user.providers;

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Kirish usullari</h2>
          <p className="settings__section-about">Bir hisobga bir nechta usul ulanishi mumkin — email, Google, Telegram.</p>
        </div>
      </div>

      <Card title="Ulangan usullar">
      <ul className="detail-list">
        {providers.map((provider) => (
          <li key={provider} className="provider-row">
            <span>{PROVIDER_LABELS[provider]}</span>
            {provider !== 'password' && providers.length > 1 ? (
              <Button
                size="small"
                onClick={() => {
                  void (async () => {
                    try {
                      await call('auth.unlinkProvider', { provider });
                      toast('Uzildi', 'success');
                      await app.refreshSession();
                    } catch (error) {
                      toast(errorMessage(error), 'error');
                    }
                  })();
                }}
              >
                Uzish
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {providers.length === 1 ? (
          <p className="field__hint">
            Bu yagona kirish usulingiz. Uni uzish uchun avval boshqa usul qo‘shing.
          </p>
        ) : null}
      </Card>
    </>
  );
}

function PasswordCard() {
  const app = useApp();
  const { toast } = useToast();
  const hasPassword = app.user.hasPassword;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');

  const form = useFormSubmit(async () => {
    if (next !== repeat) throw new Error('Parollar mos kelmadi');
    const strength = checkPasswordStrength(next);
    if (!strength.ok) throw new Error(strength.message ?? 'Parol talabga javob bermaydi');

    if (hasPassword) {
      await call('auth.changePassword', { currentPassword: current, newPassword: next });
      toast('Parol o‘zgartirildi. Qaytadan kiring.', 'success');
    } else {
      // Google/Telegram bilan kirgan hisob birinchi marta parol o'rnatmoqda.
      await call('auth.setPassword', { password: next });
      toast('Parol o‘rnatildi', 'success');
      await app.refreshSession();
    }
    setCurrent('');
    setNext('');
    setRepeat('');
  });

  return (
    <Card title={hasPassword ? 'Parolni o‘zgartirish' : 'Parol o‘rnatish'}>
      <form className="form form--grid" onSubmit={form.submit}>
        {hasPassword ? (
          <Field label="Joriy parol">
            {(id) => (
              <input
                id={id}
                className="input"
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(event) => setCurrent(event.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field label="Yangi parol" hint="Kamida 8 ta belgi, harf va raqam">
          {(id) => (
            <input
              id={id}
              className="input"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(event) => setNext(event.target.value)}
            />
          )}
        </Field>
        <Field label="Takrorlang">
          {(id) => (
            <input
              id={id}
              className="input"
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(event) => setRepeat(event.target.value)}
            />
          )}
        </Field>
        <FormError message={form.error} />
        <Button variant="primary" type="submit" busy={form.busy}>
          {hasPassword ? 'Parolni o‘zgartirish' : 'Parolni o‘rnatish'}
        </Button>
      </form>
    </Card>
  );
}

function LeaveOrganizationCard() {
  const app = useApp();
  const { toast } = useToast();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);

  return (
    <Card title="Tashkilotni tark etish">
      <p className="field__hint">
        «{app.organization.name}» tashkilotidan chiqasiz. Kiritgan yozuvlaringiz tashkilotda qoladi. Tashkilotning
        yagona egasi chiqib keta olmaydi — avval boshqa xodimga egalik huquqini bering.
      </p>
      <Button variant="danger" onClick={() => setConfirming(true)}>
        Tashkilotni tark etish
      </Button>

      {confirming ? (
        <ConfirmDialog
          title="Tashkilotni tark etish"
          message={`«${app.organization.name}» tashkilotidan chiqasizmi?`}
          confirmText="Chiqish"
          danger
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void (async () => {
              try {
                await call('org.leave', {});
                router.replace('/yozuvlar');
                router.refresh();
              } catch (error) {
                toast(errorMessage(error), 'error');
              }
            })();
          }}
        />
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Amallar tarixi
// ---------------------------------------------------------------------------

function AuditTab() {
  const { toast } = useToast();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    void (async () => {
      try {
        const page = await call('audit.list', { offset: 0, limit: 100 });
        setEntries(page.items);
        setTotal(page.total);
      } catch (error) {
        toast(errorMessage(error), 'error');
        setEntries([]);
      }
    })();
  }, [toast]);

  if (entries === null) return <Spinner />;

  return (
    <>
      <div className="settings__head">
        <div>
          <h2 className="settings__section-title">Amallar tarixi</h2>
          <p className="settings__section-about">
            Kim, qachon, nimani o‘zgartirgan. O‘chirilgan yozuv ham shu yerda qoladi.
          </p>
        </div>
      </div>

      <Card title={`Jami ${total} ta amal`}>
      <DataTable<AuditEntry>
        rows={entries}
        rowKey={(entry) => entry.id}
        empty={<EmptyState title="Tarix bo‘sh" />}
        columns={[
          { header: 'Vaqt', render: (entry) => new Date(entry.at).toLocaleString('uz-UZ') },
          { header: 'Xodim', render: (entry) => entry.userLogin },
          { header: 'Amal', render: (entry) => entry.action },
          { header: 'Obyekt', render: (entry) => entry.entity },
          { header: 'Tafsilot', render: (entry) => entry.details || '—' },
        ]}
        />
      </Card>
    </>
  );
}
