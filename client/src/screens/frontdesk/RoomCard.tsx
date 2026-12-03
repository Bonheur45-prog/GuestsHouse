import { AMENITY_LABEL, ROOM_STATUS_LABEL, type BoardRoom } from '../../contracts';
import { SignIn, SignOut, User, Users } from '@phosphor-icons/react';
import { Picture } from '../../components/Picture';
import { Badge, Button } from '../../components/ui';
import { dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import s from './RoomCard.module.css';

export type RoomState = 'in' | 'leaving' | 'arriving' | 'ooo' | 'dirty' | 'free';

const STATE_LABEL: Record<RoomState, string> = {
  free: 'Available',
  in: 'Occupied',
  arriving: 'Arriving today',
  leaving: 'Leaving today',
  dirty: 'To clean',
  ooo: 'Out of order',
};

const SHOWN_AMENITIES = 4;

/**
 * One room as a card (the layout the owner asked for): its picture, where it stands, the
 * price a night, what it offers, who is in it, and the next thing to do with one tap.
 */
export function RoomCard({
  r,
  state,
  pending,
  onOpen,
  onCheckIn,
  onReserve,
}: {
  r: BoardRoom;
  state: RoomState;
  pending: boolean;
  onOpen: () => void;
  onCheckIn: () => void;
  onReserve: () => void;
}) {
  const me = useMe();
  const stay = r.stay ?? r.arriving;
  const owes = r.stay?.balance ?? 0;
  const place = [r.typeName, r.buildingName, r.wingName, r.room.floor !== null ? `Floor ${r.room.floor}` : null]
    .filter(Boolean)
    .join(' · ');
  const more = r.amenities.length - SHOWN_AMENITIES;
  const photo = r.room.photo
    ? { kind: 'room' as const, id: r.room.id, token: r.room.photo }
    : r.typePhoto
      ? { kind: 'room-type' as const, id: r.room.roomTypeId, token: r.typePhoto }
      : null;
  const placeholder = (
    <span className={s.placeholder}>
      <strong>{r.room.number}</strong>
      <span>{r.typeName}</span>
    </span>
  );

  return (
    <article className={s.card} aria-label={`Room ${r.room.number}, ${STATE_LABEL[state]}`}>
      <button type="button" className={s.media} onClick={onOpen} aria-label={`Open room ${r.room.number}`}>
        {photo ? (
          <Picture
            kind={photo.kind}
            id={photo.id}
            token={photo.token}
            alt=""
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            fallback={placeholder}
          />
        ) : (
          placeholder
        )}
        <span className={s.status} data-state={state}>
          {STATE_LABEL[state]}
        </span>
        {pending ? (
          <span className={s.waiting}>
            <Badge tone="ochre">Saved on this device</Badge>
          </span>
        ) : null}
      </button>

      <div className={s.body}>
        <div className={s.title}>
          <h3>Room {r.room.number}</h3>
          <span className={s.price}>
            {money(r.typeRate, me.currency)} <small>/ night</small>
          </span>
        </div>
        <p className={s.sub}>{place}</p>

        {r.amenities.length ? (
          <div className={s.chips} aria-label="What the room offers">
            {r.amenities.slice(0, SHOWN_AMENITIES).map((a) => (
              <span key={a} className={s.chip}>
                {AMENITY_LABEL[a]}
              </span>
            ))}
            {more > 0 ? (
              <span
                className={s.chip}
                title={r.amenities
                  .slice(SHOWN_AMENITIES)
                  .map((a) => AMENITY_LABEL[a])
                  .join(', ')}
              >
                +{more} more
              </span>
            ) : null}
          </div>
        ) : null}

        <div className={s.who}>
          {stay ? (
            <>
              <User size={18} aria-hidden />
              <span>
                <strong>{stay.guestName}</strong>
                {state === 'arriving'
                  ? ', arriving today'
                  : state === 'leaving'
                    ? ', leaving today'
                    : `, until ${dayLabel(stay.departure)}`}
              </span>
              {owes > 0 ? <div className={s.owes}>Owes {money(owes, me.currency)}</div> : null}
            </>
          ) : (
            <>
              <Users size={18} aria-hidden />
              <span>
                {state === 'ooo'
                  ? 'Cannot be sold until it is fixed'
                  : state === 'dirty'
                    ? `${ROOM_STATUS_LABEL[r.room.status]}: free once cleaned`
                    : `Free tonight, up to ${r.maxGuests} ${r.maxGuests === 1 ? 'guest' : 'guests'}`}
              </span>
            </>
          )}
        </div>
      </div>

      <div className={s.actions}>
        {state === 'free' || state === 'dirty' ? (
          <>
            {me.can('frontdesk:checkin') ? (
              <Button variant="primary" size="small" icon={<SignIn size={18} />} onClick={onCheckIn}>
                Check in
              </Button>
            ) : null}
            {me.can('frontdesk:reserve') ? (
              <Button size="small" onClick={onReserve}>
                Book
              </Button>
            ) : null}
            {!me.can('frontdesk:checkin') && !me.can('frontdesk:reserve') ? (
              <Button size="small" onClick={onOpen}>
                Open
              </Button>
            ) : null}
          </>
        ) : state === 'arriving' ? (
          <Button variant="primary" size="small" icon={<SignIn size={18} />} onClick={onOpen}>
            Check in {r.arriving?.guestName.split(' ')[0]}
          </Button>
        ) : state === 'leaving' ? (
          <Button variant="primary" size="small" icon={<SignOut size={18} />} onClick={onOpen}>
            Check out
          </Button>
        ) : state === 'in' ? (
          <Button size="small" onClick={onOpen}>
            Open the bill
          </Button>
        ) : (
          <Button size="small" onClick={onOpen}>
            Open
          </Button>
        )}
      </div>
    </article>
  );
}
