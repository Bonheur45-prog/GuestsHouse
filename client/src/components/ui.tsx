import { CheckCircle, Info, Warning, WarningCircle } from '@phosphor-icons/react';
import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import s from './ui.module.css';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');
export { cx };

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'attention';
  size?: 'md' | 'small';
  block?: boolean;
  busy?: boolean;
  icon?: ReactNode;
  iconOnly?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    block,
    busy,
    icon,
    iconOnly,
    children,
    className,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        s.button,
        s[variant],
        size === 'small' && s.small,
        block && s.block,
        iconOnly && s.iconOnly,
        className,
      )}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <span className={s.spinner} aria-hidden /> : icon}
      {iconOnly ? <span className="visually-hidden">{children}</span> : children}
    </button>
  );
});

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span role="status" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', color: 'var(--text-muted)' }}>
      <span className={s.spinner} aria-hidden />
      <span>{label}</span>
    </span>
  );
}

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}

export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={s.field}>
      <label className={s.label} htmlFor={id}>
        {label}
      </label>
      {children(id, describedBy)}
      {hint && !error ? (
        <span id={hintId} className={s.hint}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span id={errorId} className={s.fieldError}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

type TextProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
};

export function TextField({ label, hint, error, ...rest }: TextProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id, describedBy) => (
        <input
          id={id}
          className={s.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
      )}
    </Field>
  );
}

type AreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
};

export function TextArea({ label, hint, error, ...rest }: AreaProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id, describedBy) => (
        <textarea
          id={id}
          className={s.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
      )}
    </Field>
  );
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  options: { value: string; label: string }[];
};

export function SelectField({ label, hint, error, options, ...rest }: SelectProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id, describedBy) => (
        <select
          id={id}
          className={s.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

interface MoneyProps {
  label: string;
  value: number | '';
  onChange: (value: number | '') => void;
  currency?: string;
  hint?: ReactNode;
  error?: string | undefined;
  autoFocus?: boolean;
  disabled?: boolean;
}

/** A whole-number amount. Typing "25,000" or "25000" both give 25000. */
export function MoneyField({ label, value, onChange, currency = 'RWF', hint, error, autoFocus, disabled }: MoneyProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id, describedBy) => (
        <div className={s.moneyWrap}>
          <span className={s.moneyCurrency} aria-hidden>
            {currency}
          </span>
          <input
            id={id}
            className={s.input}
            inputMode="numeric"
            autoComplete="off"
            autoFocus={autoFocus}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            value={value === '' ? '' : value.toLocaleString('en-US')}
            onChange={(e) => {
              const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 10);
              onChange(digits ? Number(digits) : '');
            }}
          />
        </div>
      )}
    </Field>
  );
}

export function Check({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={s.check}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className={s.checkText}>
        <span style={{ fontWeight: 'var(--weight-bold)' }}>{label}</span>
        {hint ? <span className={s.hint}>{hint}</span> : null}
      </span>
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  label: string;
}) {
  return (
    <div className={s.segmented} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={s.segment}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'brand' | 'ochre' | 'leaf' | 'danger';
  children: ReactNode;
}) {
  return <span className={cx(s.badge, tone !== 'neutral' && s[`badge_${tone}`])}>{children}</span>;
}

export function Banner({ tone = 'info', children }: { tone?: 'info' | 'error' | 'warn' | 'ok'; children: ReactNode }) {
  const Icon = tone === 'error' ? WarningCircle : tone === 'warn' ? Warning : tone === 'ok' ? CheckCircle : Info;
  return (
    <div className={cx(s.banner, tone !== 'info' && s[`banner_${tone}`])} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={18} weight="bold" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={s.empty}>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function Section({
  title,
  action,
  children,
  id,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  /** For a link that jumps to this section. */
  id?: string;
}) {
  return (
    <section className={s.section} id={id}>
      <div className={s.sectionHead}>
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Rows({ children }: { children: ReactNode }) {
  return <div className={s.rows}>{children}</div>;
}

export function Row({
  title,
  sub,
  end,
  onClick,
  lead,
}: {
  title: ReactNode;
  sub?: ReactNode;
  end?: ReactNode;
  onClick?: () => void;
  lead?: ReactNode;
}) {
  const body = (
    <>
      {lead}
      <div className={s.rowMain}>
        <div className={s.rowTitle}>{title}</div>
        {sub ? <div className={s.rowSub}>{sub}</div> : null}
      </div>
      {end ? <div className={s.rowEnd}>{end}</div> : null}
    </>
  );
  if (!onClick) return <div className={s.row}>{body}</div>;
  return (
    <button
      type="button"
      className={s.row}
      onClick={onClick}
      style={{
        width: '100%',
        background: 'none',
        border: 0,
        borderBottom: '1px solid var(--line)',
        textAlign: 'left',
        cursor: 'pointer',
      }}
    >
      {body}
    </button>
  );
}

export function Grid2({ children }: { children: ReactNode }) {
  return <div className={s.grid2}>{children}</div>;
}

/** Turns server field errors ("guest.idNumber") into a lookup for a form. */
export function fieldErrors(fields: Record<string, string> | undefined) {
  return (name: string) => fields?.[name];
}
