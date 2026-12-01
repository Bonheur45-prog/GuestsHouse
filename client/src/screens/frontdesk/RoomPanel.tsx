import { ROOM_STATUS_LABEL, type BoardRoom, type PropertyView, type RoomStatus } from '../../contracts';
import { CalendarPlus, UserPlus } from '@phosphor-icons/react';
import { useState } from 'react';
import { Panel } from '../../components/Panel';
import { Picture } from '../../components/Picture';
import { useToast } from '../../components/Toast';
import { Badge, Banner, Button, Section, Segmented } from '../../components/ui';
import { write } from '../../lib/api';
import { useMe } from '../../lib/session';

/** A free room: give it to a guest, reserve it, or change its cleaning state. */
export function RoomPanel({
  r,
  property,
  onClose,
  onChanged,
  onCheckIn,
  onReserve,
}: {
  r: BoardRoom;
  property: PropertyView | null;
  onClose: () => void;
  onChanged: () => void;
  onCheckIn: () => void;
  onReserve: () => void;
}) {
  const me = useMe();
  const toast = useToast();
  const typePhoto = property?.roomTypes.find((x) => x.id === r.room.roomTypeId)?.photo ?? null;
  const [status, setStatus] = useState<RoomStatus>(r.room.status);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mayClean = me.can('housekeeping:update') && me.view.access?.modules.includes('housekeeping');
  const mayBlock = me.can('admin:properties') || me.can('frontdesk:discount');
  const options = (['clean', 'dirty', 'cleaning', 'inspected', 'out_of_order'] as RoomStatus[]).filter(
    (x) => (x === 'out_of_order' ? mayBlock : mayClean) || x === r.room.status,
  );
  return (
    <Panel
      title={`Room ${r.room.number}`}
      subtitle={[r.typeName, r.buildingName, r.wingName].filter(Boolean).join(', ')}
      onClose={onClose}
    >
      {r.room.photo || typePhoto ? (
        <Picture
          kind={r.room.photo ? 'room' : 'room-type'}
          id={r.room.photo ? r.room.id : r.room.roomTypeId}
          token={r.room.photo ?? typePhoto}
          alt={`Room ${r.room.number}`}
          style={{ width: '100%', aspectRatio: '16 / 9', borderRadius: 'var(--radius-md)' }}
        />
      ) : null}
      <div>
        <Badge tone={r.room.status === 'out_of_order' ? 'danger' : r.room.status === 'dirty' ? 'ochre' : 'leaf'}>
          {ROOM_STATUS_LABEL[r.room.status]}
        </Badge>
      </div>
      {r.room.notes ? <Banner>{r.room.notes}</Banner> : null}
      {r.room.status !== 'out_of_order' ? (
        <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
          {me.can('frontdesk:checkin') ? (
            <Button variant="primary" icon={<UserPlus size={20} />} onClick={onCheckIn}>
              Check a guest into this room
            </Button>
          ) : null}
          {me.can('frontdesk:reserve') ? (
            <Button icon={<CalendarPlus size={20} />} onClick={onReserve}>
              Reserve this room
            </Button>
          ) : null}
        </div>
      ) : null}
      {options.length > 1 ? (
        <Section title="Cleaning">
          <Segmented
            label="Room state"
            value={status}
            onChange={setStatus}
            options={options.map((x) => ({ value: x, label: ROOM_STATUS_LABEL[x] }))}
          />
          {error ? <Banner tone="error">{error}</Banner> : null}
          <Button
            busy={busy}
            disabled={status === r.room.status}
            onClick={async () => {
              setBusy(true);
              const res = await write(
                'room.housekeeping',
                `Room ${r.room.number}: ${ROOM_STATUS_LABEL[status]}`,
                'POST',
                `/api/housekeeping/rooms/${r.room.id}`,
                { status },
              );
              setBusy(false);
              if (!res.ok) return setError(res.error);
              toast(
                res.queued
                  ? 'Saved on this device. It will be sent when the connection returns.'
                  : `Room ${r.room.number}: ${ROOM_STATUS_LABEL[status]}`,
                res.queued ? 'queued' : 'ok',
              );
              onChanged();
              onClose();
            }}
          >
            Save room state
          </Button>
        </Section>
      ) : null}
    </Panel>
  );
}
