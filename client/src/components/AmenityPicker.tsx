import { AMENITIES, AMENITY_LABEL, type Amenity } from '../contracts';
import { Check } from '@phosphor-icons/react';

/**
 * What a room offers, as chips to tick (the same chips the room card shows). `inherited` are
 * the room type's, shown ticked and fixed on a single room's form.
 */
export function AmenityPicker({
  value,
  onChange,
  inherited = [],
  label = 'What it offers',
}: {
  value: Amenity[];
  onChange: (v: Amenity[]) => void;
  inherited?: Amenity[];
  label?: string;
}) {
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 'var(--space-2)' }}>
      <legend style={{ fontWeight: 'var(--weight-bold)', fontSize: 'var(--text-sm)', marginBottom: 'var(--space-2)' }}>
        {label}
      </legend>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
        {AMENITIES.map((a) => {
          const fixed = inherited.includes(a);
          const on = fixed || value.includes(a);
          return (
            <button
              key={a}
              type="button"
              aria-pressed={on}
              disabled={fixed}
              title={fixed ? 'Every room of this type has it' : undefined}
              onClick={() => onChange(on ? value.filter((x) => x !== a) : [...value, a])}
              style={{
                minHeight: 44,
                padding: '0 var(--space-3)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                borderRadius: 999,
                border: `1px solid ${on ? 'var(--brand)' : 'var(--line-strong)'}`,
                background: on ? 'var(--brand-soft)' : 'var(--surface)',
                color: on ? 'var(--ink)' : 'var(--text)',
                font: 'inherit',
                fontSize: 'var(--text-sm)',
                fontWeight: on ? 'var(--weight-bold)' : 500,
                cursor: fixed ? 'default' : 'pointer',
                opacity: fixed ? 0.75 : 1,
              }}
            >
              {on ? <Check size={14} weight="bold" aria-hidden /> : null}
              {AMENITY_LABEL[a]}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
