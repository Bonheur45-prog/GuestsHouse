import { CaretRight } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import t from './Table.module.css';
import s from './Page.module.css';

export interface Crumb {
  label: string;
  to?: string;
}

/** The top of every full page: where you are, its title, a line about it and its main actions. */
export function PageHeader({
  title,
  crumbs,
  meta,
  actions,
}: {
  title: ReactNode;
  crumbs?: Crumb[];
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className={s.header}>
      <div className={s.headText}>
        {crumbs?.length ? (
          <nav aria-label="You are here" className={s.crumbs}>
            {crumbs.map((c, i) => (
              <span key={`${c.label}${i}`} className={s.crumb}>
                {c.to ? <Link to={c.to}>{c.label}</Link> : <span>{c.label}</span>}
                <CaretRight size={12} aria-hidden />
              </span>
            ))}
          </nav>
        ) : null}
        <h1 className={s.title}>{title}</h1>
        {meta ? <div className={s.meta}>{meta}</div> : null}
      </div>
      {actions ? <div className={s.actions}>{actions}</div> : null}
    </header>
  );
}

/** A full page: the same width and spacing everywhere. */
export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={`${s.page} ${wide ? s.wide : ''}`}>{children}</div>;
}

/** Grey shapes where content will appear, so the page does not jump when it arrives. */
export function Skeleton({ lines = 3, height = 18 }: { lines?: number; height?: number }) {
  return (
    <div className={s.skeleton} aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className={s.bone} style={{ height, width: `${100 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

/** The row of filters above a list: search, choices and a count. Wraps on a phone. */
export function FilterBar({ children, count }: { children: ReactNode; count?: ReactNode }) {
  return (
    <div className={s.filters}>
      {children}
      {count !== undefined ? <span className={s.count}>{count}</span> : null}
    </div>
  );
}

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  align?: 'right';
  /** Hidden on a phone, to keep the table from scrolling sideways. */
  wideOnly?: boolean;
}

/** A list of records as a table. A row with onOpen opens on click, Enter or Space. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onOpen,
  label,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onOpen?: (row: T) => void;
  label: string;
}) {
  return (
    <div className={t.scroll}>
      <table className={t.table} aria-label={label}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} data-align={c.align} className={c.wideOnly ? s.wideOnly : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={rowKey(r)}
              data-click={onOpen ? '' : undefined}
              tabIndex={onOpen ? 0 : undefined}
              onClick={onOpen ? () => onOpen(r) : undefined}
              onKeyDown={
                onOpen
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpen(r);
                      }
                    }
                  : undefined
              }
            >
              {columns.map((c) => (
                <td key={c.key} data-align={c.align} className={c.wideOnly ? s.wideOnly : undefined}>
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
