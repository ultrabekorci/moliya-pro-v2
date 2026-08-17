'use client';

/**
 * Sozlamalar: ma'lumotnomalar, xodimlar, umumiy parametrlar, valyuta kursi,
 * amallar tarixi.
 *
 * Firmalar, hisoblar va savdo nuqtalari shu yerdan boshqariladi — kodda
 * hech qanday biznes nomi yozilmagan.
 */

import { useCallback, useEffect, useState } from 'react';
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
import { ACTION_LABELS, RESOURCE_LABELS, ROLE_DEFAULTS, ROLE_LABELS } from '@/shared/permissions';
import { ACTIONS, EXPENSE_ALLOCATIONS, RESOURCES, ROLES } from '@/shared/types';
import type {
  Account,
  Action,
  AppConfig,
  AuditEntry,
  Category,
  ExpenseAllocation,
  Firm,
  Permissions,
  Point,
  PublicUser,
  Resource,
  Role,
} from '@/shared/types';
import { checkPasswordStrength } from '@/shared/validation';

type Tab = 'catalog' | 'users' | 'general' | 'audit';

const TAB_LABELS: Record<Tab, string> = {
  catalog: 'Ma’lumotnomalar',
  users: 'Xodimlar',
  general: 'Umumiy',
  audit: 'Amallar tarixi',
};

const ALLOCATION_LABELS: Record<ExpenseAllocation, string> = {
  direct: 'Taqsimlanmasin (faqat umumiy hisobotda)',
  proRataIncome: 'Daromadga proporsional',
  equal: 'Firmalar orasida teng',
};

export default function SettingsPage() {
  const app = useApp();

  const tabs: Tab[] = [];
  if (app.allowed('catalog', 'view')) tabs.push('catalog');
  if (app.allowed('users', 'view')) tabs.push('users');
  if (app.allowed('config', 'view')) tabs.push('general');
  if (app.allowed('audit', 'view')) tabs.push('audit');

  const [tab, setTab] = useState<Tab>(tabs[0] ?? 'catalog');

  if (tabs.length === 0) {
    return <EmptyState title="Ruxsat yo‘q" hint="Sozlamalarni ko‘rish huquqi berilmagan." />;
  }

  return (
    <>
      <div className="tabs" role="tablist">
        {tabs.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={`tab${tab === item ? ' tab--active' : ''}`}
            onClick={() => setTab(item)}
          >
            {TAB_LABELS[item]}
          </button>
        ))}
      </div>

      <div className="settings__body">
        {tab === 'catalog' ? <CatalogTab /> : null}
        {tab === 'users' ? <UsersTab /> : null}
        {tab === 'general' ? <GeneralTab /> : null}
        {tab === 'audit' ? <AuditTab /> : null}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Ma'lumotnomalar
// ---------------------------------------------------------------------------

type CatalogKind = 'firm' | 'account' | 'point' | 'category';

interface EditorState {
  kind: CatalogKind;
  firm?: Firm | null;
  account?: Account | null;
  point?: Point | null;
  category?: Category | null;
}

const DELETE_METHOD = {
  firm: 'catalog.deleteFirm',
  account: 'catalog.deleteAccount',
  point: 'catalog.deletePoint',
  category: 'catalog.deleteCategory',
} as const;

function CatalogTab() {
  const app = useApp();
  const { toast } = useToast();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [removing, setRemoving] = useState<{ kind: CatalogKind; id: string; name: string } | null>(null);

  const canEdit = app.allowed('catalog', 'edit');
  const canDelete = app.allowed('catalog', 'delete');

  const actions = (kind: CatalogKind, id: string, name: string, open: () => void) => (
    <div className="row-actions">
      {canEdit ? <IconButton label="Tahrirlash" icon="✎" onClick={open} /> : null}
      {canDelete ? (
        <IconButton label="O'chirish" icon="🗑" danger onClick={() => setRemoving({ kind, id, name })} />
      ) : null}
    </div>
  );

  const addButton = (label: string, kind: CatalogKind) =>
    canEdit ? (
      <Button size="small" variant="primary" onClick={() => setEditor({ kind })}>
        {label}
      </Button>
    ) : null;

  return (
    <>
      <Card title="Firmalar" actions={addButton('+ Firma', 'firm')}>
        <DataTable<Firm>
          rows={app.catalog.firms}
          rowKey={(firm) => firm.id}
          empty={
            <EmptyState title="Firmalar yo‘q" hint="Birinchi firmani qo‘shing — savdo nuqtalari shunga bog‘lanadi." />
          }
          columns={[
            { header: 'Nom', render: (firm) => firm.name },
            { header: 'Umumiy xarajat', render: (firm) => ALLOCATION_LABELS[firm.expenseAllocation] },
            { header: 'Holat', render: (firm) => <Badge ok={firm.active}>{firm.active ? 'Faol' : 'Nofaol'}</Badge> },
            {
              header: '',
              align: 'right',
              width: '90px',
              render: (firm) => actions('firm', firm.id, firm.name, () => setEditor({ kind: 'firm', firm })),
            },
          ]}
        />
      </Card>

      <Card title="Hisoblar (to‘lov turlari)" actions={addButton('+ Hisob', 'account')}>
        <DataTable<Account>
          rows={app.catalog.accounts}
          rowKey={(account) => account.id}
          empty={<EmptyState title="Hisoblar yo‘q" hint="Naqd, Uzcard, Bank, Dollar kassa… nechta kerak bo‘lsa." />}
          columns={[
            { header: 'Nom', render: (account) => account.name },
            { header: 'Valyuta', render: (account) => account.currency },
            { header: 'Balansda', render: (account) => (account.showInBalance ? 'Ha' : "Yo'q") },
            {
              header: 'Holat',
              render: (account) => <Badge ok={account.active}>{account.active ? 'Faol' : 'Nofaol'}</Badge>,
            },
            {
              header: '',
              align: 'right',
              width: '90px',
              render: (account) =>
                actions('account', account.id, account.name, () => setEditor({ kind: 'account', account })),
            },
          ]}
        />
      </Card>

      <Card title="Savdo nuqtalari" actions={addButton('+ Nuqta', 'point')}>
        <DataTable<Point>
          rows={app.catalog.points}
          rowKey={(point) => point.id}
          empty={<EmptyState title="Savdo nuqtalari yo‘q" />}
          columns={[
            { header: 'Nom', render: (point) => point.name },
            { header: 'Firma', render: (point) => app.firmById(point.firmId)?.name ?? '—' },
            { header: 'Daromadga kiradi', render: (point) => (point.excludeFromRevenue ? "Yo'q" : 'Ha') },
            {
              header: 'Holat',
              render: (point) => <Badge ok={point.active}>{point.active ? 'Faol' : 'Nofaol'}</Badge>,
            },
            {
              header: '',
              align: 'right',
              width: '90px',
              render: (point) => actions('point', point.id, point.name, () => setEditor({ kind: 'point', point })),
            },
          ]}
        />
      </Card>

      <Card title="Kategoriyalar" actions={addButton('+ Kategoriya', 'category')}>
        <DataTable<Category>
          rows={app.catalog.categories}
          rowKey={(category) => category.id}
          empty={<EmptyState title="Kategoriyalar yo‘q" />}
          columns={[
            { header: 'Nom', render: (category) => category.name },
            {
              header: 'Turi',
              render: (category) =>
                category.kind === 'income' ? 'Kirim' : category.kind === 'expense' ? 'Chiqim' : 'Ikkalasi',
            },
            {
              header: 'Holat',
              render: (category) => <Badge ok={category.active}>{category.active ? 'Faol' : 'Nofaol'}</Badge>,
            },
            {
              header: '',
              align: 'right',
              width: '90px',
              render: (category) =>
                actions('category', category.id, category.name, () => setEditor({ kind: 'category', category })),
            },
          ]}
        />
      </Card>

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
                await call(DELETE_METHOD[target.kind], { id: target.id });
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

function CatalogEditor({ state, onClose }: { state: EditorState; onClose: () => void }) {
  const app = useApp();
  const { toast } = useToast();

  const existing = state.firm ?? state.account ?? state.point ?? state.category ?? null;
  const [name, setName] = useState(existing?.name ?? '');
  const [active, setActive] = useState(existing?.active ?? true);
  const [allocation, setAllocation] = useState<ExpenseAllocation>(state.firm?.expenseAllocation ?? 'proRataIncome');
  const [currency, setCurrency] = useState(state.account?.currency ?? app.baseCurrency);
  const [showInBalance, setShowInBalance] = useState(state.account?.showInBalance ?? true);
  const [firmId, setFirmId] = useState(state.point?.firmId ?? app.catalog.firms[0]?.id ?? '');
  const [excludeFromRevenue, setExcludeFromRevenue] = useState(state.point?.excludeFromRevenue ?? false);
  const [categoryKind, setCategoryKind] = useState<Category['kind']>(state.category?.kind ?? 'expense');

  const titles: Record<CatalogKind, string> = {
    firm: existing ? 'Firmani tahrirlash' : 'Yangi firma',
    account: existing ? 'Hisobni tahrirlash' : 'Yangi hisob',
    point: existing ? 'Savdo nuqtasini tahrirlash' : 'Yangi savdo nuqtasi',
    category: existing ? 'Kategoriyani tahrirlash' : 'Yangi kategoriya',
  };

  const form = useFormSubmit(async () => {
    const id = existing?.id ?? null;
    if (state.kind === 'firm') {
      await call('catalog.saveFirm', { id, name, active, expenseAllocation: allocation });
    } else if (state.kind === 'account') {
      await call('catalog.saveAccount', { id, name, active, currency, showInBalance });
    } else if (state.kind === 'point') {
      await call('catalog.savePoint', { id, name, active, firmId, excludeFromRevenue });
    } else {
      await call('catalog.saveCategory', { id, name, active, kind: categoryKind });
    }
    toast('Saqlandi', 'success');
    await app.refreshCatalog();
    onClose();
  });

  return (
    <Modal
      title={titles[state.kind]}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="catalog-form" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="catalog-form" onSubmit={form.submit}>
        <Field
          label="Nom"
          hint={state.kind === 'account' ? 'Masalan: Naqd, Uzcard, Humo, Bank hisobi' : undefined}
        >
          {(id) => (
            <input
              id={id}
              className="input"
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
              required
            />
          )}
        </Field>

        {state.kind === 'firm' ? (
          <Field label="Umumiy xarajatlar" hint="Firmaga bog‘lanmagan xarajatlar qanday taqsimlansin">
            {(id) => (
              <Select
                id={id}
                value={allocation}
                onChange={(value) => setAllocation(value as ExpenseAllocation)}
                options={EXPENSE_ALLOCATIONS.map((value) => ({ value, label: ALLOCATION_LABELS[value] }))}
              />
            )}
          </Field>
        ) : null}

        {state.kind === 'account' ? (
          <>
            <Field label="Valyuta" hint="3 harfli kod: UZS, USD, EUR…">
              {(id) => (
                <input
                  id={id}
                  className="input"
                  value={currency}
                  maxLength={3}
                  onChange={(event) => setCurrency(event.target.value.toUpperCase())}
                  required
                />
              )}
            </Field>
            <Checkbox label="Balans panelida ko‘rsatilsin" checked={showInBalance} onChange={setShowInBalance} />
          </>
        ) : null}

        {state.kind === 'point' ? (
          <>
            <Field label="Firma">
              {(id) => (
                <Select
                  id={id}
                  value={firmId}
                  onChange={setFirmId}
                  placeholder="Tanlang…"
                  options={app.catalog.firms.map((firm) => ({ value: firm.id, label: firm.name }))}
                />
              )}
            </Field>
            <Checkbox
              label="Daromad statistikasiga kirmasin"
              checked={excludeFromRevenue}
              onChange={setExcludeFromRevenue}
            />
          </>
        ) : null}

        {state.kind === 'category' ? (
          <Field label="Turi">
            {(id) => (
              <Select
                id={id}
                value={categoryKind}
                onChange={(value) => setCategoryKind(value as Category['kind'])}
                options={[
                  { value: 'expense', label: 'Chiqim' },
                  { value: 'income', label: 'Kirim' },
                  { value: 'both', label: 'Ikkalasi' },
                ]}
              />
            )}
          </Field>
        ) : null}

        <Checkbox label="Faol" checked={active} onChange={setActive} />
        <FormError message={form.error} />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Xodimlar
// ---------------------------------------------------------------------------

function UsersTab() {
  const app = useApp();
  const { toast } = useToast();
  const [users, setUsers] = useState<PublicUser[] | null>(null);
  const [editing, setEditing] = useState<PublicUser | null>(null);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<PublicUser | null>(null);

  const load = useCallback(async () => {
    try {
      setUsers(await call('users.list', {}));
    } catch (error) {
      toast(errorMessage(error), 'error');
      setUsers([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (users === null) return <Spinner />;

  const canEdit = app.allowed('users', 'edit');
  const canDelete = app.allowed('users', 'delete');

  return (
    <>
      <Card
        title="Xodimlar"
        actions={
          canEdit ? (
            <Button size="small" variant="primary" onClick={() => setCreating(true)}>
              + Xodim
            </Button>
          ) : null
        }
      >
        <DataTable<PublicUser>
          rows={users}
          rowKey={(user) => user.id}
          empty={<EmptyState title="Xodimlar yo‘q" />}
          columns={[
            { header: 'Login', render: (user) => user.login },
            { header: 'Ism', render: (user) => user.displayName },
            { header: 'Rol', render: (user) => ROLE_LABELS[user.role] },
            {
              header: 'Holat',
              render: (user) => (
                <Badge ok={user.status === 'active'}>{user.status === 'active' ? 'Faol' : 'Bloklangan'}</Badge>
              ),
            },
            {
              header: 'Oxirgi kirish',
              render: (user) => (user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString('uz-UZ') : '—'),
            },
            {
              header: '',
              align: 'right',
              width: '90px',
              render: (user) => (
                <div className="row-actions">
                  {canEdit ? <IconButton label="Tahrirlash" icon="✎" onClick={() => setEditing(user)} /> : null}
                  {canDelete && user.id !== app.user.id ? (
                    <IconButton label="O'chirish" icon="🗑" danger onClick={() => setRemoving(user)} />
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      </Card>

      {creating || editing ? (
        <UserEditor
          user={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={async () => {
            setCreating(false);
            setEditing(null);
            await load();
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title="Xodimni o‘chirish"
          message={`«${removing.login}» o‘chirilsinmi?`}
          confirmText="O'chirish"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            void (async () => {
              try {
                await call('users.delete', { id: target.id });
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

function UserEditor({
  user,
  onClose,
  onSaved,
}: {
  user: PublicUser | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [login, setLogin] = useState(user?.login ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>(user?.role ?? 'operator');
  const [status, setStatus] = useState(user?.status ?? 'active');
  const [permissions, setPermissions] = useState<Permissions>(
    user?.permissions ?? structuredClone(ROLE_DEFAULTS.operator),
  );

  /**
   * Rol o'zgarganda jadval o'sha rolning standart huquqlari bilan to'ldiriladi —
   * admin nimani ko'rsa, o'sha saqlanadi.
   */
  const changeRole = (next: Role): void => {
    setRole(next);
    setPermissions(next === 'admin' ? {} : structuredClone(ROLE_DEFAULTS[next] ?? {}));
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

  const form = useFormSubmit(async () => {
    if (!user && password.trim() === '') throw new Error('Parolni kiriting');
    if (password.trim() !== '') {
      const strength = checkPasswordStrength(password);
      if (!strength.ok) throw new Error(strength.message ?? 'Parol talabga javob bermaydi');
    }

    await call('users.save', {
      id: user?.id ?? null,
      login,
      displayName,
      password: password.trim() === '' ? null : password,
      role,
      status,
      permissions,
    });
    toast('Saqlandi', 'success');
    await onSaved();
  });

  return (
    <Modal
      title={user ? 'Xodimni tahrirlash' : 'Yangi xodim'}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Bekor qilish</Button>
          <Button variant="primary" type="submit" form="user-form" busy={form.busy}>
            Saqlash
          </Button>
        </>
      }
    >
      <form className="form" id="user-form" onSubmit={form.submit}>
        <Field label="Login">
          {(id) => (
            <input
              id={id}
              className="input"
              value={login}
              maxLength={32}
              autoComplete="off"
              onChange={(event) => setLogin(event.target.value)}
              required
            />
          )}
        </Field>

        <Field label="Ism">
          {(id) => (
            <input
              id={id}
              className="input"
              value={displayName}
              maxLength={60}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          )}
        </Field>

        <Field
          label="Parol"
          hint={user ? 'Bo‘sh qoldirilsa eski parol saqlanadi' : 'Kamida 8 ta belgi, harf va raqam'}
        >
          {(id) => (
            <input
              id={id}
              className="input"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
        </Field>

        <Field label="Rol">
          {(id) => (
            <Select
              id={id}
              value={role}
              onChange={(value) => changeRole(value as Role)}
              options={ROLES.map((value) => ({ value, label: ROLE_LABELS[value] }))}
            />
          )}
        </Field>

        <Field label="Holat">
          {(id) => (
            <Select
              id={id}
              value={status}
              onChange={(value) => setStatus(value as PublicUser['status'])}
              options={[
                { value: 'active', label: 'Faol' },
                { value: 'blocked', label: 'Bloklangan' },
              ]}
            />
          )}
        </Field>

        <div className="field">
          <span className="field__label">Qo‘shimcha huquqlar</span>
          {role === 'admin' ? (
            <p className="field__hint">Administrator barcha huquqlarga avtomatik ega.</p>
          ) : (
            <p className="field__hint">
              Bu jadval — foydalanuvchining to‘liq huquqlari. Rolni o‘zgartirsangiz standart to‘plam yuklanadi,
              so‘ng uni xohlagancha tahrirlashingiz mumkin.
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
                          disabled={role === 'admin'}
                          checked={permissions[resource]?.[action] === true}
                          onChange={(event) => toggle(resource, action, event.target.checked)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <FormError message={form.error} />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Umumiy sozlamalar
// ---------------------------------------------------------------------------

function GeneralTab() {
  const app = useApp();
  const { toast } = useToast();
  const canEdit = app.allowed('config', 'edit');

  const [draft, setDraft] = useState<AppConfig>(app.config);
  const update = <K extends keyof AppConfig>(key: K, value: AppConfig[K]): void =>
    setDraft((current) => ({ ...current, [key]: value }));

  const form = useFormSubmit(async () => {
    await call('config.save', draft);
    toast('Sozlamalar saqlandi', 'success');
    await app.reloadAll();
  });

  return (
    <>
      <Card title="Umumiy sozlamalar">
        <form className="form form--grid" onSubmit={form.submit}>
          <Field label="Tashkilot nomi">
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

          <Field label="Umumiy xarajatlarni taqsimlash">
            {(id) => (
              <Select
                id={id}
                value={draft.sharedExpenseAllocation}
                disabled={!canEdit}
                onChange={(value) => update('sharedExpenseAllocation', value as ExpenseAllocation)}
                options={EXPENSE_ALLOCATIONS.map((value) => ({ value, label: ALLOCATION_LABELS[value] }))}
              />
            )}
          </Field>

          <Field label="Valyuta kursi manbasi">
            {(id) => (
              <Select
                id={id}
                value={draft.fxProvider}
                disabled={!canEdit}
                onChange={(value) => update('fxProvider', value as AppConfig['fxProvider'])}
                options={[
                  { value: 'cbu.uz', label: 'Markaziy bank (cbu.uz)' },
                  { value: 'none', label: 'Faqat qo‘lda kiritish' },
                ]}
              />
            )}
          </Field>

          <Field label="Sessiya muddati (daqiqa)">
            {(id) => (
              <input
                id={id}
                className="input"
                type="number"
                min={5}
                max={10080}
                value={draft.sessionTtlMinutes}
                disabled={!canEdit}
                onChange={(event) => update('sessionTtlMinutes', Number(event.target.value))}
              />
            )}
          </Field>

          <Field label="Maksimal summa">
            {(id) => (
              <input
                id={id}
                className="input"
                type="number"
                min={1}
                value={draft.maxTransactionAmount}
                disabled={!canEdit}
                onChange={(event) => update('maxTransactionAmount', Number(event.target.value))}
              />
            )}
          </Field>

          <Field label="Izoh uzunligi">
            {(id) => (
              <input
                id={id}
                className="input"
                type="number"
                min={0}
                max={2000}
                value={draft.maxNoteLength}
                disabled={!canEdit}
                onChange={(event) => update('maxNoteLength', Number(event.target.value))}
              />
            )}
          </Field>

          <FormError message={form.error} />
          <Button variant="primary" type="submit" busy={form.busy} disabled={!canEdit}>
            Saqlash
          </Button>
        </form>
      </Card>

      <FxCard canEdit={canEdit} />
      <PasswordCard />
    </>
  );
}

function FxCard({ canEdit }: { canEdit: boolean }) {
  const app = useApp();
  const { toast } = useToast();
  const [date, setDate] = useState(app.today);
  const [currency, setCurrency] = useState('USD');
  const [rate, setRate] = useState('');
  const [result, setResult] = useState('');

  return (
    <Card title="Valyuta kursi">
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
  );
}

function PasswordCard() {
  const { toast } = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');

  const form = useFormSubmit(async () => {
    if (next !== repeat) throw new Error('Parollar mos kelmadi');
    await call('auth.changePassword', { currentPassword: current, newPassword: next });
    toast('Parol o‘zgartirildi. Qaytadan kiring.', 'success');
    setCurrent('');
    setNext('');
    setRepeat('');
  });

  return (
    <Card title="Parolni o‘zgartirish">
      <form className="form form--grid" onSubmit={form.submit}>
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
        <Field label="Yangi parol">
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
          Parolni o‘zgartirish
        </Button>
      </form>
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
    <Card title={`Amallar tarixi (jami ${total})`}>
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
  );
}
