import { addDays, type CalendarStay, type CalendarView as Cal, type StayDetail } from '../../contracts';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Dialog } from '../../components/Panel';
import { Skeleton } from '../../components/Page';
import { useToast } from '../../components/Toast';
import { Banner, Button, Segmented, TextField } from '../../components/ui';
import { api, query } from '../../lib/api';
import { dayLabel, nightsLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import s from './Calendar.module.css';

/** Sizes of the grid: compact on a computer, roomier for fingers on a phone or tablet. */
const COMPACT = { row: 36, head: 54, roomCol: 96, bar: 26 };
const TOUCH = { row: 52, head: 68, roomCol: 120, bar: 34 };
const desktop = () =>
  typeof window !== 'undefined' && window.matchMedia('(pointer: fine) and (min-width: 901px)').matches;

type Drag = {
  stay: CalendarStay;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  dx: number;
  dy: number;
};

type Pending = { stay: CalendarStay; roomId: string; arrival: string; departure: string };

/**
 * THE RESERVATION CALENDAR. Rooms down the side, days across. Drag a bar to another room
 * or other days, drag its right edge to change the leaving day, tap an empty night to
 * book it. Every change is confirmed first and checked by the server.
 */
export function CalendarView({
  onOpenStay,
  onBook,
  version = 0,
}: {
  onOpenStay: (id: string) => void;
  onBook: (roomId: string, arrival: string) => void;
  /** Goes up when a stay changed elsewhere (in the side panel), so the bars are read again. */
  version?: number;
}) {
  const me = useMe();
  const toast = useToast();
  const size = desktop() ? COMPACT : TOUCH;
  const ROW = size.row;
  const HEAD = size.head;
  const [span, setSpan] = useState<'7' | '14' | '30'>(window.innerWidth < 700 ? '7' : '14');
  const [from, setFrom] = useState<string | null>(null);
  const cal = useResource<Cal>(
    me.propertyId ? `/api/frontdesk/calendar${query({ propertyId: me.propertyId, from, days: span })}` : null,
    { cacheKey: `cal:${me.propertyId}:${span}` },
  );
  const reload = cal.reload;
  useEffect(() => {
    if (version) void reload();
  }, [version, reload]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const days = Number(span);
  // Columns share the width there is (no empty space on a wide screen), never thinner than a thumb.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [cal.data]);
  const minW = days > 14 ? 44 : window.innerWidth < 700 ? 48 : 56;
  const colW = Math.max(minW, Math.min(140, Math.floor((width - size.roomCol - 1) / days) || minW));
  const c = cal.data;
  const start = c?.from ?? from ?? '';
  const dayList = useMemo(
    () => (start ? Array.from({ length: days }, (_, i) => addDays(start, i)) : []),
    [start, days],
  );
  const rowOf = useMemo(() => new Map((c?.rooms ?? []).map((r, i) => [r.id, i])), [c]);
  // Rooms still free each night: rooms that can be sold, less the stays holding that night.
  const freeOn = useMemo(() => {
    const out = new Map<string, number>();
    if (!c) return out;
    const sellable = c.rooms.filter((r) => r.status !== 'out_of_order').length;
    for (const d of dayList) {
      const held = c.stays.filter(
        (st) => st.arrival <= d && d < st.departure && (st.status === 'reserved' || st.status === 'in_house'),
      ).length;
      out.set(d, Math.max(0, sellable - held));
    }
    return out;
  }, [c, dayList]);

  const offset = (day: string) =>
    Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);

  function beginDrag(e: ReactPointerEvent, stay: CalendarStay, mode: 'move' | 'resize') {
    if (stay.status === 'checked_out') return;
    if (!me.can('frontdesk:reserve') && !me.can('frontdesk:checkin')) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ stay, mode, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0 });
  }

  function endDrag() {
    if (!drag || !c) return setDrag(null);
    const dDays = Math.round(drag.dx / colW);
    const dRows = drag.mode === 'move' ? Math.round(drag.dy / ROW) : 0;
    const st = drag.stay;
    setDrag(null);
    if (Math.abs(drag.dx) < 6 && Math.abs(drag.dy) < 6) return onOpenStay(st.id);
    const rowIndex = Math.min(Math.max((rowOf.get(st.roomId) ?? 0) + dRows, 0), c.rooms.length - 1);
    const roomId = c.rooms[rowIndex]!.id;
    let arrival = st.arrival;
    let departure = st.departure;
    if (drag.mode === 'resize') departure = addDays(st.departure, dDays);
    else if (st.status === 'in_house') {
      // A guest already in the house keeps their arrival: only the room can change by dragging.
    } else {
      arrival = addDays(st.arrival, dDays);
      departure = addDays(st.departure, dDays);
    }
    if (departure <= arrival) departure = addDays(arrival, 1);
    if (roomId === st.roomId && arrival === st.arrival && departure === st.departure) return;
    setReason('');
    setPending({ stay: st, roomId, arrival, departure });
  }

  async function commit() {
    if (!pending) return;
    setBusy(true);
    const res = await api.post<StayDetail>(`/api/stays/${pending.stay.id}/reschedule`, {
      roomId: pending.roomId,
      arrival: pending.arrival,
      departure: pending.departure,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'error');
    toast(
      `${res.data.guestName}: room ${res.data.roomNumber}, ${dayLabel(res.data.arrival)} to ${dayLabel(res.data.departure)}`,
    );
    setPending(null);
    void cal.reload();
  }

  if (!c) return cal.error ? <Banner tone="error">{cal.error}</Banner> : <Skeleton lines={8} height={40} />;
  const pendingRoom = pending ? c.rooms.find((r) => r.id === pending.roomId) : null;

  return (
    <div className={s.wrap}>
      <div className={s.controls}>
        <Button iconOnly icon={<CaretLeft size={18} />} onClick={() => setFrom(addDays(start, -days))}>
          Earlier
        </Button>
        <Button size="small" onClick={() => setFrom(null)}>
          Today
        </Button>
        <Button iconOnly icon={<CaretRight size={18} />} onClick={() => setFrom(addDays(start, days))}>
          Later
        </Button>
        <span className={s.range}>
          {dayLabel(start)} to {dayLabel(c.to)}
        </span>
        <Segmented<'7' | '14' | '30'>
          label="Days shown"
          value={span}
          onChange={setSpan}
          options={[
            { value: '7', label: 'Week' },
            { value: '14', label: '2 weeks' },
            { value: '30', label: 'Month' },
          ]}
        />
      </div>
      {cal.staleSince ? (
        <Banner tone="warn">No connection: the calendar as it was last seen. Changes need a connection.</Banner>
      ) : null}
      <div className={s.scroller} ref={scroller}>
        <div
          className={s.grid}
          style={{
            gridTemplateColumns: `${size.roomCol}px repeat(${days}, ${colW}px)`,
            gridTemplateRows: `${HEAD}px`,
            gridAutoRows: `${ROW}px`,
          }}
        >
          <div className={s.corner}>Room</div>
          {dayList.map((d) => {
            const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
            return (
              <div
                key={d}
                className={`${s.dayHead} ${wd === 5 || wd === 6 ? s.weekend : ''} ${d === c.today ? s.today : ''}`}
              >
                <span>{dayLabel(d).split(' ')[0]}</span>
                <strong>{Number(d.slice(8))}</strong>
                <span className={freeOn.get(d) ? s.free : s.full}>
                  {freeOn.get(d) ? `${freeOn.get(d)} free` : 'Full'}
                </span>
              </div>
            );
          })}
          {c.rooms.map((r) => (
            <div key={r.id} style={{ display: 'contents' }}>
              <div className={s.roomHead}>
                <span className={s.roomNumber}>{r.number}</span>
                <span className={s.roomType}>{r.typeName}</span>
              </div>
              {dayList.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`${s.cell} ${r.status === 'out_of_order' ? s.cellOoo : ''}`}
                  aria-label={`Room ${r.number}, night of ${dayLabel(d)}: book`}
                  disabled={r.status === 'out_of_order' || d < c.today || !me.can('frontdesk:reserve')}
                  onClick={() => onBook(r.id, d)}
                />
              ))}
            </div>
          ))}
          {c.stays.map((st) => {
            const row = rowOf.get(st.roomId);
            if (row === undefined) return null;
            const a = Math.max(offset(st.arrival), -0.5);
            const b = Math.min(offset(st.departure), days + 0.5);
            const isDrag = drag?.stay.id === st.id;
            const left =
              size.roomCol +
              (a + 0.5) * colW +
              (isDrag && drag.mode === 'move' && st.status !== 'in_house' ? drag.dx : 0);
            const width = Math.max(colW * 0.6, (b - a) * colW - 4 + (isDrag && drag.mode === 'resize' ? drag.dx : 0));
            const top = HEAD + row * ROW + (ROW - size.bar) / 2 + (isDrag && drag.mode === 'move' ? drag.dy : 0);
            return (
              <div
                key={st.id}
                role="button"
                tabIndex={0}
                className={`${s.bar} ${s[`bar_${st.status}`] ?? ''} ${st.balance > 0 ? s.barOwes : ''} ${isDrag ? s.dragging : ''}`}
                style={{ left, top, width, height: size.bar }}
                aria-label={`${st.guestName}, ${dayLabel(st.arrival)} to ${dayLabel(st.departure)}. Drag to move, or press Enter to open.`}
                onKeyDown={(e) => e.key === 'Enter' && onOpenStay(st.id)}
                onPointerDown={(e) => beginDrag(e, st, 'move')}
                onPointerMove={(e) =>
                  drag?.stay.id === st.id &&
                  setDrag({ ...drag, dx: e.clientX - drag.startX, dy: e.clientY - drag.startY })
                }
                onPointerUp={endDrag}
                onPointerCancel={() => setDrag(null)}
              >
                {st.bookingId ? <span className={s.group} aria-hidden /> : null}
                <span className={s.barName}>
                  {st.vip ? '★ ' : ''}
                  {st.guestName}
                </span>
                {st.status !== 'checked_out' ? (
                  <span className={s.handle} onPointerDown={(e) => beginDrag(e, st, 'resize')} aria-hidden />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      <p className={s.hint}>
        Drag a stay to move it, drag its right edge to change the leaving day, tap an empty night to book.
      </p>
      {pending && pendingRoom ? (
        <Dialog
          title="Change this stay?"
          onClose={() => setPending(null)}
          actions={
            <>
              <Button onClick={() => setPending(null)}>Keep as it was</Button>
              <Button variant="primary" busy={busy} onClick={() => void commit()}>
                Save the change
              </Button>
            </>
          }
        >
          <p>
            <strong>{pending.stay.guestName}</strong>: room {pendingRoom.number}, {dayLabel(pending.arrival)} to{' '}
            {dayLabel(pending.departure)} (
            {nightsLabel(Math.round((Date.parse(pending.departure) - Date.parse(pending.arrival)) / 86_400_000))}).
          </p>
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
            Prices for the new nights are worked out again. Nights already on the bill stay as they are.
          </p>
          {pending.roomId !== pending.stay.roomId ? (
            <TextField
              label="Why the room changes (optional)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          ) : null}
        </Dialog>
      ) : null}
    </div>
  );
}
