import { newId, type AnnouncementView, type PlatformActivityView, type SessionView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { api, newCompany, platformAdmin } from './helpers';

describe('support access', () => {
  it('only with the owner leave, read-only, without ID numbers, in both logs, ended by the owner', async () => {
    const admin = await platformAdmin();
    const c = await newCompany();
    const companyId = c.session.company!.id;

    const refused = await api(admin).post(`/api/platform/companies/${companyId}/support`);
    expect(refused.status).toBe(403);

    expect((await api(c.token).post('/api/support', { hours: 1, reason: 'Rates look wrong' })).status).toBe(200);
    const open = await api(admin).post(`/api/platform/companies/${companyId}/support`);
    expect(open.status).toBe(200);
    const view = open.body as SessionView;
    expect(view.support?.until).toBeTruthy();
    expect(view.company!.id).toBe(companyId);
    expect(view.access!.everywhere).not.toContain('frontdesk:guest_id');
    const look = view.accessToken;

    expect((await api(look).get('/api/properties')).status).toBe(200);
    expect((await api(look).get('/api/me/session')).body.support).toBeTruthy();
    const write = await api(look).post('/api/properties/room-types', {
      propertyId: c.propertyId,
      name: 'Single',
      nightlyRate: 10000,
      maxGuests: 1,
    });
    expect(write.status).toBe(403);
    expect(write.body.code).toBe('support_read_only');
    expect((await api(look).patch('/api/me/preferences', { navLayout: 'side' })).status).toBe(403);
    // A support look never reaches the platform screens.
    expect((await api(look).get('/api/platform/companies')).status).toBe(403);

    const access = (await api(c.token).get('/api/support')).body as { looks: unknown[]; active: unknown };
    expect(access.looks).toHaveLength(1);
    const activity = (await api(admin).get('/api/platform/activity')).body as PlatformActivityView[];
    expect(activity.some((a) => a.action === 'support.opened' && a.companyId === companyId)).toBe(true);

    await api(c.token).delete('/api/support');
    expect((await api(look).get('/api/properties')).status).toBe(401);
  });

  it('announcements show to every company until ended', async () => {
    const admin = await platformAdmin();
    const c = await newCompany();
    const id = newId();
    await api(admin).post('/api/platform/announcements', {
      id,
      title: 'Maintenance on Sunday night',
      body: 'The app will be unavailable for 10 minutes around 02:00.',
      tone: 'warning',
    });
    let seen = (await api(c.token).get('/api/announcements')).body as AnnouncementView[];
    expect(seen.some((a) => a.id === id)).toBe(true);
    // A company can not make one.
    expect(
      (await api(c.token).post('/api/platform/announcements', { id: newId(), title: 'x', body: '', tone: 'info' }))
        .status,
    ).toBe(403);
    await api(admin).post(`/api/platform/announcements/${id}/end`);
    seen = (await api(c.token).get('/api/announcements')).body as AnnouncementView[];
    expect(seen.some((a) => a.id === id)).toBe(false);
  });
});
