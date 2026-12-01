import { brandPalette, newId, type SessionView, type StayDetail } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { testMailbox } from '../../src/mail/mailer';
import { addDays, api, newCompany, person, today, upload, withRooms } from './helpers';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

describe('company branding', () => {
  it('logo only by people who change settings, private to the company; colour on its emails', async () => {
    const c = await newCompany();
    const companyId = c.session.company!.id;
    const reception = await person(c, 'receptionist');
    expect((await upload(reception, `/api/files/logo/${companyId}`, PNG)).status).toBe(403);
    expect((await upload(c.token, `/api/files/logo/${companyId}`, PNG)).status).toBe(201);
    const session = (await api(c.token).get('/api/me/session')).body as SessionView;
    expect(session.company!.logo).toBeTruthy();
    expect((await api(reception).get(`/api/files/logo/${companyId}`)).status).toBe(200);
    const other = await newCompany('Other');
    expect((await api(other.token).get(`/api/files/logo/${companyId}`)).status).toBe(404);
    expect((await upload(other.token, `/api/files/logo/${companyId}`, PNG)).status).toBe(404);

    // A pale colour is darkened so white text on it stays readable.
    expect(brandPalette('#ffee88').brand).not.toBe('#ffee88');
    expect((await api(c.token).patch('/api/settings', { settings: { brandColor: '#7a1f5c' } })).status).toBe(200);
    const p = await withRooms(c, 1);
    const day = await today(c);
    const guestEmail = `brand-${newId().slice(-6)}@example.com`;
    const stay = (
      await api(c.token).post('/api/stays', {
        id: newId(),
        roomId: p.rooms[0]!.id,
        guest: { fullName: 'Brand Guest', idNumber: '1', email: guestEmail },
        arrival: day,
        departure: addDays(day, 1),
        checkInNow: true,
      })
    ).body as StayDetail;
    expect((await api(c.token).post(`/api/stays/${stay.id}/email`, { kind: 'receipt' })).status).toBe(200);
    const sent = testMailbox().sent.find((m) => m.to === guestEmail)!;
    expect(sent.html).toContain(brandPalette('#7a1f5c').brand);
  });
});
