import {
  JOB_PRIORITIES,
  JOB_PRIORITY_LABEL,
  JOB_STATUS_LABEL,
  newId,
  OPEN_JOB_STATUSES,
  type JobsView,
  type JobView,
  type PropertyView,
} from '../../contracts';
import { Plus, Wrench } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { Panel } from '../../components/Panel';
import { Picture, PictureUpload } from '../../components/Picture';
import { useToast } from '../../components/Toast';
import {
  Badge,
  Banner,
  Button,
  Check,
  Empty,
  Segmented,
  SelectField,
  Spinner,
  TextArea,
  TextField,
} from '../../components/ui';
import { api, query } from '../../lib/api';
import { ago } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { useLinkParam } from '../../lib/useLinkParam';
import s from './Maintenance.module.css';

type Filter = 'open' | 'mine' | 'ended';
const TONE = { urgent: 'danger', normal: 'brand', low: 'neutral' } as const;

/** Repairs: report, give to someone, follow up until fixed. One screen, a panel per job. */
export default function MaintenanceScreen() {
  const me = useMe();
  const pid = me.propertyId;
  const res = useResource<JobsView>(pid ? `/api/maintenance${query({ propertyId: pid })}` : null);
  const properties = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const property = properties.data?.find((p) => p.id === pid) ?? null;
  const works = me.can('maintenance:work');
  const [filter, setFilter] = useState<Filter>(works && !me.can('maintenance:manage') ? 'mine' : 'open');
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(location.search).get('job'));
  const [reporting, setReporting] = useState(false);
  // ?new=problem (from the "+ New" menu) opens the report form.
  useLinkParam('new', (v) => v === 'problem' && me.can('maintenance:report') && setReporting(true));
  const jobs = useMemo(() => {
    const all = res.data?.jobs ?? [];
    if (filter === 'ended') return all.filter((j) => !OPEN_JOB_STATUSES.includes(j.status));
    const live = all.filter((j) => OPEN_JOB_STATUSES.includes(j.status));
    return filter === 'mine' ? live.filter((j) => j.assigneeId === me.view.user.id) : live;
  }, [res.data, filter, me.view.user.id]);
  const job = res.data?.jobs.find((j) => j.id === open) ?? null;
  const replace = (j: JobView) =>
    res.setData({ ...res.data!, jobs: [j, ...res.data!.jobs.filter((x) => x.id !== j.id)] });

  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1>Maintenance</h1>
        {me.can('maintenance:report') ? (
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setReporting(true)} disabled={me.offline}>
            Report a problem
          </Button>
        ) : null}
      </header>
      <Segmented<Filter>
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'open', label: 'To fix' },
          ...(works ? [{ value: 'mine' as const, label: 'Given to me' }] : []),
          { value: 'ended', label: 'Ended' },
        ]}
      />
      {me.offline ? <Banner tone="warn">Repairs need a connection. They will be here when it returns.</Banner> : null}
      {res.error ? <Banner tone="error">{res.error}</Banner> : null}
      {!res.data && !res.error ? <Spinner /> : null}
      {res.data && !jobs.length ? (
        <Empty title={filter === 'ended' ? 'Nothing ended yet' : 'Nothing to fix'}>
          {filter === 'ended' ? 'Fixed and cancelled jobs show here.' : 'Report anything broken and it shows here.'}
        </Empty>
      ) : null}
      <div className={s.cards}>
        {jobs.map((j) => (
          <button key={j.id} type="button" className={`${s.card} ${s[j.priority]}`} onClick={() => setOpen(j.id)}>
            {j.photo ? (
              <Picture kind="job" id={j.id} token={j.photo} alt="" className={s.thumb} />
            ) : (
              <span className={s.thumb}>
                <Wrench size={28} weight="duotone" aria-hidden />
              </span>
            )}
            <span className={s.cardBody}>
              <span className={s.where}>{j.roomNumber ? `Room ${j.roomNumber}` : j.place}</span>
              <strong>{j.title}</strong>
              <span className={s.meta}>
                <Badge tone={TONE[j.priority]}>{JOB_PRIORITY_LABEL[j.priority]}</Badge>
                <Badge tone={j.status === 'done' ? 'leaf' : j.status === 'waiting' ? 'ochre' : 'neutral'}>
                  {JOB_STATUS_LABEL[j.status]}
                </Badge>
                {j.holdsRoom && OPEN_JOB_STATUSES.includes(j.status) ? (
                  <Badge tone="danger">Room out of order</Badge>
                ) : null}
              </span>
              <span className={s.who}>
                {j.assigneeName ? `${j.assigneeName}, ` : 'Not given to anyone, '}reported {ago(j.createdAt)}
              </span>
            </span>
          </button>
        ))}
      </div>
      {reporting && pid ? (
        <ReportPanel
          property={property}
          onClose={() => setReporting(false)}
          onDone={(j) => {
            setReporting(false);
            res.setData({ ...res.data!, jobs: [j, ...(res.data?.jobs ?? [])] });
            setOpen(j.id);
          }}
        />
      ) : null}
      {job && res.data ? (
        <JobPanel job={job} workers={res.data.workers} onClose={() => setOpen(null)} onChanged={replace} />
      ) : null}
    </div>
  );
}

function ReportPanel({
  property,
  onClose,
  onDone,
}: {
  property: PropertyView | null;
  onClose: () => void;
  onDone: (j: JobView) => void;
}) {
  const me = useMe();
  const [f, setF] = useState({ roomId: '', place: '', title: '', details: '', priority: 'normal', holdRoom: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [id] = useState(newId);
  const mayHold = me.can('maintenance:manage') || me.can('admin:properties');
  const rooms = (property?.rooms ?? []).filter((r) => !r.archivedAt);
  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await api.post<JobView>('/api/maintenance', {
      id,
      propertyId: me.propertyId,
      ...(f.roomId ? { roomId: f.roomId } : { place: f.place.trim() || undefined }),
      title: f.title.trim(),
      details: f.details.trim() || undefined,
      priority: f.priority,
      holdRoom: Boolean(f.roomId) && f.holdRoom,
    });
    setBusy(false);
    if (!r.ok) return setError(r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error);
    onDone(r.data);
  };
  return (
    <Panel
      title="Report a problem"
      onClose={onClose}
      footer={
        <Button variant="primary" busy={busy} onClick={() => void save()} disabled={f.title.trim().length < 3}>
          Report
        </Button>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <SelectField
        label="Where"
        value={f.roomId}
        onChange={(e) => setF({ ...f, roomId: e.target.value })}
        options={[
          { value: '', label: 'Another place' },
          ...rooms.map((r) => ({ value: r.id, label: `Room ${r.number}` })),
        ]}
      />
      {!f.roomId ? (
        <TextField
          label="Place"
          placeholder="Kitchen, generator, garden…"
          value={f.place}
          onChange={(e) => setF({ ...f, place: e.target.value })}
        />
      ) : null}
      <TextField
        label="What is wrong"
        placeholder="Shower leaking"
        value={f.title}
        onChange={(e) => setF({ ...f, title: e.target.value })}
      />
      <TextArea
        label="More details (optional)"
        value={f.details}
        onChange={(e) => setF({ ...f, details: e.target.value })}
      />
      <Segmented
        label="How urgent"
        value={f.priority}
        onChange={(v) => setF({ ...f, priority: v })}
        options={JOB_PRIORITIES.map((p) => ({ value: p, label: JOB_PRIORITY_LABEL[p] }))}
      />
      {f.roomId && mayHold ? (
        <Check
          label="Take the room out of order until it is fixed"
          hint="Nobody can be put in the room. It comes back, to be cleaned, when the job ends."
          checked={f.holdRoom}
          onChange={(v) => setF({ ...f, holdRoom: v })}
        />
      ) : null}
      <p className={s.muted}>You can add a photo once the problem is reported.</p>
    </Panel>
  );
}

function JobPanel({
  job,
  workers,
  onClose,
  onChanged,
}: {
  job: JobView;
  workers: { id: string; name: string }[];
  onClose: () => void;
  onChanged: (j: JobView) => void;
}) {
  const me = useMe();
  const toast = useToast();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const manage = me.can('maintenance:manage');
  const mine = job.assigneeId === me.view.user.id && me.can('maintenance:work');
  const live = OPEN_JOB_STATUSES.includes(job.status);
  const send = async (body: object, done: string, key: string) => {
    setBusy(key);
    setError(null);
    const r = await api.patch<JobView>(`/api/maintenance/${job.id}`, body);
    setBusy(null);
    if (!r.ok) return setError(r.fields ? `${r.error} ${Object.values(r.fields).join(' ')}` : r.error);
    onChanged(r.data);
    toast(done);
    return null;
  };
  return (
    <Panel
      title={job.title}
      subtitle={job.roomNumber ? `Room ${job.roomNumber}` : (job.place ?? '')}
      onClose={onClose}
      wide
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className={s.meta}>
        <Badge tone={TONE[job.priority]}>{JOB_PRIORITY_LABEL[job.priority]}</Badge>
        <Badge tone={job.status === 'done' ? 'leaf' : 'neutral'}>{JOB_STATUS_LABEL[job.status]}</Badge>
        {job.holdsRoom && live ? <Badge tone="danger">Room out of order</Badge> : null}
      </div>
      {job.details ? <p>{job.details}</p> : null}
      {job.photo ? (
        <Picture kind="job" id={job.id} token={job.photo} alt="Photo of the problem" className={s.photo} />
      ) : null}
      {live && !me.offline ? (
        <PictureUpload
          kind="job"
          id={job.id}
          token={job.photo}
          label="photo of the problem"
          capture="environment"
          onChanged={(photo) => onChanged({ ...job, photo })}
        />
      ) : null}
      {live && manage ? (
        <div className={s.controls}>
          <SelectField
            label="Given to"
            value={job.assigneeId ?? ''}
            onChange={(e) => void send({ assigneeId: e.target.value || null }, 'Job given', 'assign')}
            options={[{ value: '', label: 'Nobody yet' }, ...workers.map((w) => ({ value: w.id, label: w.name }))]}
            hint={workers.length ? undefined : 'Give someone the Maintenance role to give them jobs.'}
          />
          <SelectField
            label="How urgent"
            value={job.priority}
            onChange={(e) => void send({ priority: e.target.value }, 'Priority changed', 'priority')}
            options={JOB_PRIORITIES.map((p) => ({ value: p, label: JOB_PRIORITY_LABEL[p] }))}
          />
          {job.roomId ? (
            <Check
              label="Room out of order until fixed"
              checked={job.holdsRoom}
              onChange={(v) => void send({ holdRoom: v }, v ? 'Room taken out of order' : 'Room given back', 'hold')}
            />
          ) : null}
        </div>
      ) : null}
      {live && (manage || mine) ? (
        <div className={s.actions}>
          {job.status !== 'in_progress' ? (
            <Button busy={busy === 'start'} onClick={() => void send({ status: 'in_progress' }, 'Started', 'start')}>
              Start fixing
            </Button>
          ) : null}
          {job.status !== 'waiting' ? (
            <Button
              busy={busy === 'wait'}
              onClick={() => void send({ status: 'waiting' }, 'Waiting for parts', 'wait')}
            >
              Waiting for parts
            </Button>
          ) : null}
          <Button
            variant="primary"
            busy={busy === 'done'}
            onClick={() => void send({ status: 'done' }, 'Marked as fixed', 'done')}
          >
            Mark as fixed
          </Button>
          {manage ? (
            <Button
              variant="danger"
              busy={busy === 'cancel'}
              onClick={() => void send({ status: 'cancelled' }, 'Job cancelled', 'cancel')}
            >
              Cancel job
            </Button>
          ) : null}
        </div>
      ) : null}
      <section>
        <h3 className={s.h3}>History</h3>
        <ol className={s.timeline}>
          {job.events.map((e) => (
            <li key={e.id}>
              <strong>{e.text}</strong>
              <span className={s.muted}>
                {e.userName}, {ago(e.createdAt)}
              </span>
            </li>
          ))}
        </ol>
      </section>
      {(manage || mine || live) && !me.offline ? (
        <form
          className={s.note}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!note.trim()) return;
            const r = await send({ note: note.trim() }, 'Note added', 'note');
            if (r === null) setNote('');
          }}
        >
          <TextArea label="Add a note" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" busy={busy === 'note'} disabled={!note.trim()}>
            Add note
          </Button>
        </form>
      ) : null}
    </Panel>
  );
}
