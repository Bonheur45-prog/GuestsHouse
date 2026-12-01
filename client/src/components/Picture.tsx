import { Camera, ImageSquare, Trash } from '@phosphor-icons/react';
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { api, sendPicture } from '../lib/api';
import { shrinkPicture, usePicture, type PictureKind } from '../lib/pictures';
import { useToast } from './Toast';
import { Button } from './ui';

/** A private picture, or a calm placeholder while it loads or when there is none. */
export function Picture({
  kind,
  id,
  token,
  alt,
  style,
  className,
  fallback,
}: {
  kind: PictureKind;
  id: string | null | undefined;
  token: string | null | undefined;
  alt: string;
  style?: CSSProperties;
  className?: string;
  fallback?: ReactNode;
}) {
  const url = usePicture(kind, id, token);
  if (url)
    return <img src={url} alt={alt} className={className} style={{ objectFit: 'cover', display: 'block', ...style }} />;
  return (
    <div
      className={className}
      role="img"
      aria-label={token ? `${alt} (loading)` : `No picture of ${alt}`}
      style={{
        display: 'grid',
        placeItems: 'center',
        background: 'var(--surface-sunk)',
        color: 'var(--text-faint)',
        ...style,
      }}
    >
      {fallback ?? <ImageSquare size={28} weight="duotone" aria-hidden />}
    </div>
  );
}

/** Take or choose a picture, made smaller on this device, then saved on the server. */
export function PictureUpload({
  kind,
  id,
  token,
  label,
  onChanged,
  capture,
}: {
  kind: PictureKind;
  id: string;
  token: string | null;
  label: string;
  onChanged: (token: string | null) => void;
  capture?: 'user' | 'environment';
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        {...(capture ? { capture } : {})}
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          try {
            const blob = await shrinkPicture(file);
            const res = await sendPicture(`/api/files/${kind}/${id}`, blob);
            if (!res.ok)
              toast(
                res.code === 'offline' ? 'Pictures need a connection. Try again when you are online.' : res.error,
                'error',
              );
            else {
              toast('Picture saved');
              onChanged(res.data.photo);
            }
          } catch {
            toast('That file is not a picture this device can read.', 'error');
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button size="small" icon={<Camera size={16} />} busy={busy} onClick={() => input.current?.click()}>
        {token ? `Change ${label}` : `Add ${label}`}
      </Button>
      {token ? (
        <Button
          size="small"
          variant="ghost"
          icon={<Trash size={16} />}
          onClick={async () => {
            const res = await api.delete(`/api/files/${kind}/${id}`);
            if (!res.ok) return toast(res.error, 'error');
            toast('Picture removed');
            onChanged(null);
          }}
        >
          Remove
        </Button>
      ) : null}
    </div>
  );
}
