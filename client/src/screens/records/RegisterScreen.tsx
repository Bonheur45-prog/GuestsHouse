import { addDays, ID_TYPE_LABEL, zonedNow, type GuestRegisterView } from '../../contracts';
import { Printer } from '@phosphor-icons/react';
import { useState } from 'react';
import { DataTable, FilterBar, Page, PageHeader, Skeleton } from '../../components/Page';
import { Banner, Button, Empty, TextField } from '../../components/ui';
import { query } from '../../lib/api';
import { dateTimeLabel, dayLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import s from './Records.module.css';

type Row = GuestRegisterView['rows'][number];

/**
 * THE GUEST REGISTER: every guest who stayed in a period, in the order they arrived, with
 * their nationality and ID, ready to print for the authorities. ID numbers show only to
 * people allowed to see them.
 */
export default function RegisterScreen() {
  const me = useMe();
  const today = zonedNow(me.view.company?.timezone ?? 'Africa/Kigali').day;
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const pid = me.propertyId;
  const reg = useResource<GuestRegisterView>(
    pid && from && to && from <= to ? `/api/reports/guest-register${query({ propertyId: pid, from, to })}` : null,
  );
  const r = reg.data;
  return (
    <Page wide>
      <PageHeader
        crumbs={[{ label: 'Front desk', to: '/frontdesk' }]}
        title="Guest register"
        meta={r ? `${r.propertyName}${r.propertyAddress ? `, ${r.propertyAddress}` : ''}` : me.property?.name}
        actions={
          <span className={s.noPrint}>
            <Button icon={<Printer size={20} />} disabled={!r?.rows.length} onClick={() => window.print()}>
              Print
            </Button>
          </span>
        }
      />
      <div className={s.noPrint}>
        <FilterBar count={r ? `${r.rows.length} guest${r.rows.length === 1 ? '' : 's'}` : undefined}>
          <TextField label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <TextField label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </FilterBar>
      </div>
      <p className={s.printOnly}>
        Guests who stayed from {dayLabel(from, true)} to {dayLabel(to, true)}. Printed{' '}
        {dateTimeLabel(new Date().toISOString())}.
      </p>
      {from > to ? <Banner tone="warn">The first day must be on or before the last.</Banner> : null}
      {reg.error && !r ? <Banner tone="error">{reg.error}</Banner> : null}
      {!r && !reg.error && from <= to ? <Skeleton lines={8} height={36} /> : null}
      {r && !r.showsIdNumbers ? (
        <Banner tone="info">
          ID numbers are hidden: your role may not see them. Someone at the front desk can print them.
        </Banner>
      ) : null}
      {r && !r.rows.length ? (
        <Empty title="No guests in these days">Only guests who checked in appear here.</Empty>
      ) : null}
      {r?.rows.length ? (
        <DataTable<Row>
          label="Guest register"
          rows={r.rows}
          rowKey={(x) => x.stayId}
          columns={[
            { key: 'n', label: 'No.', render: (x) => r.rows.indexOf(x) + 1 },
            { key: 'name', label: 'Guest', render: (x) => <span className={s.strong}>{x.fullName}</span> },
            { key: 'nat', label: 'Nationality', render: (x) => x.nationality ?? '—' },
            {
              key: 'id',
              label: 'ID document',
              render: (x) =>
                x.idType || x.idGiven
                  ? `${x.idType ? ID_TYPE_LABEL[x.idType] : 'ID'}${x.idNumber ? ` ${x.idNumber}` : x.idGiven ? ' (hidden)' : ''}`
                  : 'Not given',
            },
            { key: 'room', label: 'Room', render: (x) => x.room },
            { key: 'in', label: 'Arrived', render: (x) => dateTimeLabel(x.checkedInAt) },
            {
              key: 'out',
              label: 'Left',
              render: (x) => (x.checkedOutAt ? dateTimeLabel(x.checkedOutAt) : `Due ${dayLabel(x.departure)}`),
            },
            { key: 'g', label: 'Guests', align: 'right', render: (x) => x.guests },
            { key: 'phone', label: 'Phone', render: (x) => x.phone ?? '—', wideOnly: true },
          ]}
        />
      ) : null}
    </Page>
  );
}
