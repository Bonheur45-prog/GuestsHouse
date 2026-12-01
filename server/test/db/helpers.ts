import { newId, type PropertyView, type SessionView } from '../../src/contracts';
import request from 'supertest';
import { createApp } from '../../src/app';
import { hashPassword } from '../../src/auth/passwords';
import { asPlatform, PLATFORM_REASON, t } from '../../src/data';

export const app = createApp();

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter += 1)}`;

export interface Company {
  token: string;
  session: SessionView;
  propertyId: string;
  email: string;
  password: string;
}

export function api(token?: string) {
  const auth = (r: request.Test) => (token ? r.set('Authorization', `Bearer ${token}`) : r);
  return {
    get: (url: string) => auth(request(app).get(url)),
    post: (url: string, body?: object) => auth(request(app).post(url)).send(body ?? {}),
    patch: (url: string, body?: object) => auth(request(app).patch(url)).send(body ?? {}),
    put: (url: string, body?: object) => auth(request(app).put(url)).send(body ?? {}),
    delete: (url: string) => auth(request(app).delete(url)),
  };
}

/** Sends raw bytes (a picture) the way the app does. */
export function upload(token: string, url: string, bytes: Buffer, type = 'application/octet-stream') {
  return request(app).post(url).set('Authorization', `Bearer ${token}`).set('Content-Type', type).send(bytes);
}

export async function newCompany(name = 'Lake View'): Promise<Company> {
  const email = `owner-${unique()}@example.com`;
  const password = 'correct horse battery';
  const res = await api().post('/api/auth/register', {
    companyName: `${name} ${unique()}`,
    propertyName: `${name} Guesthouse`,
    ownerName: 'Aline Owner',
    email,
    password,
  });
  if (res.status !== 200) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  const session = res.body as SessionView;
  return { token: session.accessToken, session, propertyId: session.properties[0]!.id, email, password };
}

/** Adds a room type and rooms 101.. to the company's first property; returns the property. */
export async function withRooms(c: Company, count = 4, rate = 30000): Promise<PropertyView> {
  const props = (await api(c.token).get('/api/properties')).body as PropertyView[];
  const p = props[0]!;
  const typeRes = await api(c.token).post('/api/properties/room-types', {
    propertyId: p.id,
    name: 'Double',
    nightlyRate: rate,
    maxGuests: 2,
  });
  const roomType = (typeRes.body as PropertyView).roomTypes[0]!;
  const res = await api(c.token).post('/api/properties/rooms', {
    buildingId: p.buildings[0]!.id,
    roomTypeId: roomType.id,
    from: 101,
    to: 100 + count,
  });
  return res.body as PropertyView;
}

/** Gives a new person one role (by key), everywhere or at one property; returns their token. */
export async function person(c: Company, roleKey: string, propertyId: string | null = null): Promise<string> {
  const roles = (await api(c.token).get('/api/roles')).body as { id: string; key: string }[];
  const role = roles.find((r) => r.key === roleKey)!;
  const email = `${roleKey}-${unique()}@example.com`;
  const add = await api(c.token).post('/api/people', {
    name: `${roleKey} person`,
    email,
    password: 'staff password 1',
    roles: [{ roleId: role.id, propertyId }],
  });
  if (add.status !== 201) throw new Error(`add person failed: ${JSON.stringify(add.body)}`);
  const login = await api().post('/api/auth/login', { email, password: 'staff password 1' });
  return (login.body as SessionView).accessToken;
}

export async function today(c: Company): Promise<string> {
  const res = await api(c.token).get(`/api/frontdesk/today?propertyId=${c.propertyId}`);
  return (res.body as { businessDay: string }).businessDay;
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function openShift(c: Company, token = c.token, float = 0) {
  return api(token).post('/api/shifts/open', { id: newId(), propertyId: c.propertyId, openingFloat: float });
}

export { newId };

/** A Platform Super Admin, logged in. */
export async function platformAdmin(): Promise<string> {
  const email = `admin-${unique()}@example.com`;
  const password = 'platform admin password';
  const hash = await hashPassword(password);
  await asPlatform(PLATFORM_REASON.cli, (tx) =>
    tx.insert(t.users).values({
      id: newId(),
      companyId: null,
      name: 'Platform Admin',
      email,
      passwordHash: hash,
      isPlatformAdmin: true,
    }),
  );
  const res = await api().post('/api/auth/login', { email, password });
  if (res.status !== 200) throw new Error(`admin login failed: ${res.status}`);
  return (res.body as SessionView).accessToken;
}
