import { newId, type InboxView, type ThreadDetail, type ThreadView } from '@gh/contracts';
import { ArrowLeft, Bell, ChatsCircle, PaperPlaneRight, UsersThree } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { ago, initials } from '../lib/format';
import { useMe } from '../lib/session';
import { useResource } from '../lib/useResource';
import s from './InboxPanel.module.css';
import { Panel } from './Panel';
import { Banner, Button, Empty, Segmented, SelectField, Spinner } from './ui';

type Tab = 'notices' | 'messages';

/** Notices about the business and staff messages, in one side panel. */
export function InboxPanel({
  inbox,
  onInbox,
  onClose,
  start = 'notices',
}: {
  inbox: InboxView | null;
  onInbox: (v: InboxView) => void;
  onClose: () => void;
  start?: Tab;
}) {
  const [tab, setTab] = useState<Tab>(start);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Panel title={open ? 'Messages' : 'Inbox'} onClose={onClose}>
      {!open ? (
        <Segmented<Tab>
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'notices', label: `Notices${inbox?.unread ? ` (${inbox.unread})` : ''}` },
            { value: 'messages', label: `Messages${inbox?.unreadMessages ? ` (${inbox.unreadMessages})` : ''}` },
          ]}
        />
      ) : null}
      {tab === 'notices' ? <Notices inbox={inbox} onInbox={onInbox} onClose={onClose} /> : null}
      {tab === 'messages' && !open ? <Threads onOpen={setOpen} /> : null}
      {tab === 'messages' && open ? (
        <Conversation
          thread={open}
          onBack={() => {
            setOpen(null);
            void api.get<InboxView>('/api/inbox').then((r) => r.ok && onInbox(r.data));
          }}
        />
      ) : null}
    </Panel>
  );
}

function Notices({
  inbox,
  onInbox,
  onClose,
}: {
  inbox: InboxView | null;
  onInbox: (v: InboxView) => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  if (!inbox) return <Spinner />;
  const read = async (ids?: string[]) => {
    const r = await api.post<InboxView>('/api/inbox/read', ids ? { ids } : {});
    if (!r.ok) return setError(r.error);
    onInbox(r.data);
  };
  if (!inbox.items.length)
    return (
      <Empty title="No notices">
        Cash differences, cancellations, rooms out of order and guests who leave owing money show up here.
      </Empty>
    );
  return (
    <>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {inbox.unread ? (
        <div>
          <Button size="small" onClick={() => void read()}>
            Mark all as read
          </Button>
        </div>
      ) : null}
      <ul className={s.list}>
        {inbox.items.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className={`${s.notice} ${n.read ? '' : s.unread}`}
              onClick={() => {
                if (!n.read) void read([n.id]);
                if (n.link) {
                  onClose();
                  void navigate(n.link);
                }
              }}
            >
              <Bell size={20} weight={n.read ? 'regular' : 'fill'} aria-hidden />
              <span className={s.noticeText}>
                <strong>{n.title}</strong>
                <span>{n.body}</span>
                <span className={s.when}>{ago(n.createdAt)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Threads({ onOpen }: { onOpen: (thread: string) => void }) {
  const me = useMe();
  const list = useResource<ThreadView[]>('/api/messages');
  const people = useResource<{ id: string; name: string }[]>('/api/messages/people');
  if (me.offline) return <Banner tone="warn">Messages need a connection. They will be here when it returns.</Banner>;
  if (list.error) return <Banner tone="error">{list.error}</Banner>;
  if (!list.data) return <Spinner />;
  return (
    <>
      {people.data?.length ? (
        <SelectField
          label="Write to someone"
          value=""
          onChange={(e) => e.target.value && onOpen(`u:${e.target.value}`)}
          options={[
            { value: '', label: 'Choose a person' },
            ...people.data.map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
      ) : null}
      <ul className={s.list}>
        {list.data.map((x) => (
          <li key={x.thread}>
            <button
              type="button"
              className={`${s.thread} ${x.unread ? s.unread : ''}`}
              onClick={() => onOpen(x.thread)}
            >
              <span className={s.avatar} aria-hidden>
                {x.isGroup ? <UsersThree size={20} /> : initials(x.name)}
              </span>
              <span className={s.noticeText}>
                <strong>{x.name}</strong>
                <span className={s.preview}>
                  {x.last
                    ? `${x.last.mine ? 'You' : x.last.fromName.split(' ')[0]}: ${x.last.body}`
                    : 'No messages yet'}
                </span>
              </span>
              {x.unread ? <span className={s.badge}>{x.unread}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      {!list.data.some((x) => x.last) ? (
        <p className={s.when}>
          <ChatsCircle size={16} aria-hidden /> Messages here are for staff only and are kept.
        </p>
      ) : null}
    </>
  );
}

function Conversation({ thread, onBack }: { thread: string; onBack: () => void }) {
  const res = useResource<ThreadDetail>(`/api/messages/${thread}`);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const reload = res.reload;
  const count = res.data?.messages.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [count]);
  // New messages from others arrive every 20 seconds while the conversation is open.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, 20_000);
    return () => clearInterval(timer);
  }, [reload]);
  const sendIt = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setError(null);
    const r = await api.post<ThreadDetail>('/api/messages', { id: newId(), thread, body });
    setBusy(false);
    if (!r.ok) return setError(r.fields ? Object.values(r.fields).join(' ') : r.error);
    setText('');
    res.setData(r.data);
  };
  return (
    <div className={s.conversation}>
      <div className={s.convHead}>
        <Button size="small" variant="ghost" icon={<ArrowLeft size={18} />} onClick={onBack}>
          All conversations
        </Button>
        <strong>{res.data?.name ?? ''}</strong>
      </div>
      {res.error ? <Banner tone="error">{res.error}</Banner> : null}
      {!res.data && !res.error ? <Spinner /> : null}
      <div className={s.messages}>
        {res.data && !res.data.messages.length ? <p className={s.when}>No messages yet. Say hello.</p> : null}
        {res.data?.messages.map((m) => (
          <div key={m.id} className={`${s.msg} ${m.mine ? s.mine : ''}`}>
            {!m.mine && res.data!.isGroup ? <span className={s.from}>{m.fromName}</span> : null}
            <span className={s.bubble}>{m.body}</span>
            <span className={s.when}>{ago(m.createdAt)}</span>
          </div>
        ))}
        <div ref={end} />
      </div>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <form
        className={s.composer}
        onSubmit={(e) => {
          e.preventDefault();
          void sendIt();
        }}
      >
        <textarea
          aria-label="Message"
          placeholder="Write a message"
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void sendIt();
            }
          }}
        />
        <Button
          type="submit"
          variant="primary"
          iconOnly
          icon={<PaperPlaneRight size={20} />}
          busy={busy}
          disabled={!text.trim()}
        >
          Send
        </Button>
      </form>
    </div>
  );
}
