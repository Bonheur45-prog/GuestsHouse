import {
  PROPERTY_OVERRIDABLE,
  type Amenity,
  type PropertySettings,
  type PropertyView,
  type RoomView,
} from '../../contracts';
import { Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import { Panel } from '../../components/Panel';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Empty,
  Grid2,
  MoneyField,
  Row,
  Rows,
  Section,
  Segmented,
  SelectField,
  Spinner,
  TextField,
} from '../../components/ui';
import { api, type Result } from '../../lib/api';
import { money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { AmenityPicker } from '../../components/AmenityPicker';
import { useResource } from '../../lib/useResource';
import { PictureUpload } from '../../components/Picture';
import { RatesSection } from './RatesSection';

type Edit =
  | { kind: 'property'; property: PropertyView | null }
  | { kind: 'type'; property: PropertyView; id: string | null }
  | { kind: 'rooms'; property: PropertyView }
  | { kind: 'room'; property: PropertyView; room: RoomView }
  | null;

/** Properties, and inside each: buildings, wings, room types with their prices, and rooms. */
export function RoomsTab() {
  const me = useMe();
  const toast = useToast();
  const res = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const [selected, setSelected] = useState<string | null>(null);
  const [edit, setEdit] = useState<Edit>(null);
  const [building, setBuilding] = useState('');
  const [wing, setWing] = useState<{ buildingId: string; name: string } | null>(null);
  const props = res.data ?? [];
  const p = props.find((x) => x.id === (selected ?? me.propertyId)) ?? props[0] ?? null;
  const replace = (updated: PropertyView) => res.setData(props.map((x) => (x.id === updated.id ? updated : x)));
  const run = async (call: Promise<Result<PropertyView>>, msg: string) => {
    const r = await call;
    if (!r.ok) {
      toast(r.error, 'error');
      return false;
    }
    replace(r.data);
    toast(msg);
    return true;
  };

  if (!res.data) return res.error ? <Banner tone="error">{res.error}</Banner> : <Spinner />;
  return (
    <div style={{ display: 'grid', gap: 'var(--space-6)' }}>
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center' }}>
        {props.length > 1 ? (
          <Segmented
            label="Property"
            value={p?.id ?? ''}
            onChange={setSelected}
            options={props.map((x) => ({ value: x.id, label: x.name }))}
          />
        ) : null}
        {me.can('admin:properties', false) ? (
          <Button icon={<Plus size={18} />} onClick={() => setEdit({ kind: 'property', property: null })}>
            Add a property
          </Button>
        ) : null}
      </div>
      {!p ? <Empty title="No property yet" /> : null}
      {p ? (
        <>
          <Section
            title={p.name}
            action={
              <Button size="small" onClick={() => setEdit({ kind: 'property', property: p })}>
                Edit details and rules
              </Button>
            }
          >
            <p style={{ color: 'var(--text-muted)' }}>
              {[p.address, p.phone].filter(Boolean).join(', ') || 'No address yet.'}{' '}
              {Object.keys(p.settings).length ? (
                <Badge tone="brand">
                  Own rules for {Object.keys(p.settings).length} setting
                  {Object.keys(p.settings).length === 1 ? '' : 's'}
                </Badge>
              ) : null}
            </p>
          </Section>

          <Section
            title="Room types and prices"
            action={
              <Button
                size="small"
                icon={<Plus size={16} />}
                onClick={() => setEdit({ kind: 'type', property: p, id: null })}
              >
                Add a room type
              </Button>
            }
          >
            {!p.roomTypes.length ? (
              <Empty title="Add your first room type">
                For example Single, Double or Family, each with its price a night.
              </Empty>
            ) : null}
            <Rows>
              {p.roomTypes
                .filter((t) => !t.archivedAt)
                .map((t) => (
                  <Row
                    key={t.id}
                    title={t.name}
                    sub={`Up to ${t.maxGuests} guest${t.maxGuests === 1 ? '' : 's'}, ${roomCount(p.rooms.filter((r) => r.roomTypeId === t.id && !r.archivedAt).length)}`}
                    end={`${money(t.nightlyRate, me.currency)} a night`}
                    onClick={() => setEdit({ kind: 'type', property: p, id: t.id })}
                  />
                ))}
            </Rows>
          </Section>

          <RatesSection key={p.id} property={p} />

          <Section
            title="Buildings and rooms"
            action={
              p.roomTypes.length ? (
                <Button
                  size="small"
                  variant="primary"
                  icon={<Plus size={16} />}
                  onClick={() => setEdit({ kind: 'rooms', property: p })}
                >
                  Add rooms
                </Button>
              ) : undefined
            }
          >
            {p.buildings
              .filter((b) => !b.archivedAt)
              .map((b) => {
                const bw = p.wings.filter((w) => w.buildingId === b.id && !w.archivedAt);
                const rooms = p.rooms.filter((r) => r.buildingId === b.id && !r.archivedAt);
                return (
                  <div
                    key={b.id}
                    style={{
                      background: 'var(--surface)',
                      border: '1px solid var(--line)',
                      borderRadius: 'var(--radius-md)',
                      padding: 'var(--space-4)',
                      display: 'grid',
                      gap: 'var(--space-3)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                        alignItems: 'center',
                      }}
                    >
                      <strong style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-lg)' }}>
                        {b.name}
                      </strong>
                      <Button size="small" variant="ghost" onClick={() => setWing({ buildingId: b.id, name: '' })}>
                        Add a wing
                      </Button>
                    </div>
                    {wing?.buildingId === b.id ? (
                      <form
                        style={{ display: 'flex', gap: 8, alignItems: 'end' }}
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (
                            await run(
                              api.post<PropertyView>('/api/properties/wings', {
                                buildingId: b.id,
                                name: wing.name.trim(),
                              }),
                              'Wing added',
                            )
                          )
                            setWing(null);
                        }}
                      >
                        <div style={{ flex: 1 }}>
                          <TextField
                            label="Wing name"
                            placeholder="Lake wing"
                            value={wing.name}
                            autoFocus
                            onChange={(e) => setWing({ ...wing, name: e.target.value })}
                          />
                        </div>
                        <Button type="submit">Add</Button>
                      </form>
                    ) : null}
                    {[null, ...bw].map((w) => {
                      const list = rooms.filter((r) => (r.wingId ?? null) === (w?.id ?? null));
                      if (!list.length && !w) return null;
                      return (
                        <div key={w?.id ?? 'none'}>
                          {w ? (
                            <div
                              style={{
                                color: 'var(--text-muted)',
                                fontWeight: 'var(--weight-bold)',
                                fontSize: 'var(--text-sm)',
                                margin: '4px 0',
                              }}
                            >
                              {w.name}
                            </div>
                          ) : null}
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {list.map((r) => (
                              <Button
                                key={r.id}
                                size="small"
                                onClick={() => setEdit({ kind: 'room', property: p, room: r })}
                              >
                                {r.number}
                              </Button>
                            ))}
                            {!list.length ? (
                              <span style={{ color: 'var(--text-faint)', fontSize: 'var(--text-sm)' }}>
                                No rooms in this wing yet.
                              </span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                    {!rooms.length ? (
                      <span style={{ color: 'var(--text-muted)' }}>No rooms in this building yet.</span>
                    ) : null}
                  </div>
                );
              })}
            <form
              style={{ display: 'flex', gap: 8, alignItems: 'end', maxWidth: 480 }}
              onSubmit={async (e) => {
                e.preventDefault();
                if (!building.trim()) return;
                if (
                  await run(
                    api.post<PropertyView>('/api/properties/buildings', { propertyId: p.id, name: building.trim() }),
                    'Building added',
                  )
                )
                  setBuilding('');
              }}
            >
              <div style={{ flex: 1 }}>
                <TextField
                  label="Another building"
                  placeholder="Garden annex"
                  value={building}
                  onChange={(e) => setBuilding(e.target.value)}
                />
              </div>
              <Button type="submit" icon={<Plus size={16} />}>
                Add
              </Button>
            </form>
          </Section>
        </>
      ) : null}

      {edit?.kind === 'property' ? (
        <PropertyPanel
          property={edit.property}
          onClose={() => setEdit(null)}
          onSaved={(saved, created) => {
            res.setData(created ? [...props, saved] : props.map((x) => (x.id === saved.id ? saved : x)));
            if (created) void me.reload();
            setEdit(null);
          }}
        />
      ) : null}
      {edit?.kind === 'type' ? (
        <RoomTypePanel
          property={edit.property}
          id={edit.id}
          onClose={() => setEdit(null)}
          onSaved={(x) => {
            replace(x);
            setEdit(null);
          }}
          onPicture={(x) => {
            replace(x);
            setEdit({ ...edit, property: x });
          }}
        />
      ) : null}
      {edit?.kind === 'rooms' ? (
        <AddRoomsPanel
          property={edit.property}
          onClose={() => setEdit(null)}
          onSaved={(x) => {
            replace(x);
            setEdit(null);
          }}
        />
      ) : null}
      {edit?.kind === 'room' ? (
        <RoomEditPanel
          property={edit.property}
          room={edit.room}
          onClose={() => setEdit(null)}
          onSaved={(x) => {
            replace(x);
            setEdit(null);
          }}
          onPicture={(x) => {
            replace(x);
            setEdit({ ...edit, property: x, room: x.rooms.find((r) => r.id === edit.room.id) ?? edit.room });
          }}
        />
      ) : null}
    </div>
  );
}

const OVERRIDE_LABEL: Partial<Record<keyof PropertySettings, string>> = {
  checkInTime: 'Check-in from',
  checkOutTime: 'Check-out by',
  lateCheckoutFee: 'Late check-out fee',
  breakfastIncluded: 'Breakfast included',
  mealsInRooms: 'Meals in rooms',
};

function PropertyPanel({
  property,
  onClose,
  onSaved,
}: {
  property: PropertyView | null;
  onClose: () => void;
  onSaved: (p: PropertyView, created: boolean) => void;
}) {
  const me = useMe();
  const [form, setForm] = useState({
    name: property?.name ?? '',
    address: property?.address ?? '',
    phone: property?.phone ?? '',
  });
  const [rules, setRules] = useState<PropertySettings>(property?.settings ?? {});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = (k: keyof PropertySettings, on: boolean, value: unknown) => {
    const next = { ...rules } as Record<string, unknown>;
    if (on) next[k] = value;
    else delete next[k];
    setRules(next as PropertySettings);
  };
  const company = me.view.company?.settings;
  return (
    <Panel
      title={property ? property.name : 'Add a property'}
      subtitle={property ? undefined : 'Another guesthouse, with its own rooms and staff'}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const body = {
              name: form.name.trim(),
              ...(form.address.trim() ? { address: form.address.trim() } : {}),
              ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
              settings: rules,
            };
            const r = property
              ? await api.patch<PropertyView>(`/api/properties/${property.id}`, body)
              : await api.post<PropertyView>('/api/properties', body);
            setBusy(false);
            if (!r.ok) return setError(r.error);
            onSaved(r.data, !property);
          }}
        >
          Save
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <TextField label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
      <TextField
        label="Phone"
        type="tel"
        value={form.phone}
        onChange={(e) => setForm({ ...form, phone: e.target.value })}
      />
      <Section title="Rules for this property only">
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
          Everything else follows the company's settings.
        </p>
        {(['checkInTime', 'checkOutTime'] as const).map((k) => (
          <div key={k}>
            <Check
              label={`Own ${OVERRIDE_LABEL[k]!.toLowerCase()} time`}
              checked={k in rules}
              onChange={(on) => toggle(k, on, company?.[k] ?? '11:00')}
              hint={`Company: ${company?.[k]}`}
            />
            {k in rules ? (
              <TextField
                label={OVERRIDE_LABEL[k]!}
                type="time"
                value={rules[k] ?? ''}
                onChange={(e) => setRules({ ...rules, [k]: e.target.value })}
              />
            ) : null}
          </div>
        ))}
        <Check
          label="Own late check-out fee"
          checked={'lateCheckoutFee' in rules}
          onChange={(on) => toggle('lateCheckoutFee', on, company?.lateCheckoutFee ?? 0)}
        />
        {'lateCheckoutFee' in rules ? (
          <MoneyField
            label="Late check-out fee"
            currency={me.currency}
            value={rules.lateCheckoutFee ?? 0}
            onChange={(v) => setRules({ ...rules, lateCheckoutFee: v === '' ? 0 : v })}
          />
        ) : null}
        {(['breakfastIncluded', 'mealsInRooms'] as const).map((k) => (
          <div key={k}>
            <Check
              label={`Own rule: ${OVERRIDE_LABEL[k]!.toLowerCase()}`}
              checked={k in rules}
              onChange={(on) => toggle(k, on, company?.[k] ?? true)}
              hint={`Company: ${company?.[k] ? 'yes' : 'no'}`}
            />
            {k in rules ? (
              <Check
                label={`${OVERRIDE_LABEL[k]} here`}
                checked={Boolean(rules[k])}
                onChange={(v) => setRules({ ...rules, [k]: v })}
              />
            ) : null}
          </div>
        ))}
        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-faint)' }}>
          A property can have its own {PROPERTY_OVERRIDABLE.length} settings in total; the rest are shown here.
        </p>
      </Section>
    </Panel>
  );
}

function RoomTypePanel({
  property,
  id,
  onClose,
  onSaved,
  onPicture,
}: {
  property: PropertyView;
  id: string | null;
  onClose: () => void;
  onSaved: (p: PropertyView) => void;
  onPicture: (p: PropertyView) => void;
}) {
  const me = useMe();
  const current = property.roomTypes.find((t) => t.id === id) ?? null;
  const [form, setForm] = useState({
    name: current?.name ?? '',
    nightlyRate: (current?.nightlyRate ?? '') as number | '',
    maxGuests: current?.maxGuests ?? 2,
    amenities: current?.amenities ?? ([] as Amenity[]),
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (archived?: boolean) => {
    setBusy(true);
    const body = archived
      ? { archived: true }
      : {
          name: form.name.trim(),
          nightlyRate: form.nightlyRate === '' ? 0 : form.nightlyRate,
          maxGuests: form.maxGuests,
          amenities: form.amenities,
        };
    const r = current
      ? await api.patch<PropertyView>(`/api/properties/room-types/${current.id}`, body)
      : await api.post<PropertyView>('/api/properties/room-types', { ...body, propertyId: property.id });
    setBusy(false);
    if (!r.ok) return setError(r.fields ? Object.values(r.fields).join(' ') : r.error);
    onSaved(r.data);
  };
  return (
    <Panel
      title={current ? current.name : 'Add a room type'}
      onClose={onClose}
      footer={
        <>
          {current ? (
            <Button variant="danger" onClick={() => void save(true)}>
              Remove
            </Button>
          ) : null}
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField
        label="Name"
        placeholder="Double"
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
      />
      <Grid2>
        <MoneyField
          label="Price a night"
          currency={me.currency}
          value={form.nightlyRate}
          onChange={(v) => setForm({ ...form, nightlyRate: v })}
        />
        <SelectField
          label="Guests"
          value={String(form.maxGuests)}
          onChange={(e) => setForm({ ...form, maxGuests: Number(e.target.value) })}
          options={Array.from({ length: 8 }, (_, i) => ({ value: String(i + 1), label: `Up to ${i + 1}` }))}
        />
      </Grid2>
      <AmenityPicker
        label="What every room of this type offers"
        value={form.amenities}
        onChange={(amenities) => setForm({ ...form, amenities })}
      />
      {current ? (
        <Section title="Picture">
          <PictureUpload
            kind="room-type"
            id={current.id}
            token={current.photo}
            label="picture of this room type"
            onChanged={(photo) =>
              onPicture({
                ...property,
                roomTypes: property.roomTypes.map((x) => (x.id === current.id ? { ...x, photo } : x)),
              })
            }
          />
        </Section>
      ) : null}
      {current && form.nightlyRate !== current.nightlyRate ? (
        <Banner tone="warn">
          Guests already staying keep their price. New stays use the new one. The change is recorded with your name.
        </Banner>
      ) : null}
    </Panel>
  );
}

function AddRoomsPanel({
  property,
  onClose,
  onSaved,
}: {
  property: PropertyView;
  onClose: () => void;
  onSaved: (p: PropertyView) => void;
}) {
  const buildings = property.buildings.filter((b) => !b.archivedAt);
  const [form, setForm] = useState({
    buildingId: buildings[0]?.id ?? '',
    wingId: '',
    roomTypeId: property.roomTypes.find((t) => !t.archivedAt)?.id ?? '',
    mode: 'range' as 'range' | 'one',
    number: '',
    from: '',
    to: '',
    floor: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wings = property.wings.filter((w) => w.buildingId === form.buildingId && !w.archivedAt);
  const count =
    form.mode === 'range' && form.from && form.to
      ? Number(form.to) - Number(form.from) + 1
      : form.mode === 'one' && form.number
        ? 1
        : 0;
  return (
    <Panel
      title="Add rooms"
      subtitle="Room numbers are unique across the whole property, so room 304 can be in any building."
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={count <= 0}
          onClick={async () => {
            setBusy(true);
            const r = await api.post<PropertyView>('/api/properties/rooms', {
              buildingId: form.buildingId,
              roomTypeId: form.roomTypeId,
              ...(form.wingId ? { wingId: form.wingId } : {}),
              ...(form.floor !== '' ? { floor: Number(form.floor) } : {}),
              ...(form.mode === 'one'
                ? { number: form.number.trim() }
                : { from: Number(form.from), to: Number(form.to) }),
            });
            setBusy(false);
            if (!r.ok) return setError(r.fields ? Object.values(r.fields).join(' ') : r.error);
            onSaved(r.data);
          }}
        >
          {count > 1 ? `Add ${count} rooms` : 'Add room'}
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <Grid2>
        <SelectField
          label="Building"
          value={form.buildingId}
          onChange={(e) => setForm({ ...form, buildingId: e.target.value, wingId: '' })}
          options={buildings.map((b) => ({ value: b.id, label: b.name }))}
        />
        <SelectField
          label="Wing"
          value={form.wingId}
          onChange={(e) => setForm({ ...form, wingId: e.target.value })}
          options={[{ value: '', label: 'No wing' }, ...wings.map((w) => ({ value: w.id, label: w.name }))]}
        />
      </Grid2>
      <SelectField
        label="Room type"
        value={form.roomTypeId}
        onChange={(e) => setForm({ ...form, roomTypeId: e.target.value })}
        options={property.roomTypes.filter((t) => !t.archivedAt).map((t) => ({ value: t.id, label: t.name }))}
      />
      <Segmented
        label="How many"
        value={form.mode}
        onChange={(mode) => setForm({ ...form, mode })}
        options={[
          { value: 'range', label: 'A run of numbers' },
          { value: 'one', label: 'One room' },
        ]}
      />
      {form.mode === 'range' ? (
        <Grid2>
          <TextField
            label="From"
            inputMode="numeric"
            placeholder="101"
            value={form.from}
            onChange={(e) => setForm({ ...form, from: e.target.value.replace(/\D/g, '') })}
          />
          <TextField
            label="To"
            inputMode="numeric"
            placeholder="110"
            value={form.to}
            onChange={(e) => setForm({ ...form, to: e.target.value.replace(/\D/g, '') })}
          />
        </Grid2>
      ) : (
        <TextField
          label="Room number or name"
          placeholder="304, or Garden suite"
          value={form.number}
          onChange={(e) => setForm({ ...form, number: e.target.value })}
        />
      )}
      <TextField
        label="Floor (optional)"
        inputMode="numeric"
        value={form.floor}
        onChange={(e) => setForm({ ...form, floor: e.target.value.replace(/[^\d-]/g, '') })}
      />
    </Panel>
  );
}

function RoomEditPanel({
  property,
  room,
  onClose,
  onSaved,
  onPicture,
}: {
  property: PropertyView;
  room: RoomView;
  onClose: () => void;
  onSaved: (p: PropertyView) => void;
  onPicture: (p: PropertyView) => void;
}) {
  const [form, setForm] = useState({
    number: room.number,
    roomTypeId: room.roomTypeId,
    buildingId: room.buildingId,
    wingId: room.wingId ?? '',
    notes: room.notes ?? '',
    amenities: room.amenities,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (archived?: boolean) => {
    setBusy(true);
    const r = await api.patch<PropertyView>(
      `/api/properties/rooms/${room.id}`,
      archived ? { archived: true } : { ...form, wingId: form.wingId || null, notes: form.notes },
    );
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onSaved(r.data);
  };
  return (
    <Panel
      title={`Room ${room.number}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="danger" onClick={() => void save(true)}>
            Remove room
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField label="Number" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} />
      <SelectField
        label="Room type"
        value={form.roomTypeId}
        onChange={(e) => setForm({ ...form, roomTypeId: e.target.value })}
        options={property.roomTypes.filter((t) => !t.archivedAt).map((t) => ({ value: t.id, label: t.name }))}
      />
      <Grid2>
        <SelectField
          label="Building"
          value={form.buildingId}
          onChange={(e) => setForm({ ...form, buildingId: e.target.value, wingId: '' })}
          options={property.buildings.filter((b) => !b.archivedAt).map((b) => ({ value: b.id, label: b.name }))}
        />
        <SelectField
          label="Wing"
          value={form.wingId}
          onChange={(e) => setForm({ ...form, wingId: e.target.value })}
          options={[
            { value: '', label: 'No wing' },
            ...property.wings
              .filter((w) => w.buildingId === form.buildingId && !w.archivedAt)
              .map((w) => ({ value: w.id, label: w.name })),
          ]}
        />
      </Grid2>
      <TextField
        label="Notes"
        placeholder="Sea view, needs new curtains"
        value={form.notes}
        onChange={(e) => setForm({ ...form, notes: e.target.value })}
      />
      <AmenityPicker
        label="What this room offers beyond its type"
        value={form.amenities}
        inherited={property.roomTypes.find((x) => x.id === form.roomTypeId)?.amenities ?? []}
        onChange={(amenities) => setForm({ ...form, amenities })}
      />
      <Section title="Picture">
        <PictureUpload
          kind="room"
          id={room.id}
          token={room.photo}
          label="picture of this room"
          onChanged={(photo) =>
            onPicture({ ...property, rooms: property.rooms.map((x) => (x.id === room.id ? { ...x, photo } : x)) })
          }
        />
      </Section>
      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
        A removed room keeps its history. A room with a guest or a reservation can not be removed.
      </p>
    </Panel>
  );
}

function roomCount(n: number): string {
  return n === 1 ? '1 room' : `${n} rooms`;
}
