import type { PersonView, SessionView } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { testMailbox } from '../../src/mail/mailer';
import { sendOwnerReports } from '../../src/mail/ownerReports';
import { addDays, api, newCompany, newId, person, today, withRooms } from './helpers';

const mailTo = (address: string) => testMailbox().sent.filter((m) => m.to === address);
const tokenIn = (text: string) => /token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? '';
const unique = () => Math.random().toString(36).slice(2, 10);

async function waitFor<T>(get: () => T | undefined, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = get();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('email', () => {
  it('invites a person who then chooses a password from the link, once', async () => {
    const c = await newCompany();
    const roles = (await api(c.token).get('/api/roles')).body as { id: string; key: string }[];
    const email = `invited-${unique()}@example.com`;
    const add = await api(c.token).post('/api/people', {
      name: 'Invited Person',
      email,
      roles: [{ roleId: roles.find((r) => r.key === 'receptionist')!.id, propertyId: null }],
    });
    expect(add.status).toBe(201);
    expect((add.body as { people: PersonView[]; emailError?: string }).emailError).toBeUndefined();
    const [invite] = mailTo(email);
    expect(invite?.subject).toContain('invited');
    const token = tokenIn(invite!.text);
    expect(token.length).toBeGreaterThan(20);

    // Before choosing, nobody can log in (the stored password is random).
    expect((await api().post('/api/auth/login', { email, password: 'whatever password' })).status).toBe(401);
    expect((await api().post('/api/auth/link', { token, password: 'my own password 1' })).status).toBe(200);
    const login = await api().post('/api/auth/login', { email, password: 'my own password 1' });
    expect(login.status).toBe(200);
    expect((login.body as SessionView).user.email).toBe(email);

    // The link works once; a made-up one answers the same way.
    const again = await api().post('/api/auth/link', { token, password: 'another password 1' });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('link_invalid');
    const madeUp = await api().post('/api/auth/link', { token: 'x'.repeat(43), password: 'another password 1' });
    expect(madeUp.body).toEqual(again.body);
  });

  it('says honestly when the invitation could not be sent', async () => {
    const c = await newCompany();
    const roles = (await api(c.token).get('/api/roles')).body as { id: string; key: string }[];
    testMailbox().fail = true;
    try {
      const add = await api(c.token).post('/api/people', {
        name: 'No Mail',
        email: `nomail-${unique()}@example.com`,
        roles: [{ roleId: roles.find((r) => r.key === 'receptionist')!.id, propertyId: null }],
      });
      expect(add.status).toBe(201);
      expect((add.body as { emailError?: string }).emailError).toBe('Test mail server refused');
      const id = (add.body as { people: PersonView[] }).people.find((p) => p.name === 'No Mail')!.id;
      const resend = await api(c.token).post(`/api/people/${id}/invite`);
      expect(resend.status).toBe(502);
      expect(resend.body.code).toBe('email_not_sent');
    } finally {
      testMailbox().fail = false;
    }
  });

  it('resets a forgotten password, answering the same for unknown addresses', async () => {
    const c = await newCompany();
    const known = await api().post('/api/auth/forgot', { email: c.email });
    const unknown = await api().post('/api/auth/forgot', { email: `nobody-${unique()}@example.com` });
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    const mail = await waitFor(() => mailTo(c.email).find((m) => m.subject.toLowerCase().includes('password')));
    const token = tokenIn(mail.text);
    expect((await api().post('/api/auth/link', { token, password: 'a brand new password' })).status).toBe(200);
    // The old password no longer works (and every refresh token was ended).
    expect((await api().post('/api/auth/login', { email: c.email, password: c.password })).status).toBe(401);
    expect((await api().post('/api/auth/login', { email: c.email, password: 'a brand new password' })).status).toBe(
      200,
    );
  });

  it('emails a booking confirmation once, and a receipt on request', async () => {
    const c = await newCompany();
    const p = await withRooms(c, 2);
    const day = await today(c);
    const guestEmail = `guest-${unique()}@example.com`;
    const stay = {
      id: newId(),
      roomId: p.rooms[0]!.id,
      guest: { fullName: 'Mail Guest', idNumber: '7', email: guestEmail },
      arrival: addDays(day, 3),
      departure: addDays(day, 5),
      checkInNow: false,
    };
    const made = await api(c.token).post('/api/stays', stay);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const confirm = await waitFor(() => mailTo(guestEmail).find((m) => m.subject.includes('is booked')));
    expect(confirm.text).toContain('Mail Guest');
    // Sending the same reservation again (an offline retry) sends no second confirmation.
    await api(c.token).post('/api/stays', stay);
    await new Promise((r) => setTimeout(r, 200));
    expect(mailTo(guestEmail).filter((m) => m.subject.includes('is booked'))).toHaveLength(1);

    const res = await api(c.token).post(`/api/stays/${stay.id}/email`, { kind: 'receipt', to: 'office@example.com' });
    expect(res.status).toBe(200);
    expect(mailTo('office@example.com').at(-1)?.text).toContain('not an EBM invoice');
  });

  it('sends the owner the morning report once a day', async () => {
    const c = await newCompany();
    await withRooms(c, 2);
    const day = await today(c);
    // 08:00 in Kigali on the company's day.
    const morning = new Date(`${day}T06:00:00Z`);
    await sendOwnerReports(morning);
    expect(mailTo(c.email)).toHaveLength(1);
    await sendOwnerReports(morning);
    expect(mailTo(c.email)).toHaveLength(1);
    // What an owner who is away needs, in one email.
    const report = mailTo(c.email)[0]!;
    expect(report.text).toContain('This morning: 0 of 2 rooms in use');
    expect(report.text).toMatch(/Nothing needs you today|Needs you:/);
    // Before 07:00 nothing goes.
    const c2 = await newCompany();
    await sendOwnerReports(new Date(`${day}T03:00:00Z`));
    expect(mailTo(c2.email)).toHaveLength(0);
  });

  it('sends the owner a sample of the report on request, and only to people who see the money', async () => {
    const c = await newCompany();
    await withRooms(c, 1);
    const sent = await api(c.token).post('/api/reports/owner-report/sample');
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.to).toBe(c.email);
    expect(mailTo(c.email).at(-1)?.subject).toContain('yesterday');
    const reception = await person(c, 'receptionist');
    expect((await api(reception).post('/api/reports/owner-report/sample')).status).toBe(403);
  });
});
