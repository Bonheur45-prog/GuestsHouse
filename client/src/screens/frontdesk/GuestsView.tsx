import type { GuestView, StaySummary } from '../../contracts';
import { ArrowsOut, MagnifyingGlass } from '@phosphor-icons/react';
import { useNavigate } from 'react-router-dom';
import { DetailFrame } from '../../components/DetailFrame';
import { Skeleton, type Crumb } from '../../components/Page';
import { useEffect, useState } from 'react';
import { GuestIdCard, StayCard } from '../../components/Cards';
import { PictureUpload } from '../../components/Picture';
import { useToast } from '../../components/Toast';
import { Banner, Button, Check, Empty, Grid2, Section, Spinner, TextField } from '../../components/ui';
import { api, query } from '../../lib/api';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';

/** Every guest the business has had, as cards: find them by name or phone. */
export function GuestsView({
  onOpenStay,
  openGuest = null,
  onGuestClosed,
}: {
  onOpenStay: (id: string) => void;
  /** A guest to open at once, as from the search box. */
  openGuest?: string | null;
  onGuestClosed?: () => void;
}) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useResource<GuestView[]>(`/api/guests${query({ q: term })}`);
  const [open, setOpen] = useState<string | null>(openGuest);
  useEffect(() => {
    if (openGuest) setOpen(openGuest);
  }, [openGuest]);
  return (
    <div className="stack">
      <label style={{ position: 'relative', maxWidth: 420 }}>
        <MagnifyingGlass
          size={18}
          style={{ position: 'absolute', left: 12, top: 13, color: 'var(--text-muted)' }}
          aria-hidden
        />
        <span className="visually-hidden">Find a guest</span>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Name or phone"
          style={{
            width: '100%',
            minHeight: 'var(--control)',
            border: '1px solid var(--line-strong)',
            borderRadius: 'var(--radius-sm)',
            padding: '0 12px 0 40px',
            background: 'var(--surface)',
          }}
        />
      </label>
      {list.error ? <Banner tone="error">{list.error}</Banner> : null}
      {!list.data ? <Spinner /> : null}
      {list.data && !list.data.length ? (
        <Empty title={term ? 'No guest matches' : 'No guests yet'}>
          Guests appear here from their first check-in or reservation.
        </Empty>
      ) : null}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(340px, 100%), 1fr))',
          gap: 'var(--space-4)',
        }}
      >
        {list.data?.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setOpen(g.id)}
            style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
            aria-label={`Open ${g.fullName}`}
          >
            <GuestIdCard guest={g} />
          </button>
        ))}
      </div>
      {open ? (
        <GuestPanel
          guestId={open}
          onClose={() => {
            setOpen(null);
            onGuestClosed?.();
          }}
          onOpenStay={onOpenStay}
          onChanged={() => void list.reload()}
        />
      ) : null}
    </div>
  );
}

interface GuestDetail {
  guest: GuestView;
  stays: {
    id: string;
    arrival: string;
    departure: string;
    status: StaySummary['status'];
    roomNumber: string;
    propertyId: string;
    nightlyRate: number;
  }[];
}

/** One guest: their card, pictures, details, flags and every stay. */
export function GuestPanel({
  guestId,
  onClose,
  onOpenStay,
  onChanged,
  page,
}: {
  guestId: string;
  onClose: () => void;
  onOpenStay: (id: string) => void;
  onChanged?: () => void;
  /** Show as a full page (/guests/:id) instead of the side panel. */
  page?: { crumbs: Crumb[] } | null;
}) {
  const me = useMe();
  const navigate = useNavigate();
  const toast = useToast();
  const res = useResource<GuestDetail>(`/api/guests/${guestId}`);
  const [edit, setEdit] = useState<Partial<GuestView> | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const g = res.data?.guest;
  if (!g)
    return (
      <DetailFrame page={page} title="Guest" onClose={onClose}>
        {res.error ? <Banner tone="error">{res.error}</Banner> : <Skeleton lines={6} />}
      </DetailFrame>
    );
  const set = (patch: Partial<GuestView>) => res.setData({ ...res.data!, guest: { ...g, ...patch } });
  const stays = (
    <Section title="Stays">
      <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
        {res.data!.stays.map((s) => (
          <StayCard
            key={s.id}
            onClick={() => onOpenStay(s.id)}
            stay={{
              id: s.id,
              propertyId: s.propertyId,
              roomId: '',
              roomNumber: s.roomNumber,
              guestId: g.id,
              guestName: g.fullName,
              guestPhone: g.phone,
              status: s.status,
              arrival: s.arrival,
              departure: s.departure,
              adults: 1,
              children: 0,
              nightlyRate: s.nightlyRate,
              breakfastIncluded: false,
              source: 'other',
              balance: 0,
              checkedInAt: null,
              checkedOutAt: null,
              bookingId: null,
              bookingName: null,
              accountId: null,
              accountName: null,
              ratePlanId: null,
              ratePlanName: null,
              manualRate: false,
              guestPhoto: g.photo,
              vip: g.vip,
            }}
          />
        ))}
        {!res.data!.stays.length ? <p style={{ color: 'var(--text-muted)' }}>No stays yet.</p> : null}
      </div>
    </Section>
  );
  return (
    <DetailFrame
      page={page}
      title={g.fullName}
      subtitle={g.stays ? `${g.stays} stay${g.stays === 1 ? '' : 's'}` : 'New guest'}
      onClose={onClose}
      wide
      headerExtra={
        !page ? (
          <Button variant="ghost" iconOnly icon={<ArrowsOut size={20} />} onClick={() => navigate(`/guests/${g.id}`)}>
            Open as a page
          </Button>
        ) : undefined
      }
      aside={stays}
    >
      <GuestIdCard guest={g} />
      {me.can('frontdesk:guests', false) || me.canSomewhere('frontdesk:guests') ? (
        <Section title="Pictures">
          <PictureUpload
            kind="guest-photo"
            id={g.id}
            token={g.photo}
            label="portrait"
            capture="user"
            onChanged={(photo) => set({ photo })}
          />
          {me.canSomewhere('frontdesk:guest_id') ? (
            <PictureUpload
              kind="guest-id"
              id={g.id}
              token={g.idPhoto}
              label="ID document picture"
              capture="environment"
              onChanged={(idPhoto) => set({ idPhoto })}
            />
          ) : null}
        </Section>
      ) : null}
      {me.canSomewhere('frontdesk:guests') ? (
        <Section
          title="Details"
          action={
            !edit ? (
              <Button
                size="small"
                onClick={() =>
                  setEdit({
                    fullName: g.fullName,
                    phone: g.phone,
                    email: g.email,
                    nationality: g.nationality,
                    dateOfBirth: g.dateOfBirth,
                    address: g.address,
                    notes: g.notes,
                  })
                }
              >
                Edit
              </Button>
            ) : undefined
          }
        >
          {edit ? (
            <form
              style={{ display: 'grid', gap: 'var(--space-3)' }}
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const body = Object.fromEntries(Object.entries(edit).map(([k, v]) => [k, v ?? ''])) as Record<
                  string,
                  string
                >;
                if (!body.dateOfBirth) delete body.dateOfBirth;
                const r = await api.patch<GuestView>(`/api/guests/${g.id}`, body);
                setBusy(false);
                if (!r.ok) return toast(r.error, 'error');
                set(r.data);
                setEdit(null);
                toast('Guest saved');
                onChanged?.();
              }}
            >
              <TextField
                label="Full name"
                value={edit.fullName ?? ''}
                onChange={(e) => setEdit({ ...edit, fullName: e.target.value })}
              />
              <Grid2>
                <TextField
                  label="Phone"
                  value={edit.phone ?? ''}
                  onChange={(e) => setEdit({ ...edit, phone: e.target.value })}
                />
                <TextField
                  label="Email"
                  type="email"
                  value={edit.email ?? ''}
                  onChange={(e) => setEdit({ ...edit, email: e.target.value })}
                />
              </Grid2>
              <Grid2>
                <TextField
                  label="Nationality"
                  value={edit.nationality ?? ''}
                  onChange={(e) => setEdit({ ...edit, nationality: e.target.value })}
                />
                <TextField
                  label="Date of birth"
                  type="date"
                  value={edit.dateOfBirth ?? ''}
                  onChange={(e) => setEdit({ ...edit, dateOfBirth: e.target.value })}
                />
              </Grid2>
              <TextField
                label="Address"
                value={edit.address ?? ''}
                onChange={(e) => setEdit({ ...edit, address: e.target.value })}
              />
              <TextField
                label="Notes"
                hint="Preferences, allergies, how they like their room"
                value={edit.notes ?? ''}
                onChange={(e) => setEdit({ ...edit, notes: e.target.value })}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <Button onClick={() => setEdit(null)}>Back</Button>
                <Button type="submit" variant="primary" busy={busy}>
                  Save guest
                </Button>
              </div>
            </form>
          ) : (
            <p style={{ color: 'var(--text-muted)' }}>
              {[g.email, g.address, g.notes].filter(Boolean).join('. ') || 'No other details yet.'}
            </p>
          )}
        </Section>
      ) : null}
      <Section title="Standing">
        <Check
          label="VIP guest"
          hint="Shown on their room, bills and the calendar"
          checked={g.vip}
          disabled={!me.canSomewhere('frontdesk:guests')}
          onChange={async (vip) => {
            const r = await api.post<GuestView>(`/api/guests/${g.id}/flags`, { vip });
            if (!r.ok) return toast(r.error, 'error');
            set({ vip: r.data.vip });
          }}
        />
        {me.canSomewhere('frontdesk:discount') ? (
          g.blocked ? (
            <Button
              onClick={async () => {
                const r = await api.post<GuestView>(`/api/guests/${g.id}/flags`, { blocked: false });
                if (!r.ok) return toast(r.error, 'error');
                set({ blocked: false, blockedReason: null });
                toast('Block lifted');
              }}
            >
              Lift the block
            </Button>
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 200 }}>
                <TextField
                  label="Block this guest"
                  hint="They can not be booked or checked in again"
                  placeholder="Why"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
              <Button
                variant="danger"
                disabled={reason.trim().length < 3}
                onClick={async () => {
                  const r = await api.post<GuestView>(`/api/guests/${g.id}/flags`, {
                    blocked: true,
                    blockedReason: reason.trim(),
                  });
                  if (!r.ok) return toast(r.error, 'error');
                  set({ blocked: true, blockedReason: reason.trim() });
                  setReason('');
                  toast('Guest blocked');
                }}
              >
                Block
              </Button>
            </div>
          )
        ) : null}
      </Section>
    </DetailFrame>
  );
}
