import { ROOM_STATUS_LABEL, type RoomStatus } from '@gh/contracts';
import { useState } from 'react';
import { useToast } from '../../components/Toast';
import { Badge, Banner, Button, Empty, Spinner } from '../../components/ui';
import { query, write } from '../../lib/api';
import { ago } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';

interface HkRoom {
  roomId: string;
  number: string;
  buildingName: string;
  status: RoomStatus;
  occupied: boolean;
  departingToday: boolean;
  lastChange: { at: string; byName: string | null; note: string | null } | null;
}

const GROUPS: { title: string; statuses: RoomStatus[]; empty: string }[] = [
  { title: 'To clean', statuses: ['dirty'], empty: 'Nothing waiting. Rooms appear here when guests leave.' },
  { title: 'Being cleaned', statuses: ['cleaning'], empty: 'Nobody is cleaning a room right now.' },
  { title: 'Ready', statuses: ['clean', 'inspected'], empty: 'No rooms are ready yet.' },
  { title: 'Out of order', statuses: ['out_of_order'], empty: '' },
];

/** HOUSEKEEPING: which rooms to clean, in order, with one tap per step. */
export default function HousekeepingScreen() {
  const me = useMe();
  const toast = useToast();
  const list = useResource<HkRoom[]>(
    me.propertyId ? `/api/housekeeping${query({ propertyId: me.propertyId })}` : null,
    { cacheKey: `hk:${me.propertyId}` },
  );
  const [busy, setBusy] = useState<string | null>(null);
  const may = me.can('housekeeping:update');

  async function set(room: HkRoom, status: RoomStatus) {
    setBusy(room.roomId);
    const res = await write(
      'room.housekeeping',
      `Room ${room.number}: ${ROOM_STATUS_LABEL[status]}`,
      'POST',
      `/api/housekeeping/rooms/${room.roomId}`,
      { status },
    );
    setBusy(null);
    if (!res.ok) return toast(res.error, 'error');
    toast(
      res.queued
        ? 'Saved on this device. It will be sent when the connection returns.'
        : `Room ${room.number}: ${ROOM_STATUS_LABEL[status]}`,
      res.queued ? 'queued' : 'ok',
    );
    list.setData((rooms) => rooms?.map((r) => (r.roomId === room.roomId ? { ...r, status } : r)) ?? null);
  }

  return (
    <div
      style={{
        padding: 'var(--space-6) var(--space-5) var(--space-10)',
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr)',
        gap: 'var(--space-6)',
        maxWidth: 960,
      }}
    >
      <h1 style={{ fontSize: 'var(--text-2xl)' }}>Housekeeping</h1>
      {list.staleSince ? (
        <Banner tone="warn">No connection: showing rooms as they were {ago(list.staleSince)}.</Banner>
      ) : null}
      {list.error ? <Banner tone="error">{list.error}</Banner> : null}
      {!list.data ? <Spinner /> : null}
      {list.data && !list.data.length ? <Empty title="No rooms yet">Rooms added in Settings appear here.</Empty> : null}
      {list.data?.length
        ? GROUPS.map((g) => {
            const rooms = list.data!.filter((r) => g.statuses.includes(r.status));
            if (!rooms.length && !g.empty) return null;
            return (
              <section key={g.title} style={{ display: 'grid', gap: 'var(--space-3)' }}>
                <h2 style={{ fontSize: 'var(--text-lg)' }}>
                  {g.title} <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>{rooms.length}</span>
                </h2>
                {!rooms.length ? <p style={{ color: 'var(--text-muted)' }}>{g.empty}</p> : null}
                <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
                  {rooms.map((r) => (
                    <div
                      key={r.roomId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 'var(--space-4)',
                        padding: 'var(--space-3) var(--space-4)',
                        background: 'var(--surface)',
                        border: '1px solid var(--line)',
                        borderRadius: 'var(--radius-md)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontWeight: 700,
                          fontSize: 'var(--text-2xl)',
                          minWidth: 72,
                        }}
                      >
                        {r.number}
                      </span>
                      <span style={{ flex: 1, minWidth: 140 }}>
                        <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <Badge
                            tone={
                              r.status === 'dirty'
                                ? 'ochre'
                                : r.status === 'out_of_order'
                                  ? 'danger'
                                  : r.status === 'cleaning'
                                    ? 'brand'
                                    : 'leaf'
                            }
                          >
                            {ROOM_STATUS_LABEL[r.status]}
                          </Badge>
                          {r.occupied ? (
                            <Badge>{r.departingToday ? 'Guest leaving today' : 'Guest staying'}</Badge>
                          ) : (
                            <Badge>Empty</Badge>
                          )}
                        </span>
                        <span
                          style={{
                            display: 'block',
                            fontSize: 'var(--text-xs)',
                            color: 'var(--text-muted)',
                            marginTop: 4,
                          }}
                        >
                          {r.buildingName}
                          {r.lastChange
                            ? `, changed ${ago(r.lastChange.at)}${r.lastChange.byName ? ` by ${r.lastChange.byName}` : ''}`
                            : ''}
                        </span>
                      </span>
                      {may && r.status === 'dirty' ? (
                        <Button busy={busy === r.roomId} onClick={() => void set(r, 'cleaning')}>
                          Start cleaning
                        </Button>
                      ) : null}
                      {may && (r.status === 'dirty' || r.status === 'cleaning') ? (
                        <Button variant="primary" busy={busy === r.roomId} onClick={() => void set(r, 'clean')}>
                          Clean
                        </Button>
                      ) : null}
                      {may && r.status === 'clean' && me.can('admin:properties') ? (
                        <Button variant="ghost" busy={busy === r.roomId} onClick={() => void set(r, 'inspected')}>
                          Mark inspected
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            );
          })
        : null}
    </div>
  );
}
