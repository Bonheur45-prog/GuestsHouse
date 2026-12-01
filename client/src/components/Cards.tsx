import { ID_TYPE_LABEL, STAY_STATUS_LABEL, type GuestView, type StaySummary } from '@gh/contracts';
import { Crown, UserCircle } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { dayLabel, initials, money, nightsLabel } from '../lib/format';
import { useMe } from '../lib/session';
import { Picture } from './Picture';
import { Badge } from './ui';
import s from './Cards.module.css';

/** The guest as reception sees them: photo, name, ID, nationality, and their history in numbers. */
export function GuestIdCard({ guest, number, actions }: { guest: GuestView; number?: string; actions?: ReactNode }) {
  const me = useMe();
  return (
    <article
      className={`${s.idCard} ${guest.blocked ? s.blocked : ''}`}
      aria-label={`Guest card for ${guest.fullName}`}
    >
      <div className={s.idBand}>
        <img src="/brand/mark.svg" alt="" />
        <span>{guest.blocked ? 'Blocked guest' : (me.view.company?.name ?? 'Guest card')}</span>
        <span className={s.idBandRight}>{number ?? (guest.vip ? 'VIP' : 'Guest')}</span>
      </div>
      <div className={s.idBody}>
        <Picture
          kind="guest-photo"
          id={guest.id}
          token={guest.photo}
          alt={guest.fullName}
          className={s.portrait}
          fallback={<UserCircle size={48} weight="duotone" />}
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={s.idName}>{guest.fullName}</span>
            {guest.vip ? (
              <Badge tone="ochre">
                <Crown size={12} weight="fill" /> VIP
              </Badge>
            ) : null}
          </div>
          <dl className={s.facts}>
            <dt>{guest.idType ? ID_TYPE_LABEL[guest.idType] : 'ID'}</dt>
            <dd>{guest.idNumberHidden ? 'Hidden' : (guest.idNumber ?? 'Not given')}</dd>
            {guest.nationality ? (
              <>
                <dt>Nationality</dt>
                <dd>{guest.nationality}</dd>
              </>
            ) : null}
            <dt>Phone</dt>
            <dd>{guest.phone ?? 'Not given'}</dd>
            {guest.dateOfBirth ? (
              <>
                <dt>Born</dt>
                <dd>{dayLabel(guest.dateOfBirth, true)}</dd>
              </>
            ) : null}
          </dl>
          {guest.blocked && guest.blockedReason ? (
            <p style={{ color: 'var(--danger)', fontSize: 'var(--text-sm)', marginTop: 6 }}>{guest.blockedReason}</p>
          ) : null}
        </div>
      </div>
      {guest.stays !== undefined ? (
        <div className={s.idStats}>
          <Stat value={String(guest.stays ?? 0)} label={guest.stays === 1 ? 'stay' : 'stays'} />
          <Stat value={String(guest.nights ?? 0)} label={guest.nights === 1 ? 'night' : 'nights'} />
          <Stat value={money(guest.spent ?? 0, me.currency)} label="spent" />
          <Stat
            value={money(Math.max(0, guest.balance ?? 0), me.currency)}
            label="owes"
            owes={(guest.balance ?? 0) > 0}
          />
        </div>
      ) : null}
      {actions ? (
        <div style={{ padding: 'var(--space-3) var(--space-4)', borderTop: '1px solid var(--line)' }}>{actions}</div>
      ) : null}
    </article>
  );
}

function Stat({ value, label, owes }: { value: string; label: string; owes?: boolean }) {
  return (
    <div className={s.stat}>
      <span className={`${s.statValue} ${owes ? s.owes : ''}`}>{value}</span>
      <span className={s.statLabel}>{label}</span>
    </div>
  );
}

/** A stay at a glance: the room's picture and number, the guest, the dates and the money. */
export function StayCard({
  stay,
  roomPhoto,
  roomTypeId,
  onClick,
}: {
  stay: StaySummary;
  roomPhoto?: string | null;
  roomTypeId?: string;
  onClick?: () => void;
}) {
  const me = useMe();
  const nights = Math.max(1, Math.round((Date.parse(stay.departure) - Date.parse(stay.arrival)) / 86_400_000));
  const body = (
    <>
      <div className={s.hPhoto}>
        <Picture
          kind={roomTypeId && !roomPhoto ? 'room-type' : 'room'}
          id={roomTypeId && !roomPhoto ? roomTypeId : stay.roomId}
          token={roomPhoto ?? null}
          alt={`Room ${stay.roomNumber}`}
          style={{ width: '100%', height: '100%' }}
        />
        <span className={s.hRoom}>{stay.roomNumber}</span>
      </div>
      <div className={s.hBody}>
        <div className={s.hTop}>
          <GuestAvatar id={stay.guestId} token={stay.guestPhoto} name={stay.guestName} />
          <span className={s.hTitle}>{stay.guestName}</span>
          {stay.vip ? <Crown size={16} weight="fill" color="var(--ochre)" aria-label="VIP" /> : null}
        </div>
        <span className={s.hMeta}>
          {dayLabel(stay.arrival)} to {dayLabel(stay.departure)}, {nightsLabel(nights)}
        </span>
        <div className={s.hChips}>
          <Badge tone={stay.status === 'in_house' ? 'brand' : stay.status === 'reserved' ? 'ochre' : 'neutral'}>
            {STAY_STATUS_LABEL[stay.status]}
          </Badge>
          {stay.bookingName ? <Badge>{stay.bookingName}</Badge> : null}
          {stay.accountName ? <Badge tone="leaf">{stay.accountName}</Badge> : null}
          {stay.ratePlanName ? <Badge>{stay.ratePlanName}</Badge> : null}
        </div>
        <div className={s.hFoot}>
          <span className={s.hMeta}>{money(stay.nightlyRate, me.currency)} a night</span>
          {stay.balance > 0 ? (
            <strong style={{ color: 'var(--ochre-strong)' }}>Owes {money(stay.balance, me.currency)}</strong>
          ) : stay.balance < 0 ? (
            <span style={{ color: 'var(--leaf)' }}>Paid ahead</span>
          ) : null}
        </div>
      </div>
    </>
  );
  return onClick ? (
    <button
      type="button"
      className={s.hCard}
      onClick={onClick}
      aria-label={`${stay.guestName}, room ${stay.roomNumber}`}
    >
      {body}
    </button>
  ) : (
    <article className={s.hCard}>{body}</article>
  );
}

export function GuestAvatar({
  id,
  token,
  name,
  size = 28,
}: {
  id: string;
  token: string | null;
  name: string;
  size?: number;
}) {
  return (
    <Picture
      kind="guest-photo"
      id={id}
      token={token}
      alt={name}
      className={s.avatar}
      style={{ width: size, height: size, borderRadius: '50%', background: 'var(--brand-soft)', color: 'var(--brand)' }}
      fallback={<span>{initials(name)}</span>}
    />
  );
}
