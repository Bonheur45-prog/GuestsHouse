import type { SessionView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { api, app, newCompany, person } from './helpers';
import request from 'supertest';

function refreshCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = raw?.find((c) => c.startsWith('gh_refresh='));
  if (!cookie) throw new Error('no refresh cookie');
  return cookie.split(';')[0]!;
}

describe('logging in', () => {
  it('registers a company with its owner, roles, a property and a trial', async () => {
    const c = await newCompany();
    expect(c.session.company?.status).toBe('trial');
    expect(c.session.access?.isOwner).toBe(true);
    expect(c.session.access?.modules).toEqual(
      expect.arrayContaining(['frontdesk', 'money', 'restaurant', 'housekeeping', 'admin']),
    );
    expect(c.session.access?.modules).not.toContain('tax');
    expect(c.session.properties).toHaveLength(1);
    const dup = await api().post('/api/auth/register', {
      companyName: 'X',
      propertyName: 'Y',
      ownerName: 'Z',
      email: c.email.toUpperCase(),
      password: 'another password',
    });
    expect(dup.body.code).toBe('email_taken');
  });

  it('logs in, refuses a wrong password the same way as an unknown email, and refreshes', async () => {
    const c = await newCompany();
    const wrong = await api().post('/api/auth/login', { email: c.email, password: 'not the password' });
    const unknown = await api().post('/api/auth/login', { email: 'nobody@example.com', password: 'not the password' });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);

    const login = await api().post('/api/auth/login', { email: c.email, password: c.password });
    expect(login.status).toBe(200);
    const cookie = refreshCookie(login);
    expect(login.headers['set-cookie']?.[0]).toContain('HttpOnly');
    expect(JSON.stringify(login.body)).not.toContain('password');

    const refreshed = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(refreshed.status).toBe(200);
    expect((refreshed.body as SessionView).accessToken).toBeTruthy();
    const next = refreshCookie(refreshed);
    expect(next).not.toBe(cookie);

    await request(app).post('/api/auth/logout').set('Cookie', next);
    const after = await request(app).post('/api/auth/refresh').set('Cookie', next);
    expect(after.status).toBe(401);
  });

  it('refuses requests with no token or a bad one', async () => {
    expect((await api().get('/api/settings')).status).toBe(401);
    expect((await api('not-a-token').get('/api/settings')).status).toBe(401);
    expect((await api().get('/api/health')).status).toBe(200);
  });

  it('locks a suspended person out at once, even with a valid token', async () => {
    const c = await newCompany();
    const token = await person(c, 'receptionist');
    const people = (await api(c.token).get('/api/people')).body as { id: string; email: string }[];
    const receptionist = people.find((p) => p.email.startsWith('receptionist'))!;
    expect((await api(token).get(`/api/frontdesk/board?propertyId=${c.propertyId}`)).status).toBe(200);
    await api(c.token).patch(`/api/people/${receptionist.id}`, { status: 'suspended' });
    const after = await api(token).get(`/api/frontdesk/board?propertyId=${c.propertyId}`);
    expect(after.body.code).toBe('account_suspended');
  });

  it('keeps at least one owner', async () => {
    const c = await newCompany();
    const people = (await api(c.token).get('/api/people')).body as { id: string }[];
    const roles = (await api(c.token).get('/api/roles')).body as { id: string; key: string }[];
    const manager = roles.find((r) => r.key === 'manager')!;
    const demote = await api(c.token).patch(`/api/people/${people[0]!.id}`, {
      roles: [{ roleId: manager.id, propertyId: null }],
    });
    expect(demote.body.code).toBe('last_owner');
    const owner = roles.find((r) => r.key === 'owner')!;
    const edit = await api(c.token).patch(`/api/roles/${owner.id}`, { name: 'Boss' });
    expect(edit.body.code).toBe('owner_role_locked');
  });
});
