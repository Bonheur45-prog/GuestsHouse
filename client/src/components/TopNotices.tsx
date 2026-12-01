import type { AnnouncementView } from '@gh/contracts';
import { X } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { api } from '../lib/api';
import { dayLabel, timeLabel } from '../lib/format';
import { useMe } from '../lib/session';
import s from './AppShell.module.css';

const DISMISSED = 'gh:announcements-dismissed';
const readDismissed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED) ?? '[]') as string[];
  } catch {
    return [];
  }
};

/**
 * The lines at the top of every screen: a support look, where the subscription stands, and
 * announcements from GuestsHouse. Each says what to do, in plain words.
 */
export function TopNotices() {
  const me = useMe();
  const company = me.view.company;
  const [news, setNews] = useState<AnnouncementView[]>([]);
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);
  useEffect(() => {
    if (me.offline || !company) return;
    let live = true;
    void api.get<AnnouncementView[]>('/api/announcements').then((r) => live && r.ok && setNews(r.data));
    return () => {
      live = false;
    };
  }, [me.offline, company]);

  const billing = company?.billing;
  const canPay = me.can('admin:billing', false);
  const bill =
    billing?.state === 'locked'
      ? {
          tone: 'bad',
          text: canPay
            ? 'Your subscription has ended: the app is read-only until it is paid.'
            : 'The subscription has ended: nothing can be changed until the owner pays.',
        }
      : billing?.state === 'grace' && canPay
        ? { tone: 'warn', text: `Payment is due. The app becomes read-only after ${dayLabel(billing.graceEndsOn!)}.` }
        : billing?.state === 'trial' && canPay && billing.daysLeft !== null && billing.daysLeft <= 7
          ? {
              tone: 'info',
              text: `Your free trial ends ${billing.daysLeft <= 0 ? 'today' : `in ${billing.daysLeft} day${billing.daysLeft === 1 ? '' : 's'}`}.`,
            }
          : null;

  return (
    <>
      {me.view.support ? (
        <div className={s.notice} data-tone="support" role="status">
          <span>
            Support view of {company?.name}: read-only, until {timeLabel(me.view.support.until)}. Guests' ID numbers are
            hidden.
          </span>
          <button type="button" className={s.noticeAction} onClick={() => void me.leaveSupport()}>
            Leave
          </button>
        </div>
      ) : null}
      {bill ? (
        <div className={s.notice} data-tone={bill.tone} role="status">
          <span>{bill.text}</span>
          {canPay ? (
            <NavLink className={s.noticeAction} to="/settings?tab=billing">
              Plan and billing
            </NavLink>
          ) : null}
        </div>
      ) : null}
      {news
        .filter((a) => !dismissed.includes(a.id))
        .map((a) => (
          <div key={a.id} className={s.notice} data-tone={a.tone === 'warning' ? 'warn' : 'info'} role="status">
            <span>
              <strong>{a.title}</strong>
              {a.body ? ` ${a.body}` : ''}
            </span>
            <button
              type="button"
              className={s.noticeAction}
              aria-label="Hide this message"
              onClick={() => {
                const next = [...dismissed, a.id].slice(-50);
                setDismissed(next);
                try {
                  localStorage.setItem(DISMISSED, JSON.stringify(next));
                } catch {
                  // It shows again next time; nothing else to do.
                }
              }}
            >
              <X size={18} />
            </button>
          </div>
        ))}
    </>
  );
}
