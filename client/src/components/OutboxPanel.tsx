import { ArrowClockwise, Trash } from '@phosphor-icons/react';
import { useState } from 'react';
import { ago } from '../lib/format';
import { remove } from '../lib/outbox';
import { useMe } from '../lib/session';
import { Panel } from './Panel';
import { Badge, Banner, Button, Empty, Row, Rows } from './ui';

/** What this device still has to send, and what the server refused. */
export function OutboxPanel({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const waiting = me.outbox.filter((i) => i.status === 'waiting');
  const attention = me.outbox.filter((i) => i.status === 'attention');
  return (
    <Panel
      title="Saved on this device"
      subtitle={me.offline ? 'No connection right now' : 'Connected'}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          icon={<ArrowClockwise size={18} />}
          busy={busy}
          disabled={me.offline || !waiting.length}
          onClick={async () => {
            setBusy(true);
            await me.syncNow();
            setBusy(false);
          }}
        >
          Send now
        </Button>
      }
    >
      {!me.outbox.length ? (
        <Empty title="Everything is sent">Work done with no connection waits here until it reaches the server.</Empty>
      ) : null}
      {attention.length ? (
        <>
          <Banner tone="warn">
            The server refused these. Each says why. Do it again from its screen if it is still needed, then remove it
            here.
          </Banner>
          <Rows>
            {attention.map((i) => (
              <Row
                key={i.key}
                title={i.label}
                sub={<span style={{ color: 'var(--danger)' }}>{i.error}</span>}
                end={
                  <Button size="small" variant="ghost" icon={<Trash size={16} />} onClick={() => void remove(i.key)}>
                    Remove
                  </Button>
                }
              />
            ))}
          </Rows>
        </>
      ) : null}
      {waiting.length ? (
        <Rows>
          {waiting.map((i) => (
            <Row
              key={i.key}
              title={i.label}
              sub={`Made ${ago(i.createdAt)}`}
              end={<Badge tone="ochre">Waiting</Badge>}
            />
          ))}
        </Rows>
      ) : null}
    </Panel>
  );
}
