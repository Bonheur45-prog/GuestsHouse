import {
  addDays,
  REPORT_KINDS,
  REPORTS,
  type PropertyView,
  type ReportCell,
  type ReportCellKind,
  type ReportDoc,
  type ReportKind,
  zonedNow,
} from '../../contracts';
import { FileXls, FilePdf, ChartBar } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { Banner, Button, Empty, SelectField, Spinner, TextField } from '../../components/ui';
import { downloadFile, query } from '../../lib/api';
import { dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import s from './Reports.module.css';

type Preset = 'today' | 'yesterday' | 'week' | 'month' | 'last_month' | 'year' | 'custom';

function presetRange(p: Preset, today: string): { from: string; to: string } {
  const month = today.slice(0, 8);
  switch (p) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'week':
      return { from: addDays(today, -6), to: today };
    case 'last_month': {
      const lastDay = addDays(`${month}01`, -1);
      return { from: `${lastDay.slice(0, 8)}01`, to: lastDay };
    }
    case 'year':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    default:
      return { from: `${month}01`, to: today };
  }
}

/** REPORTS: every report in one place, on screen, as a PDF or as an Excel file. */
export default function ReportsScreen() {
  const me = useMe();
  const [today] = useState(() => zonedNow(me.view.company?.timezone ?? 'Africa/Kigali').day);
  const available = REPORT_KINDS.filter((k) => me.canSomewhere(REPORTS[k].permission));
  const [kind, setKind] = useState<ReportKind>(available[0] ?? 'profit_loss');
  const [preset, setPreset] = useState<Preset>('month');
  const [custom, setCustom] = useState(presetRange('month', today));
  const [propertyId, setPropertyId] = useState<string>(me.propertyId ?? '');
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const properties = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const info = REPORTS[kind];
  const range = preset === 'custom' ? custom : presetRange(preset, today);
  const { from, to } = range;
  const params = useMemo(
    () => ({
      ...(info.period === 'range'
        ? { from, to }
        : info.period === 'day'
          ? { day: preset === 'yesterday' ? addDays(today, -1) : to }
          : { to }),
      ...(propertyId || info.period === 'day' ? { propertyId: propertyId || me.propertyId || undefined } : {}),
    }),
    [info.period, from, to, propertyId, preset, today, me.propertyId],
  );
  const res = useResource<ReportDoc>(me.offline ? null : `/api/reports/doc/${kind}${query(params)}`);
  const doc = res.data;
  const groups = ['Money', 'Sales', 'Control'] as const;

  const download = async (format: 'pdf' | 'xlsx') => {
    setDownloading(format);
    setError(await downloadFile(`/api/reports/doc/${kind}${query({ ...params, format })}`, `${info.title}.${format}`));
    setDownloading(null);
  };

  if (!available.length)
    return (
      <div className={s.page}>
        <Empty title="No reports for you">Your role does not include reports.</Empty>
      </div>
    );
  return (
    <div className={s.page}>
      <aside className={s.list} aria-label="Reports">
        <h1>Reports</h1>
        {groups.map((g) => {
          const here = available.filter((k) => REPORTS[k].group === g);
          if (!here.length) return null;
          return (
            <div key={g} className={s.group}>
              <h2>{g}</h2>
              {here.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={s.pick}
                  aria-current={k === kind ? 'page' : undefined}
                  onClick={() => setKind(k)}
                >
                  <strong>{REPORTS[k].title}</strong>
                  <span>{REPORTS[k].about}</span>
                </button>
              ))}
            </div>
          );
        })}
      </aside>

      <section className={s.view} aria-label={info.title}>
        <div className={s.controls}>
          {info.period === 'range' ? (
            <SelectField
              label="Period"
              value={preset}
              onChange={(e) => setPreset(e.target.value as Preset)}
              options={[
                { value: 'today', label: 'Today' },
                { value: 'yesterday', label: 'Yesterday' },
                { value: 'week', label: 'Last 7 days' },
                { value: 'month', label: 'This month' },
                { value: 'last_month', label: 'Last month' },
                { value: 'year', label: 'This year' },
                { value: 'custom', label: 'Choose dates' },
              ]}
            />
          ) : null}
          {info.period === 'range' && preset === 'custom' ? (
            <>
              <TextField
                label="From"
                type="date"
                max={custom.to}
                value={custom.from}
                onChange={(e) => setCustom({ ...custom, from: e.target.value })}
              />
              <TextField
                label="To"
                type="date"
                min={custom.from}
                max={today}
                value={custom.to}
                onChange={(e) => setCustom({ ...custom, to: e.target.value })}
              />
            </>
          ) : null}
          {info.period !== 'range' ? (
            <TextField
              label={info.period === 'day' ? 'Day' : 'On'}
              type="date"
              max={today}
              value={info.period === 'day' && preset === 'yesterday' ? addDays(today, -1) : range.to}
              onChange={(e) => {
                setPreset('custom');
                setCustom({ from: e.target.value, to: e.target.value });
              }}
            />
          ) : null}
          {(properties.data?.length ?? 0) > 1 ? (
            <SelectField
              label="Property"
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              options={[
                ...(info.period === 'day' ? [] : [{ value: '', label: 'All properties' }]),
                ...(properties.data ?? []).filter((p) => !p.archivedAt).map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          ) : null}
          <span className={s.downloads}>
            <Button
              icon={<FilePdf size={18} />}
              busy={downloading === 'pdf'}
              disabled={!doc || me.offline}
              onClick={() => void download('pdf')}
            >
              PDF
            </Button>
            <Button
              icon={<FileXls size={18} />}
              busy={downloading === 'xlsx'}
              disabled={!doc || me.offline}
              onClick={() => void download('xlsx')}
            >
              Excel
            </Button>
          </span>
        </div>
        {me.offline ? <Banner tone="warn">Reports need a connection.</Banner> : null}
        {error ? <Banner tone="error">{error}</Banner> : null}
        {res.error ? <Banner tone="error">{res.error}</Banner> : null}
        {!doc && !res.error && !me.offline ? <Spinner /> : null}
        {doc ? <Document doc={doc} /> : null}
      </section>
    </div>
  );
}

function show(v: ReportCell | undefined, kind: ReportCellKind, currency: string) {
  if (v === null || v === undefined || v === '') return kind === 'text' ? '' : '–';
  if (typeof v === 'string') return kind === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dayLabel(v, true) : v;
  if (kind === 'money') return money(v, currency);
  if (kind === 'percent') return `${v}%`;
  return v.toLocaleString('en');
}

function Document({ doc }: { doc: ReportDoc }) {
  return (
    <article className={s.doc}>
      <header className={s.docHead}>
        <ChartBar size={28} weight="duotone" aria-hidden />
        <div>
          <h2>{doc.title}</h2>
          <p>{doc.subtitle}</p>
        </div>
      </header>
      {doc.figures.length ? (
        <div className={s.figures}>
          {doc.figures.map((f) => (
            <div key={f.label} className={s.figure}>
              <span>{f.label}</span>
              <strong className={`num ${f.tone === 'bad' && f.value ? s.bad : ''}`}>
                {show(f.value, f.kind, doc.currency)}
              </strong>
            </div>
          ))}
        </div>
      ) : null}
      {doc.tables.map((t) => (
        <section key={t.title} className={s.tableBlock}>
          <h3>{t.title}</h3>
          {t.rows.length ? (
            <div className={s.scroll}>
              <table className={s.table}>
                <thead>
                  <tr>
                    {t.columns.map((c) => (
                      <th key={c.key} data-align={c.kind === 'text' ? undefined : 'right'}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r, i) => (
                    <tr key={i}>
                      {t.columns.map((c) => (
                        <td
                          key={c.key}
                          data-align={c.kind === 'text' ? undefined : 'right'}
                          className={c.kind === 'text' ? undefined : 'num'}
                        >
                          {show(r[c.key], c.kind, doc.currency)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {t.total ? (
                  <tfoot>
                    <tr>
                      {t.columns.map((c) => (
                        <td
                          key={c.key}
                          data-align={c.kind === 'text' ? undefined : 'right'}
                          className={c.kind === 'text' ? undefined : 'num'}
                        >
                          {show(t.total![c.key], c.kind, doc.currency)}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          ) : (
            <p className={s.muted}>{t.empty ?? 'Nothing to show.'}</p>
          )}
        </section>
      ))}
      {doc.notes.length ? (
        <ul className={s.notes}>
          {doc.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}
