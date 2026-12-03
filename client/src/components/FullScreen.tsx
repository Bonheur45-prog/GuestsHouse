import { ArrowsIn } from '@phosphor-icons/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../lib/session';
import s from './FullScreen.module.css';

/**
 * A screen with the whole display for one job (the restaurant till, the kitchen display, a
 * housekeeper's rooms), for a device that does only that. A slim bar keeps the place, the
 * time and the way back.
 */
export function FullScreen({ title, back, children }: { title: string; back: string; children: ReactNode }) {
  const me = useMe();
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const waiting = me.outbox.length;
  return (
    <div className={s.frame}>
      <header className={s.bar}>
        <span className={s.place}>{me.property?.name ?? me.view.company?.name}</span>
        <h1 className={s.title}>{title}</h1>
        <span className={s.right}>
          {me.offline ? <span className={s.offline}>Offline</span> : null}
          {waiting ? <span className={s.offline}>{waiting} waiting to send</span> : null}
          <span className={s.clock}>
            {time.toLocaleTimeString('en-GB', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: me.view.company?.timezone,
            })}
          </span>
          <Link to={back} className={s.leave}>
            <ArrowsIn size={20} aria-hidden />
            Leave full screen
          </Link>
        </span>
      </header>
      <main className={s.body}>{children}</main>
    </div>
  );
}
