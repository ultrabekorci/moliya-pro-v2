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
import { ACTIONS, EXPENSE_ALLOCATIONS, RESOURCES, ROLES } from '@/shared/types';
import type {
  Account,
  Action,
  AppConfig,
  AuditEntry,
  AuthProvider,
  Category,
  ExpenseAllocation,
  Firm,
  OrganizationMember,
  Permissions,
  Point,
  Resource,
  Role,
  UserStatus,
} from '@/shared/types';
import { checkPasswordStrength } from '@/shared/validation';

type Tab = 'catalog' | 'members' | 'general' | 'account' | 'audit';

const TAB_LABELS: Record<Tab, string> = {
  catalog: 'Ma’lumotnomalar',
  members: 'Xodimlar',
  general: 'Umumiy',
  account: 'Hisobim',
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
  if (app.allowed('members', 'view')) tabs.push('members');
  if (app.allowed('config', 'view')) tabs.push('general');
  // Shaxsiy hisob bo'limi har doim ochiq — u tashkilot huquqlariga bog'liq emas.
  tabs.push('account');
  if (app.allowed('audit', 'view')) tabs.push('audit');

  const [tab, setTab] = useState<Tab>(tabs[0] ?? 'account');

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
        {tab === 'members' ? <MembersTab /> : null}
        {tab === 'general' ? <GeneralTab /> : null}
        {tab === 'account' ? <AccountTab /> : null}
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

// ---------------------------------------------------------------------------
// Shaxsiy hisob
// ---------------------------------------------------------------------------

const PROVIDER_LABELS: Record<AuthProvider, string> = {
  password: 'Email va parol',
  google: 'Google',
  telegram: 'Telegram',
};

function AccountTab() {
  const app = useApp();

  return (
    <>
      <Card title="Hisobim">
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

      <ProvidersCard />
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
    <Card title="Kirish usullari">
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
