import { menuItemBody, type MenuItemView, type MenuView } from '../../contracts';
import { Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import { PictureUpload } from '../../components/Picture';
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
  SelectField,
  Spinner,
  TextField,
} from '../../components/ui';
import { api } from '../../lib/api';
import { money } from '../../lib/format';
import { useMe } from '../../lib/session';

/** The menu: categories, dishes and drinks, prices, and what is sold out today. */
export function MenuEditor({ menu, onChange }: { menu: MenuView | null; onChange: (m: MenuView) => void }) {
  const me = useMe();
  const toast = useToast();
  const [category, setCategory] = useState('');
  const [editing, setEditing] = useState<MenuItemView | 'new' | null>(null);
  if (!menu) return <Spinner />;

  return (
    <div style={{ display: 'grid', gap: 'var(--space-6)', maxWidth: 760 }}>
      <Section title="Categories">
        <form
          style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'end' }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!category.trim()) return;
            const res = await api.post<MenuView>('/api/restaurant/menu/categories', { name: category.trim() });
            if (!res.ok) return toast(res.error, 'error');
            onChange(res.data);
            setCategory('');
            toast('Category added');
          }}
        >
          <div style={{ flex: 1 }}>
            <TextField
              label="New category"
              placeholder="Breakfast, Mains, Drinks"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>
          <Button type="submit" icon={<Plus size={18} />}>
            Add
          </Button>
        </form>
      </Section>

      <Section
        title="Dishes and drinks"
        action={
          menu.categories.length ? (
            <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEditing('new')}>
              Add to the menu
            </Button>
          ) : undefined
        }
      >
        {!menu.categories.length ? (
          <Empty title="Start with a category">Add a category above, then dishes and drinks inside it.</Empty>
        ) : null}
        {menu.categories.map((c) => {
          const items = menu.items.filter((i) => i.categoryId === c.id);
          return (
            <div key={c.id}>
              <h3 style={{ fontSize: 'var(--text-md)', color: 'var(--text-muted)', marginTop: 'var(--space-3)' }}>
                {c.name}
              </h3>
              <Rows>
                {items.map((i) => (
                  <Row
                    key={i.id}
                    title={i.name}
                    sub={`${i.kind === 'drink' ? 'Drink' : 'Food'}, made at the ${i.station}`}
                    onClick={() => setEditing(i)}
                    end={
                      <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                        {!i.available ? <Badge tone="ochre">Sold out</Badge> : null}
                        {money(i.price, me.currency)}
                      </span>
                    }
                  />
                ))}
                {!items.length ? (
                  <p style={{ color: 'var(--text-muted)', padding: '8px 0' }}>Nothing in this category yet.</p>
                ) : null}
              </Rows>
            </div>
          );
        })}
      </Section>
      {editing ? (
        <ItemPanel
          menu={menu}
          item={editing === 'new' ? null : (menu.items.find((i) => i.id === editing.id) ?? editing)}
          onClose={() => setEditing(null)}
          onSaved={onChange}
        />
      ) : null}
    </div>
  );
}

function ItemPanel({
  menu,
  item,
  onClose,
  onSaved,
}: {
  menu: MenuView;
  item: MenuItemView | null;
  onClose: () => void;
  onSaved: (m: MenuView) => void;
}) {
  const me = useMe();
  const toast = useToast();
  const [form, setForm] = useState({
    categoryId: item?.categoryId ?? menu.categories[0]?.id ?? '',
    name: item?.name ?? '',
    description: item?.description ?? '',
    price: (item?.price ?? '') as number | '',
    kind: item?.kind ?? 'food',
    station: item?.station ?? 'kitchen',
    available: item?.available ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(archived?: boolean) {
    const body = {
      ...form,
      price: form.price === '' ? 0 : form.price,
      description: form.description.trim() || undefined,
    };
    if (!archived) {
      const parsed = menuItemBody.safeParse(body);
      if (!parsed.success) {
        setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
        return;
      }
    }
    setBusy(true);
    const res = item
      ? await api.patch<MenuView>(`/api/restaurant/menu/items/${item.id}`, archived ? { archived: true } : body)
      : await api.post<MenuView>('/api/restaurant/menu/items', body);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      setErrors(res.fields ?? {});
      return;
    }
    onSaved(res.data);
    toast(archived ? `${form.name} removed from the menu` : 'Menu saved');
    onClose();
  }

  return (
    <Panel
      title={item ? item.name : 'Add to the menu'}
      onClose={onClose}
      footer={
        <>
          {item ? (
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
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        error={errors.name}
      />
      <TextField
        label="Description (optional)"
        value={form.description}
        onChange={(e) => setForm({ ...form, description: e.target.value })}
      />
      <Grid2>
        <SelectField
          label="Category"
          value={form.categoryId}
          onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
          options={menu.categories.map((c) => ({ value: c.id, label: c.name }))}
        />
        <MoneyField
          label="Price"
          currency={me.currency}
          value={form.price}
          onChange={(v) => setForm({ ...form, price: v })}
          error={errors.price}
        />
      </Grid2>
      <Grid2>
        <SelectField
          label="Kind"
          value={form.kind}
          onChange={(e) => setForm({ ...form, kind: e.target.value as 'food' | 'drink' })}
          options={[
            { value: 'food', label: 'Food' },
            { value: 'drink', label: 'Drink' },
          ]}
        />
        <SelectField
          label="Made at"
          value={form.station}
          onChange={(e) => setForm({ ...form, station: e.target.value as 'kitchen' | 'bar' })}
          options={[
            { value: 'kitchen', label: 'Kitchen' },
            { value: 'bar', label: 'Bar' },
          ]}
        />
      </Grid2>
      {item ? (
        <PictureUpload
          kind="menu-item"
          id={item.id}
          token={item.photo}
          label="picture of this dish"
          onChanged={(photo) =>
            onSaved({ ...menu, items: menu.items.map((x) => (x.id === item.id ? { ...x, photo } : x)) })
          }
        />
      ) : null}
      <Check
        label="Available today"
        hint="Turn off when it is sold out; it stays on the menu."
        checked={form.available}
        onChange={(v) => setForm({ ...form, available: v })}
      />
      {item && form.price !== item.price ? (
        <Banner tone="warn">Orders already taken keep the old price. The change is recorded with your name.</Banner>
      ) : null}
    </Panel>
  );
}
