import type { PersonView, PropertyView, StaySummary } from '../contracts';
import { CheckCircle, Circle, X } from '@phosphor-icons/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { query } from '../lib/api';
import { useMe } from '../lib/session';
import { useResource } from '../lib/useResource';
import { Button } from './ui';
import s from './SetupChecklist.module.css';

const HIDDEN_KEY = 'gh:setup-hidden';

function hidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The first days: what an owner still has to set up before the guesthouse runs on the app,
 * each step a link to where it is done. Every tick comes from what is really saved; nothing is
 * ticked by visiting a page. It goes away when the steps are done, or when the owner hides it.
 */
export function SetupChecklist() {
  const me = useMe();
  const owner = me.can('admin:settings', false);
  const [gone, setGone] = useState(hidden);
  const show = owner && !gone && !me.offline;
  const properties = useResource<PropertyView[]>(show ? '/api/properties' : null, { cacheKey: 'properties' });
  const people = useResource<PersonView[]>(show && me.can('admin:people', false) ? '/api/people' : null);
  const momo = useResource<{ connected: boolean }>(show ? '/api/momo/status' : null, { cacheKey: 'momo-status' });
  const stays = useResource<StaySummary[]>(
    show && me.propertyId ? `/api/stays${query({ propertyId: me.propertyId, status: 'all' })}` : null,
  );
  if (!show || !properties.data) return null;
  const company = me.view.company;
  const settings = company?.settings;
  const rooms = properties.data.some((p) => p.rooms.some((r) => !r.archivedAt));
  const steps: { done: boolean; label: string; hint: string; to: string; optional?: boolean }[] = [
    {
      done: rooms,
      label: 'Add your rooms',
      hint: 'Room types with their price a night, then the rooms of each building.',
      to: '/rooms?tab=rooms',
    },
    {
      done: Boolean(company?.logo || settings?.brandColor),
      label: 'Add your logo and colour',
      hint: 'They appear in the app, on bills and in emails to guests.',
      to: '/settings#set-brand',
    },
    {
      done: Boolean(settings?.houseRules.trim()),
      label: 'Write your house rules',
      hint: 'Guests accept them at check-in: signed, typed or by email.',
      to: '/settings#set-stays',
    },
    ...(people.data
      ? [
          {
            done: people.data.length > 1,
            label: 'Invite your staff',
            hint: 'Each person gets their own login and only the work of their role.',
            to: '/staff',
          },
        ]
      : []),
    {
      done: Boolean(momo.data?.connected),
      label: 'Connect MTN MoMo',
      hint: 'Ask a guest’s phone to pay; the payment lands on the bill by itself.',
      to: '/settings#set-momo',
      optional: true,
    },
    {
      done: Boolean(stays.data?.length),
      label: 'Check in your first guest',
      hint: 'Or make a reservation. The day’s money and rooms then show here.',
      to: rooms ? '/frontdesk?new=walkin' : '/rooms?tab=rooms',
    },
  ];
  const needed = steps.filter((x) => !x.optional);
  const doneCount = steps.filter((x) => x.done).length;
  if (needed.every((x) => x.done)) return null;
  const hide = () => {
    try {
      localStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      // Hidden until the page is closed.
    }
    setGone(true);
  };
  return (
    <section className={s.card} aria-labelledby="setup-title">
      <div className={s.head}>
        <div>
          <h2 id="setup-title">Get the guesthouse ready</h2>
          <p className={s.sub}>
            {doneCount} of {steps.length} done
          </p>
        </div>
        <Button variant="ghost" iconOnly icon={<X size={18} />} onClick={hide}>
          Hide this list
        </Button>
      </div>
      <span className={s.track} aria-hidden>
        <span className={s.fill} style={{ width: `${Math.round((doneCount / steps.length) * 100)}%` }} />
      </span>
      <ol className={s.steps}>
        {steps.map((x) => (
          <li key={x.label} data-done={x.done || undefined}>
            {x.done ? (
              <CheckCircle size={24} weight="fill" className={s.tick} aria-label="Done" />
            ) : (
              <Circle size={24} className={s.todo} aria-label="To do" />
            )}
            <span className={s.text}>
              {x.done ? (
                <span className={s.label}>{x.label}</span>
              ) : (
                <Link to={x.to} className={s.label}>
                  {x.label}
                  {x.optional ? <span className={s.optional}> (optional)</span> : null}
                </Link>
              )}
              {!x.done ? <span className={s.hint}>{x.hint}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
