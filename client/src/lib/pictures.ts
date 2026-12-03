import { useEffect, useState } from 'react';
import { getPicture } from './api';

/**
 * Pictures are private: they are fetched with the login and shown through a local
 * address, never with an API address in an <img src>. `token` changes when the picture
 * changes, so a new picture is fetched and an unchanged one comes from the cache.
 */
export type PictureKind =
  'room-type' | 'room' | 'guest-photo' | 'guest-id' | 'menu-item' | 'person' | 'job' | 'lost' | 'logo' | 'signature';

const cache = new Map<string, string>();

export function usePicture(
  kind: PictureKind,
  id: string | null | undefined,
  token: string | null | undefined,
): string | null {
  const key = id && token ? `${kind}:${id}:${token}` : null;
  const [url, setUrl] = useState<string | null>(key ? (cache.get(key) ?? null) : null);
  useEffect(() => {
    if (!key) {
      setUrl(null);
      return;
    }
    const hit = cache.get(key);
    if (hit) {
      setUrl(hit);
      return;
    }
    let live = true;
    void getPicture(`/api/files/${kind}/${id}`).then((blob) => {
      if (!blob || !live) return;
      const local = URL.createObjectURL(blob);
      cache.set(key, local);
      setUrl(local);
    });
    return () => {
      live = false;
    };
  }, [key, kind, id]);
  return url;
}

/**
 * Makes a picture smaller on this device before sending it (phones take 4000px photos;
 * 1600px is plenty and saves the guesthouse's data). Always sends a JPEG.
 */
export async function shrinkPicture(file: File, maxSide = 1600, quality = 0.82): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This device can not prepare pictures');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not prepare the picture'))), 'image/jpeg', quality),
  );
}
