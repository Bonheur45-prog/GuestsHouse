import {
  MODULE_LABEL,
  MODULES,
  PERMISSION_LABEL,
  PERMISSIONS,
  personBody,
  type Permission,
  type PersonView,
  type RoleView,
} from '../../contracts';
import { Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import { Panel } from '../../components/Panel';
import { Picture, PictureUpload } from '../../components/Picture';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Row,
  Rows,
  Section,
  SelectField,
  Spinner,
  TextArea,
  TextField,
} from '../../components/ui';
import { api } from '../../lib/api';
import { ago, initials } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';

type Edit = { person: PersonView | null } | { role: RoleView | null } | null;

/** Staff and what each may do: roles for every property or for one. */
export function PeopleTab() {
  const me = useMe();
  const people = useResource<PersonView[]>('/api/people');
  const roles = useResource<RoleView[]>('/api/roles');
  const [edit, setEdit] = useState<Edit>(null);
  const propertyName = (id: string | null) =>
    id ? (me.view.properties.find((p) => p.id === id)?.name ?? 'One property') : 'All properties';

  if (!people.data || !roles.data)
    return people.error || roles.error ? <Banner tone="error">{people.error ?? roles.error}</Banner> : <Spinner />;
  return (
    <div style={{ display: 'grid', gap: 'var(--space-8)', maxWidth: 860 }}>
      <Section
        title="People"
        action={
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEdit({ person: null })}>
            Add a person
          </Button>
        }
      >
        <Rows>
          {people.data.map((p) => (
            <Row
              key={p.id}
              onClick={() => setEdit({ person: p })}
              lead={
                p.photo ? (
                  <Picture
                    kind="person"
                    id={p.id}
                    token={p.photo}
                    alt=""
                    style={{ width: 36, height: 36, borderRadius: '50%', flex: 'none' }}
                  />
                ) : (
                  <span
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: '50%',
                      background: p.status === 'active' ? 'var(--brand-soft)' : 'var(--surface-sunk)',
                      color: 'var(--brand-strong)',
                      display: 'grid',
                      placeItems: 'center',
                      fontWeight: 'var(--weight-bold)',
                      fontSize: 'var(--text-xs)',
                      flex: 'none',
                    }}
                  >
                    {initials(p.name)}
                  </span>
                )
              }
              title={p.name}
              sub={
                p.roles
                  .map((r) => `${r.roleName}${me.view.properties.length > 1 ? ` (${propertyName(r.propertyId)})` : ''}`)
                  .join(', ') || 'No role'
              }
              end={
                <span style={{ display: 'grid', justifyItems: 'end', gap: 2 }}>
                  {p.status === 'suspended' ? (
                    <Badge tone="danger">Suspended</Badge>
                  ) : p.isOwner ? (
                    <Badge tone="brand">Owner</Badge>
                  ) : null}
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                    {p.lastLoginAt ? `Last in ${ago(p.lastLoginAt)}` : 'Never logged in'}
                  </span>
                </span>
              }
            />
          ))}
        </Rows>
      </Section>
      <Section
        title="Roles"
        action={
          me.can('admin:roles', false) ? (
            <Button icon={<Plus size={18} />} onClick={() => setEdit({ role: null })}>
              New role
            </Button>
          ) : undefined
        }
      >
        <Rows>
          {roles.data.map((r) => (
            <Row
              key={r.id}
              onClick={() => setEdit({ role: r })}
              title={r.name}
              sub={r.description ?? `${r.permissions.length} permissions`}
              end={
                <Badge>
                  {r.holders} {r.holders === 1 ? 'person' : 'people'}
                </Badge>
              }
            />
          ))}
        </Rows>
      </Section>
      {edit && 'person' in edit ? (
        <PersonPanel
          person={edit.person}
          roles={roles.data}
          onClose={() => setEdit(null)}
          onSaved={(list) => {
            people.setData(list);
            void roles.reload();
            setEdit(null);
          }}
        />
      ) : null}
      {edit && 'role' in edit ? (
        <RolePanel
          role={edit.role}
          onClose={() => setEdit(null)}
          onSaved={(list) => {
            roles.setData(list);
            setEdit(null);
          }}
        />
      ) : null}
    </div>
  );
}

function PersonPanel({
  person,
  roles,
  onClose,
  onSaved,
}: {
  person: PersonView | null;
  roles: RoleView[];
  onClose: () => void;
  onSaved: (list: PersonView[]) => void;
}) {
  const me = useMe();
  const toast = useToast();
  const [form, setForm] = useState({
    name: person?.name ?? '',
    email: person?.email ?? '',
    phone: person?.phone ?? '',
    password: '',
  });
  const [byEmail, setByEmail] = useState(true);
  const [held, setHeld] = useState<{ roleId: string; propertyId: string | null }[]>(
    person?.roles.map((r) => ({ roleId: r.roleId, propertyId: r.propertyId })) ?? [
      { roleId: roles.find((r) => r.key === 'receptionist')?.id ?? roles[0]!.id, propertyId: null },
    ],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const assignable = roles.filter((r) => !r.locked || me.view.access?.isOwner);
  const scopes = [
    { value: '', label: 'All properties' },
    ...me.view.properties.map((p) => ({ value: p.id, label: p.name })),
  ];

  async function save(extra?: { status: 'active' | 'suspended' }) {
    setBusy(true);
    setError(null);
    let r;
    if (person) {
      r = await api.patch<PersonView[]>(
        `/api/people/${person.id}`,
        extra ?? { name: form.name.trim(), ...(form.phone.trim() ? { phone: form.phone.trim() } : {}), roles: held },
      );
    } else {
      const body = {
        name: form.name.trim(),
        email: form.email.trim(),
        ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
        ...(byEmail ? {} : { password: form.password }),
        roles: held,
      };
      const parsed = personBody.safeParse(body);
      if (!parsed.success) {
        setBusy(false);
        return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      }
      const added = await api.post<{ people: PersonView[]; emailError?: string }>('/api/people', parsed.data);
      if (added.ok) {
        setBusy(false);
        if (added.data.emailError)
          toast(`${form.name} added, but the invitation was not sent: ${added.data.emailError}`, 'error');
        else
          toast(
            byEmail
              ? `${form.name} added. An email asks them to choose a password.`
              : `${form.name} added. Give them their email and first password.`,
          );
        return onSaved(added.data.people);
      }
      r = added;
    }
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      setErrors(r.fields ?? {});
      return;
    }
    toast(
      person
        ? extra
          ? extra.status === 'suspended'
            ? `${person.name} suspended`
            : `${person.name} can log in again`
          : 'Saved'
        : `${form.name} added. Give them their email and first password.`,
    );
    onSaved(r.data);
  }

  return (
    <Panel
      title={person ? person.name : 'Add a person'}
      subtitle={
        person
          ? person.email
          : 'They log in with this email. They choose their password from an invitation email, or you set a first one.'
      }
      onClose={onClose}
      footer={
        <>
          {person && person.id !== me.view.user.id ? (
            <Button
              variant={person.status === 'active' ? 'danger' : 'secondary'}
              onClick={() => void save({ status: person.status === 'active' ? 'suspended' : 'active' })}
            >
              {person.status === 'active' ? 'Suspend' : 'Let them log in again'}
            </Button>
          ) : null}
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            {person ? 'Save' : 'Add person'}
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="Name"
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        error={errors.name}
      />
      {!person ? (
        <TextField
          label="Email"
          type="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          error={errors.email}
        />
      ) : null}
      <TextField
        label="Phone"
        type="tel"
        value={form.phone}
        onChange={(e) => setForm({ ...form, phone: e.target.value })}
      />
      {!person ? (
        <Check
          label="Email them an invitation to choose a password"
          hint="Untick to set a first password yourself, for someone without email at hand."
          checked={byEmail}
          onChange={setByEmail}
        />
      ) : null}
      {!person && !byEmail ? (
        <TextField
          label="First password"
          type="text"
          autoComplete="off"
          hint="At least 8 characters. They change it after logging in."
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          error={errors.password}
        />
      ) : null}
      {person ? (
        <Section title="Picture">
          <PictureUpload
            kind="person"
            id={person.id}
            token={person.photo}
            label={`picture of ${person.name.split(' ')[0]}`}
            capture="user"
            onChanged={() => toast('Picture saved. It shows the next time the list is opened.')}
          />
        </Section>
      ) : null}
      <Section title="Roles">
        {held.map((h, i) => (
          <div
            key={i}
            style={{
              display: 'grid',
              gridTemplateColumns: me.view.properties.length > 1 ? '1fr 1fr auto' : '1fr auto',
              gap: 8,
              alignItems: 'end',
            }}
          >
            <SelectField
              label="Role"
              value={h.roleId}
              onChange={(e) => setHeld(held.map((x, j) => (j === i ? { ...x, roleId: e.target.value } : x)))}
              options={assignable.map((r) => ({ value: r.id, label: r.name }))}
            />
            {me.view.properties.length > 1 ? (
              <SelectField
                label="Where"
                value={h.propertyId ?? ''}
                onChange={(e) =>
                  setHeld(held.map((x, j) => (j === i ? { ...x, propertyId: e.target.value || null } : x)))
                }
                options={scopes}
              />
            ) : null}
            <Button
              variant="ghost"
              disabled={held.length === 1}
              onClick={() => setHeld(held.filter((_, j) => j !== i))}
            >
              Remove
            </Button>
          </div>
        ))}
        {errors.roles ? <Banner tone="error">{errors.roles}</Banner> : null}
        <Button
          size="small"
          icon={<Plus size={16} />}
          onClick={() => setHeld([...held, { roleId: assignable[0]!.id, propertyId: null }])}
        >
          Another role
        </Button>
      </Section>
      {person ? (
        <Section title="Password">
          <TextField
            label="New password"
            type="text"
            autoComplete="off"
            hint="They are logged out everywhere and must use this one next."
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <Button
            disabled={newPassword.length < 8}
            onClick={async () => {
              const r = await api.post(`/api/people/${person.id}/password`, { password: newPassword });
              if (!r.ok) return setError(r.error);
              setNewPassword('');
              toast(`${person.name}'s password was reset`);
            }}
          >
            Reset password
          </Button>
          <Button
            variant="secondary"
            onClick={async () => {
              const r = await api.post(`/api/people/${person.id}/invite`, {});
              if (!r.ok) return setError(r.error);
              toast(`Email sent to ${person.email}. The link works for 7 days.`);
            }}
          >
            Email a link to choose a password
          </Button>
        </Section>
      ) : null}
    </Panel>
  );
}

function RolePanel({
  role,
  onClose,
  onSaved,
}: {
  role: RoleView | null;
  onClose: () => void;
  onSaved: (list: RoleView[]) => void;
}) {
  const me = useMe();
  const toast = useToast();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [perms, setPerms] = useState<Set<Permission>>(new Set(role?.permissions ?? []));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = Boolean(role?.locked) || !me.can('admin:roles', false);
  const save = async (remove?: boolean) => {
    setBusy(true);
    const body = {
      name: name.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      permissions: [...perms],
    };
    const r = remove
      ? await api.delete<RoleView[]>(`/api/roles/${role!.id}`)
      : role
        ? await api.patch<RoleView[]>(`/api/roles/${role.id}`, body)
        : await api.post<RoleView[]>('/api/roles', body);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    toast(remove ? 'Role removed' : 'Role saved');
    onSaved(r.data);
  };
  return (
    <Panel
      title={role ? role.name : 'New role'}
      subtitle={role?.locked ? 'The Owner role always has everything and can not be changed.' : undefined}
      onClose={onClose}
      wide
      footer={
        locked ? undefined : (
          <>
            {role && !role.holders ? (
              <Button variant="danger" onClick={() => void save(true)}>
                Remove role
              </Button>
            ) : null}
            <Button variant="primary" busy={busy} onClick={() => void save()}>
              Save role
            </Button>
          </>
        )
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField label="Name" value={name} disabled={locked} onChange={(e) => setName(e.target.value)} />
      <TextArea
        label="What this role is for"
        value={description}
        disabled={locked}
        onChange={(e) => setDescription(e.target.value)}
      />
      {MODULES.map((m) => (
        <Section key={m} title={MODULE_LABEL[m]}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
              columnGap: 'var(--space-4)',
            }}
          >
            {PERMISSIONS[m].map((p) => (
              <Check
                key={p}
                label={PERMISSION_LABEL[p]}
                disabled={locked}
                checked={perms.has(p)}
                onChange={(on) => {
                  const next = new Set(perms);
                  if (on) next.add(p);
                  else next.delete(p);
                  setPerms(next);
                }}
              />
            ))}
          </div>
        </Section>
      ))}
    </Panel>
  );
}
