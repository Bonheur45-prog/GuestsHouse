import {
  AMENITY_LABEL,
  ROOM_STATUS_LABEL,
  STAY_STATUS_LABEL,
  type BoardView,
  type PropertyView,
  type StaySummary,
} from '../../contracts';
import { CalendarPlus, Key, UserPlus } from '@phosphor-icons/react';
import { useNavigate, useParams } from 'react-router-dom';
import { DataTable, Page, PageHeader, Skeleton } from '../../components/Page';
import { Picture } from '../../components/Picture';
import { Badge, Banner, Button, Empty, Section } from '../../components/ui';
import { query } from '../../lib/api';
import { dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { statusTone } from './ReservationsScreen';
import s from './Records.module.css';

/** One room on its own page (/rooms/:id): what it is, who is in it, and every stay it has had. */
export default function RoomScreen() {
  const { id = '' } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const properties = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const property = properties.data?.find((p) => p.rooms.some((r) => r.id === id)) ?? null;
  const room = property?.rooms.find((r) => r.id === id) ?? null;
  const type = property?.roomTypes.find((t) => t.id === room?.roomTypeId) ?? null;
  const building = property?.buildings.find((b) => b.id === room?.buildingId) ?? null;
  const board = useResource<BoardView>(property ? `/api/frontdesk/board${query({ propertyId: property.id })}` : null, {
    cacheKey: property ? `board:${property.id}` : undefined,
  });
  const stays = useResource<StaySummary[]>(
    property ? `/api/stays${query({ propertyId: property.id, status: 'all', roomId: id })}` : null,
  );
  const now = board.data?.rooms.find((r) => r.room.id === id) ?? null;
  const crumbs = [{ label: 'Front desk', to: '/frontdesk' }];

  if (properties.error && !properties.data)
    return (
      <Page>
        <PageHeader crumbs={crumbs} title="Room" />
        <Banner tone="error">{properties.error}</Banner>
      </Page>
    );
  if (!properties.data)
    return (
      <Page>
        <PageHeader crumbs={crumbs} title="Room" />
        <Skeleton lines={6} />
      </Page>
    );
  if (!room || !property)
    return (
      <Page>
        <PageHeader crumbs={crumbs} title="Room" />
        <Empty title="This room was not found">
          It may have been removed, or it belongs to a property you do not work at.
        </Empty>
      </Page>
    );

  const here = property.id === me.propertyId;
  const amenities = [...new Set([...(type?.amenities ?? []), ...room.amenities])];
  const live = now?.stay ?? now?.arriving ?? null;
  return (
    <Page>
      <PageHeader
        crumbs={crumbs}
        title={`Room ${room.number}`}
        meta={[
          type?.name,
          building?.name,
          room.floor !== null ? `Floor ${room.floor}` : null,
          here ? null : property.name,
        ]
          .filter(Boolean)
          .join(', ')}
        actions={
          <>
            {here ? (
              <Button icon={<Key size={20} />} onClick={() => navigate(`/frontdesk?room=${room.id}`)}>
                Open on the front desk
              </Button>
            ) : null}
            {here && !now?.stay && me.can('frontdesk:reserve') ? (
              <Button
                icon={<CalendarPlus size={20} />}
                onClick={() => navigate(`/frontdesk?new=booking&roomId=${room.id}`)}
              >
                Reserve
              </Button>
            ) : null}
            {here && !now?.stay && room.status !== 'out_of_order' && me.can('frontdesk:checkin') ? (
              <Button
                variant="primary"
                icon={<UserPlus size={20} />}
                onClick={() => navigate(`/frontdesk?new=walkin&roomId=${room.id}`)}
              >
                Check in here
              </Button>
            ) : null}
          </>
        }
      />
      <div className={s.facts}>
        <div className={s.fact}>
          <span className={s.factLabel}>Cleaning</span>
          <span className={s.factValue}>{ROOM_STATUS_LABEL[room.status]}</span>
        </div>
        <div className={s.fact}>
          <span className={s.factLabel}>Price a night</span>
          <span className={s.factValue}>{type ? money(type.nightlyRate, me.currency) : '—'}</span>
        </div>
        <div className={s.fact}>
          <span className={s.factLabel}>Sleeps</span>
          <span className={s.factValue}>{type?.maxGuests ?? '—'}</span>
        </div>
        <div className={s.fact}>
          <span className={s.factLabel}>Stays here</span>
          <span className={s.factValue}>{stays.data ? stays.data.length : '…'}</span>
        </div>
      </div>
      <div
        style={{ display: 'grid', gap: 'var(--space-6)', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}
      >
        <div className={s.photo}>
          <Picture
            kind={room.photo ? 'room' : 'room-type'}
            id={room.photo ? room.id : room.roomTypeId}
            token={room.photo ?? type?.photo ?? null}
            alt={`Room ${room.number}`}
            style={{ width: '100%', height: '100%' }}
          />
        </div>
        <div style={{ display: 'grid', gap: 'var(--space-4)', alignContent: 'start' }}>
          <Section title="Now">
            {live ? (
              <Button variant="ghost" onClick={() => navigate(`/stays/${live.id}`)}>
                {now?.stay
                  ? `${live.guestName}, in house until ${dayLabel(live.departure)}`
                  : `${live.guestName} arrives today`}
              </Button>
            ) : (
              <p style={{ color: 'var(--text-muted)' }}>
                {board.data ? 'Nobody is staying here tonight.' : 'Loading…'}
              </p>
            )}
          </Section>
          <Section title="What it offers">
            {amenities.length ? (
              <div className={s.chips}>
                {amenities.map((a) => (
                  <Badge key={a}>{AMENITY_LABEL[a]}</Badge>
                ))}
              </div>
            ) : (
              <p style={{ color: 'var(--text-muted)' }}>Nothing listed yet. Add it under Rooms and prices.</p>
            )}
          </Section>
          {room.notes ? (
            <Section title="Notes">
              <p>{room.notes}</p>
            </Section>
          ) : null}
        </div>
      </div>
      <Section title="Stays in this room">
        {stays.error && !stays.data ? <Banner tone="error">{stays.error}</Banner> : null}
        {!stays.data && !stays.error ? <Skeleton lines={4} height={32} /> : null}
        {stays.data && !stays.data.length ? <p style={{ color: 'var(--text-muted)' }}>No stays yet.</p> : null}
        {stays.data?.length ? (
          <DataTable
            label={`Stays in room ${room.number}`}
            rows={stays.data}
            rowKey={(r) => r.id}
            onOpen={(r) => navigate(`/stays/${r.id}`)}
            columns={[
              { key: 'guest', label: 'Guest', render: (r) => <span className={s.strong}>{r.guestName}</span> },
              { key: 'arrival', label: 'Arrives', render: (r) => dayLabel(r.arrival) },
              { key: 'departure', label: 'Leaves', render: (r) => dayLabel(r.departure), wideOnly: true },
              {
                key: 'status',
                label: 'Status',
                render: (r) => <Badge tone={statusTone(r.status)}>{STAY_STATUS_LABEL[r.status]}</Badge>,
              },
              { key: 'rate', label: 'A night', align: 'right', render: (r) => money(r.nightlyRate, me.currency) },
            ]}
          />
        ) : null}
      </Section>
    </Page>
  );
}
