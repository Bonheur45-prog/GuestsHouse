import type { AuditView } from '../../contracts';
import { useState } from 'react';
import { Banner, Button, Row, Rows, Spinner } from '../../components/ui';
import { api, query } from '../../lib/api';
import { dateTimeLabel } from '../../lib/format';
import { useResource } from '../../lib/useResource';

/** Who changed money, prices, roles and settings, and when. Nothing here can be edited. */
export function ActivityTab() {
  const first = useResource<AuditView[]>('/api/audit');
  const [more, setMore] = useState<AuditView[]>([]);
  const [busy, setBusy] = useState(false);
  const all = [...(first.data ?? []), ...more];
  if (!first.data) return first.error ? <Banner tone="error">{first.error}</Banner> : <Spinner />;
  return (
    <div style={{ maxWidth: 800, display: 'grid', gap: 'var(--space-4)' }}>
      <Rows>
        {all.map((a) => (
          <Row key={a.id} title={a.summary} sub={`${dateTimeLabel(a.at)}${a.actorName ? `, ${a.actorName}` : ''}`} />
        ))}
      </Rows>
      {all.length && all.length % 100 === 0 ? (
        <Button
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const r = await api.get<AuditView[]>(`/api/audit${query({ before: all.at(-1)!.at })}`);
            setBusy(false);
            if (r.ok) setMore((m) => [...m, ...r.data]);
          }}
        >
          Show older
        </Button>
      ) : null}
    </div>
  );
}
