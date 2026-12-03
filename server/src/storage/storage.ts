import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';
import { logger } from '../config/logger';

/**
 * THE ONE STORAGE MODULE. Every file (photos of rooms, guests, ID documents, staff, menu)
 * goes through here. In production it is Cloudflare R2; in development and tests, a local
 * folder, so nothing needs keys to work. Files are private: they are sent only through
 * routes with an access check, never by a public link.
 *
 * Keys are made here, never from anything a user sent: companies/<company>/<kind>/<id>-<random>.<ext>
 */

export interface StoredFile {
  bytes: Buffer;
  contentType: string;
}

export interface Storage {
  readonly driver: 'r2' | 'local';
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  remove(key: string): Promise<void>;
}

class R2Storage implements Storage {
  readonly driver = 'r2' as const;
  private readonly client: S3Client;
  constructor(
    private readonly bucket: string,
    accountId: string,
    accessKeyId: string,
    secretAccessKey: string,
  ) {
    this.client = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }
  async put(key: string, bytes: Buffer, contentType: string) {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: contentType }),
    );
  }
  async get(key: string) {
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const bytes = Buffer.from(await out.Body!.transformToByteArray());
      return { bytes, contentType: out.ContentType ?? 'application/octet-stream' };
    } catch (error) {
      if ((error as { name?: string }).name === 'NoSuchKey') return null;
      throw error;
    }
  }
  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

class LocalStorage implements Storage {
  readonly driver = 'local' as const;
  constructor(private readonly root: string) {}
  private file(key: string): string {
    const full = path.resolve(this.root, key);
    // Keys are made by the server, but the check stays: nothing outside the root.
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Bad storage key');
    return full;
  }
  async put(key: string, bytes: Buffer, contentType: string) {
    const f = this.file(key);
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, bytes);
    await writeFile(`${f}.type`, contentType);
  }
  async get(key: string) {
    try {
      const f = this.file(key);
      return { bytes: await readFile(f), contentType: (await readFile(`${f}.type`, 'utf8')).trim() };
    } catch {
      return null;
    }
  }
  async remove(key: string) {
    const f = this.file(key);
    await rm(f, { force: true });
    await rm(`${f}.type`, { force: true });
  }
}

let instance: Storage | null = null;

export function storage(): Storage {
  if (instance) return instance;
  const e = env();
  if (e.R2_BUCKET && e.R2_ACCOUNT_ID && e.R2_ACCESS_KEY_ID && e.R2_SECRET_ACCESS_KEY) {
    instance = new R2Storage(e.R2_BUCKET, e.R2_ACCOUNT_ID, e.R2_ACCESS_KEY_ID, e.R2_SECRET_ACCESS_KEY);
  } else {
    if (e.NODE_ENV === 'production') logger.warn('R2 is not set up: files are kept on this server only');
    instance = new LocalStorage(path.resolve(process.cwd(), e.STORAGE_DIR));
  }
  return instance;
}

export function setStorageForTests(s: Storage | null): void {
  instance = s;
}

export const FILE_KINDS = [
  'room-type',
  'room',
  'guest-photo',
  'guest-id',
  'menu-item',
  'person',
  'job',
  'lost',
  'logo',
  'signature',
] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** A new key inside the company's own folder. */
export function newKey(companyId: string, kind: FileKind, id: string, ext: string): string {
  return `companies/${companyId}/${kind}/${id}-${randomBytes(6).toString('hex')}.${ext}`;
}

/** Only these pictures are accepted, decided from the first bytes, never the name or the header sent. */
export function detectImage(bytes: Buffer): { contentType: string; ext: string } | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { contentType: 'image/jpeg', ext: 'jpg' };
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { contentType: 'image/png', ext: 'png' };
  if (
    bytes.length > 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  )
    return { contentType: 'image/webp', ext: 'webp' };
  return null;
}

export const MAX_PICTURE_BYTES = 3 * 1024 * 1024;
