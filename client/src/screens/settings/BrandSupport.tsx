import { brandPalette, SUPPORT_HOURS, type SupportAccessView } from '../../contracts';
import { useState } from 'react';
import { Picture, PictureUpload } from '../../components/Picture';
import { useToast } from '../../components/Toast';
import { Banner, Button, Section, SelectField, TextField } from '../../components/ui';
import { api, type Result } from '../../lib/api';
import { ago, dateTimeLabel } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';

/** The company's own logo and colour: in the app, on printed bills and on its emails. */
export function BrandSection({ color, onColor }: { color: string | null; onColor: (c: string | null) => void }) {
  const me = useMe();
  const company = me.view.company!;
  const preview = color ? brandPalette(color) : null;
  return (
    <Section title="Your brand" id="set-brand">
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)', flexWrap: 'wrap' }}>
        <Picture
          kind="logo"
          id={company.id}
          token={company.logo}
          alt="Your logo"
          style={{ width: 96, height: 64, objectFit: 'contain', borderRadius: 'var(--radius-md)' }}
        />
        <PictureUpload
          kind="logo"
          id={company.id}
          token={company.logo}
          label="logo"
          onChanged={() => void me.reload()}
        />
      </div>
      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
        A PNG or JPEG of your logo, wider than tall works best. It shows at the top of the app and on printed bills.
      </p>
      <div style={{ display: 'flex', alignItems: 'end', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        <TextField
          label="Your colour"
          type="color"
          value={color ?? '#0b3a8f'}
          onChange={(e) => onColor(e.target.value)}
          style={{ width: 96, padding: 4 }}
        />
        {color ? (
          <Button variant="ghost" onClick={() => onColor(null)}>
            Use GuestsHouse colours
          </Button>
        ) : null}
        {preview ? (
          <span
            style={{
              background: preview.brand,
              color: preview.contrast,
              borderRadius: 'var(--radius-md)',
              padding: '0 var(--space-4)',
              minHeight: 44,
              display: 'inline-flex',
              alignItems: 'center',
              fontWeight: 'var(--weight-bold)',
            }}
          >
            Buttons look like this
          </span>
        ) : null}
      </div>
      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
        Used for buttons and highlights, and on the emails your guests get. A very light colour is made darker so text
        on it stays readable. Save the page to keep it.
      </p>
    </Section>
  );
}

/** Let GuestsHouse support look at your company, read-only, for a few hours. */
export function SupportSection() {
  const me = useMe();
  const toast = useToast();
  const res = useResource<SupportAccessView>('/api/support');
  const [hours, setHours] = useState<number>(4);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const v = res.data;
  async function send(call: Promise<Result<SupportAccessView>>, msg: string) {
    setBusy(true);
    setError(null);
    const r = await call;
    setBusy(false);
    if (!r.ok) return setError(r.error);
    res.setData(r.data);
    toast(msg);
  }
  return (
    <Section title="GuestsHouse support" id="set-support">
      {error ? <Banner tone="error">{error}</Banner> : null}
      {res.error ? <Banner tone="error">{res.error}</Banner> : null}
      {v?.active ? (
        <>
          <Banner tone="ok">
            Support may look, read-only, until {dateTimeLabel(v.active.endsAt)}. They can not change anything and do not
            see guests' ID numbers.
          </Banner>
          <div>
            <Button
              variant="danger"
              busy={busy}
              onClick={() => void send(api.delete<SupportAccessView>('/api/support'), 'Support access ended')}
            >
              End support access now
            </Button>
          </div>
        </>
      ) : (
        <>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
            When you ask GuestsHouse for help, let support see your app as you see it. They can only look: nothing can
            be changed, and guests' ID numbers stay hidden. Every look is written in your Activity.
          </p>
          <SelectField
            label="For how long"
            value={String(hours)}
            onChange={(e) => setHours(Number(e.target.value))}
            options={SUPPORT_HOURS.map((h) => ({ value: String(h), label: h === 1 ? '1 hour' : `${h} hours` }))}
          />
          <TextField label="What it is about (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div>
            <Button
              busy={busy}
              disabled={me.offline}
              onClick={() =>
                void send(
                  api.post<SupportAccessView>('/api/support', {
                    hours,
                    ...(reason.trim() ? { reason: reason.trim() } : {}),
                  }),
                  'Support may look now',
                )
              }
            >
              Let support look
            </Button>
          </div>
        </>
      )}
      {v?.looks.length ? (
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          Support last looked {ago(v.looks[0]!.at)} ({v.looks[0]!.by}).
        </p>
      ) : null}
    </Section>
  );
}
