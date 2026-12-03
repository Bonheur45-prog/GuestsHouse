import { useState } from 'react';
import { Banner, Button, Row, Rows, Section } from '../../components/ui';
import { api } from '../../lib/api';
import { ago } from '../../lib/format';
import { useResource } from '../../lib/useResource';

interface DeviceView {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Devices where staff switch with a PIN; stopping one makes its PIN login stop at once. */
export function DevicesSection() {
  const res = useResource<DeviceView[]>('/api/devices');
  const [error, setError] = useState<string | null>(null);
  return (
    <Section title="Shared devices" id="set-devices">
      <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
        Staff switch person on these devices with their PIN. Set one up from My account on the device itself.
      </p>
      {error || res.error ? <Banner tone="error">{error ?? res.error}</Banner> : null}
      {res.data && !res.data.length ? <p style={{ color: 'var(--text-muted)' }}>No shared devices.</p> : null}
      <Rows>
        {res.data?.map((d) => (
          <Row
            key={d.id}
            title={d.name}
            sub={`Set up ${ago(d.createdAt)}${d.lastUsedAt ? `, last switch ${ago(d.lastUsedAt)}` : ', not used yet'}`}
            end={
              <Button
                size="small"
                variant="danger"
                onClick={async () => {
                  const r = await api.post<DeviceView[]>(`/api/devices/${d.id}/revoke`, {});
                  if (!r.ok) return setError(r.error);
                  res.setData(r.data);
                }}
              >
                Stop
              </Button>
            }
          />
        ))}
      </Rows>
    </Section>
  );
}
