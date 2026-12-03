import { STAY_SOURCE_LABEL, STAY_STATUS_LABEL, type StaySummary } from '../../contracts';
import { CalendarPlus, MagnifyingGlass } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DataTable, FilterBar, Page, PageHeader, Skeleton, type Column } from '../../components/Page';
import { Badge, Banner, Button, Empty, Segmented } from '../../components/ui';
import { query } from '../../lib/api';
import { dayLabel, money, nightsLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import s from './Records.module.css';

type Show = 'reserved' | 'in_house' | 'checked_out' | 'all';

const nights = (a: string, b: string) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000));

export function statusTone(status: StaySummary['status']) {
  return status === 'in_house' ? 'brand' : status === 'reserved' ? 'ochre' : 'neutral';
}

/**
 * RESERVATIONS: every stay at the property as a list, coming, in house or gone, with search.
 * The board shows today; this shows everything, and each row opens the stay's own page.
 */
export default function ReservationsScreen() {
  const me = useMe();
  const navigate = useNavigate();
  const [show, setShow] = useState<Show>('reserved');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const pid = me.propertyId;
  const list = useResource<StaySummary[]>(
    pid ? `/api/stays${query({ propertyId: pid, status: show, q: term || undefined })}` : null,
    { cacheKey: `stays:${pid}:${show}:${term}` },
  );
  const rows = list.data ?? [];
  const columns: Column<StaySummary>[] = [
    {
      key: 'guest',
      label: 'Guest',
      render: (r) => (
        <span className={s.strong}>
          {r.guestName}
          {r.vip ? ' (VIP)' : ''}
        </span>
      ),
    },
    { key: 'room', label: 'Room', render: (r) => r.roomNumber },
    { key: 'arrival', label: 'Arrives', render: (r) => dayLabel(r.arrival) },
    { key: 'departure', label: 'Leaves', render: (r) => dayLabel(r.departure), wideOnly: true },
    { key: 'nights', label: 'Nights', render: (r) => nightsLabel(nights(r.arrival, r.departure)), wideOnly: true },
    { key: 'source', label: 'Came through', render: (r) => STAY_SOURCE_LABEL[r.source], wideOnly: true },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <Badge tone={statusTone(r.status)}>{STAY_STATUS_LABEL[r.status]}</Badge>,
    },
    {
      key: 'balance',
      label: 'Owes',
      align: 'right',
      render: (r) => (r.balance > 0 ? <span className={s.owes}>{money(r.balance, me.currency)}</span> : '—'),
    },
  ];
  return (
    <Page>
      <PageHeader
        crumbs={[{ label: 'Front desk', to: '/frontdesk' }]}
        title="Reservations"
        meta={me.property?.name}
        actions={
          me.can('frontdesk:reserve') ? (
            <Button
              variant="primary"
              icon={<CalendarPlus size={20} />}
              onClick={() => navigate('/frontdesk?new=booking')}
            >
              New reservation
            </Button>
          ) : null
        }
      />
      <FilterBar count={list.data ? `${rows.length}${rows.length === 200 ? '+' : ''} shown` : undefined}>
        <label className={s.search}>
          <MagnifyingGlass size={18} aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Guest name or phone"
            aria-label="Search reservations"
          />
        </label>
        <Segmented<Show>
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: 'reserved', label: 'Coming' },
            { value: 'in_house', label: 'In house' },
            { value: 'checked_out', label: 'Left' },
            { value: 'all', label: 'All' },
          ]}
        />
      </FilterBar>
      {list.error && !list.data ? <Banner tone="error">{list.error}</Banner> : null}
      {!list.data && !list.error ? <Skeleton lines={8} height={36} /> : null}
      {list.data && !rows.length ? (
        <Empty
          title={
            term ? `No stays match "${term}"` : show === 'reserved' ? 'No reservations coming' : 'Nothing here yet'
          }
          action={
            show === 'reserved' && !term && me.can('frontdesk:reserve') ? (
              <Link to="/frontdesk?new=booking">Make the first reservation</Link>
            ) : undefined
          }
        >
          {term ? 'Try part of the name, or the last digits of the phone number.' : undefined}
        </Empty>
      ) : null}
      {rows.length ? (
        <DataTable
          label="Reservations"
          rows={rows}
          columns={columns}
          rowKey={(r) => r.id}
          onOpen={(r) => navigate(`/stays/${r.id}`)}
        />
      ) : null}
    </Page>
  );
}
