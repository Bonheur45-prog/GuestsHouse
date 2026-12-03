import { ROOM_STATUS_LABEL, STAY_STATUS_LABEL, canSomewhere, type SearchView } from '../contracts';
import { Bed, IdentificationCard, Key, MagnifyingGlass, type Icon } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { api, query } from '../lib/api';
import { dayLabel } from '../lib/format';
import { useMe } from '../lib/session';
import { NAV, NEW_ACTIONS } from './nav';
import s from './CommandPalette.module.css';

interface Hit {
  key: string;
  group: string;
  label: string;
  detail?: string;
  icon: Icon;
  to: string;
}

/**
 * The search box, opened with Ctrl+K (⌘K on a Mac), "/" or the search button. It finds pages,
 * things to start, and (online) guests, stays and rooms. The server decides what each person
 * may see; this only shows what it sends back.
 */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<SearchView | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<Element | null>(document.activeElement);

  useEffect(() => {
    input.current?.focus();
    const back = before.current;
    return () => (back instanceof HTMLElement ? back.focus() : undefined);
  }, []);

  const term = q.trim();
  useEffect(() => {
    setFound(null);
    setError(null);
    if (term.length < 2 || me.offline) {
      setSearching(false);
      return;
    }
    setSearching(true);
    let live = true;
    const timer = setTimeout(() => {
      void api.get<SearchView>(`/api/search${query({ q: term, propertyId: me.propertyId ?? undefined })}`).then((r) => {
        if (!live) return;
        setSearching(false);
        if (r.ok) setFound(r.data);
        else setError(r.error);
      });
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term, me.offline, me.propertyId]);

  const hits = useMemo<Hit[]>(() => {
    const low = term.toLowerCase();
    const pages = NAV.filter((n) => n.always || n.any.some((p) => canSomewhere(me.view.access, p)));
    const actions = NEW_ACTIONS.filter((a) => me.can(a.permission));
    const match = (text: string) => !low || text.toLowerCase().includes(low);
    const out: Hit[] = [];
    for (const a of actions)
      if (match(`${a.label} ${a.hint}`))
        out.push({ key: `a${a.to}`, group: 'Start', label: a.label, detail: a.hint, icon: a.icon, to: a.to });
    if (found) {
      for (const st of found.stays)
        out.push({
          key: `s${st.id}`,
          group: 'Stays',
          label: st.guestName,
          detail: `Room ${st.roomNumber}, ${dayLabel(st.arrival)} to ${dayLabel(st.departure)}, ${STAY_STATUS_LABEL[st.status]}`,
          icon: Bed,
          to: `/frontdesk?stay=${st.id}`,
        });
      for (const g of found.guests)
        out.push({
          key: `g${g.id}`,
          group: 'Guests',
          label: g.vip ? `${g.name} (VIP)` : g.name,
          detail: g.phone ?? undefined,
          icon: IdentificationCard,
          to: `/frontdesk?guest=${g.id}`,
        });
      for (const r of found.rooms)
        out.push({
          key: `r${r.id}`,
          group: 'Rooms',
          label: `Room ${r.number}`,
          detail: `${r.typeName}, ${ROOM_STATUS_LABEL[r.status]}`,
          icon: Key,
          to: `/frontdesk?room=${r.id}`,
        });
    }
    for (const p of pages)
      if (match(`${p.label} ${p.words ?? ''}`))
        out.push({ key: `p${p.to}`, group: 'Go to', label: p.label, icon: p.icon, to: p.to });
    return out;
  }, [term, found, me]);

  useEffect(() => setActive(0), [hits.length, term]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const go = (h: Hit | undefined) => {
    if (!h) return;
    onClose();
    navigate(h.to);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(hits.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(hits[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  let lastGroup = '';
  const status = me.offline
    ? 'No connection: the search finds pages only.'
    : error
      ? error
      : searching
        ? 'Searching…'
        : term.length === 1
          ? 'Type one more letter to search guests and rooms.'
          : term && !hits.length
            ? `Nothing found for "${term}".`
            : null;

  return createPortal(
    <>
      <div className={s.backdrop} onClick={onClose} aria-hidden />
      <div className={s.box} role="dialog" aria-modal="true" aria-label="Search" onKeyDown={onKey}>
        <label className={s.field}>
          <MagnifyingGlass size={22} aria-hidden />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search guests, rooms, pages"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={hits[active] ? `palette-${hits[active].key}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className={s.esc}>Esc</kbd>
        </label>
        <div ref={list} className={s.list} id="palette-list" role="listbox" aria-label="Results">
          {hits.map((h, i) => {
            const head = h.group !== lastGroup ? h.group : null;
            lastGroup = h.group;
            const Ic = h.icon;
            return (
              <div key={h.key}>
                {head ? <div className={s.group}>{head}</div> : null}
                <div
                  id={`palette-${h.key}`}
                  data-index={i}
                  role="option"
                  aria-selected={i === active}
                  className={s.hit}
                  onMouseMove={() => setActive(i)}
                  onClick={() => go(h)}
                >
                  <Ic size={20} weight="duotone" aria-hidden />
                  <span className={s.hitText}>
                    <span className={s.hitLabel}>{h.label}</span>
                    {h.detail ? <span className={s.hitDetail}>{h.detail}</span> : null}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        {status ? (
          <div className={s.status} role="status">
            {status}
          </div>
        ) : null}
      </div>
    </>,
    document.body,
  );
}

/** Opens the search box on Ctrl+K, ⌘K, or "/" when no field has the focus. */
export function usePaletteKeys(open: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName));
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        open();
      } else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
}

/** "Ctrl K" or "⌘K", for the hint on the search button. */
export function paletteShortcut(): string {
  return /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
}
