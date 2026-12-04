import { addDays, PAYMENT_METHOD_LABEL, propertiesWith, readPreferences, readSettings, zonedNow } from '../contracts';
import { and, eq, ne } from 'drizzle-orm';
import { loadActor } from '../access/accessService';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { asPlatform, inCompany, PLATFORM_REASON, t } from '../data';
import type { Actor } from '../services/actor';
import { periodReport } from '../services/moneyService';
import { visiblePropertyIds } from '../services/propertyService';
import { buildReport } from '../services/reportService';
import { today as todayView } from '../services/todayService';
import { sendAndLog } from './flows';
import { branded, ownerReport } from './messages';

export const OWNER_REPORT_KIND = 'owner_report';
/** Reports go out from this hour of the company's own morning. */
export const REPORT_HOUR = 7;
const EVERY_MS = 15 * 60_000;

/** Whether this person gets the report today: "daily", or "weekly" on a Monday. */
export function wantsReport(choice: string, isOwner: boolean, day: string): 'daily' | 'weekly' | null {
  const resolved = choice === 'auto' ? (isOwner ? 'daily' : 'none') : choice;
  if (resolved === 'daily') return 'daily';
  if (resolved === 'weekly' && new Date(`${day}T12:00:00Z`).getUTCDay() === 1) return 'weekly';
  return null;
}

/** What an owner who is away needs: yesterday's money and rooms, today's house, and what needs them. */
export async function buildFor(actor: Actor, today: string, weekly: boolean) {
  const from = addDays(today, weekly ? -7 : -1);
  const to = addDays(today, -1);
  const past = await inCompany(actor.companyId, async (tx) => {
    const visible = await visiblePropertyIds(tx, actor);
    const ids = propertiesWith(actor.access, 'money:reports', visible);
    if (!ids.length) return null;
    const names = await tx.select({ id: t.properties.id, name: t.properties.name }).from(t.properties);
    const properties = [];
    for (const id of ids) {
      const r = await periodReport(tx, actor, id, from, to);
      properties.push({
        id,
        name: names.find((n) => n.id === id)?.name ?? '',
        occupancy: r.occupancyPercent,
        nightsSold: r.roomNightsSold,
        nightsAvailable: r.roomNightsAvailable,
        averageRate: r.averageRate,
        income: r.incomeTotal,
        received: r.days.reduce((n, d) => n + d.payments, 0),
        receivedBy: r.paymentsByMethod
          .filter((x) => x.amount > 0)
          .map((x) => ({ label: PAYMENT_METHOD_LABEL[x.method], amount: x.amount })),
        expenses: r.expensesTotal,
      });
    }
    const alerts: string[] = [];
    const owed = await buildReport(tx, actor, 'receivables', { from, to, day: to, propertyId: null }).catch(() => null);
    const old = owed?.figures.find((f) => f.label === 'Over 60 days');
    if (old && old.value > 0)
      alerts.push('Some guests or companies have owed money for over 60 days. See the Owed report.');
    return { properties, alerts };
  });
  if (!past) return null;
  // The house this morning and what needs the owner: the same as their Today screen.
  const now = await todayView(actor, null);
  const properties = past.properties.map((p) => {
    const here = now.properties.find((x) => x.propertyId === p.id);
    return {
      ...p,
      now: here?.rooms
        ? {
            occupied: here.rooms.occupied,
            total: here.rooms.total,
            arrivals: here.rooms.arrivals.length,
            departures: here.rooms.departures.length,
            owedInHouse: here.money?.unpaidInHouse ?? 0,
          }
        : null,
    };
  });
  const attention = now.alerts.filter((a) => a.kind !== 'no_shift').map((a) => `${a.title}. ${a.detail}`);
  return { from, to, properties, alerts: [...attention, ...past.alerts] };
}

/** "Wednesday 2 December", the way a person writes a day. */
function longDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

/** One pass: every person whose morning has come and who has not had today's report yet. */
export async function sendOwnerReports(now: Date = new Date()): Promise<number> {
  const companies = await asPlatform(PLATFORM_REASON.email, (tx) =>
    tx
      .select({
        id: t.companies.id,
        name: t.companies.name,
        timezone: t.companies.timezone,
        currency: t.companies.currency,
      })
      .from(t.companies)
      .where(ne(t.companies.status, 'suspended')),
  );
  let sent = 0;
  for (const company of companies) {
    const local = zonedNow(company.timezone, now);
    if (Number(local.time.slice(0, 2)) < REPORT_HOUR) continue;
    const people = await inCompany(company.id, (tx) =>
      tx
        .select({ id: t.users.id, name: t.users.name, email: t.users.email, preferences: t.users.preferences })
        .from(t.users)
        .where(and(eq(t.users.companyId, company.id), eq(t.users.status, 'active'))),
    );
    for (const person of people) {
      try {
        const actor = await inCompany(company.id, (tx) => loadActor(tx, person.id, company.id));
        const which = wantsReport(readPreferences(person.preferences).emailReports, actor.access.isOwner, local.day);
        if (!which) continue;
        const already = await inCompany(company.id, (tx) =>
          tx
            .select({ id: t.emailLog.id })
            .from(t.emailLog)
            .where(
              and(
                eq(t.emailLog.userId, person.id),
                eq(t.emailLog.kind, OWNER_REPORT_KIND),
                eq(t.emailLog.day, local.day),
              ),
            ),
        );
        if (already.length) continue;
        const data = await buildFor(actor, local.day, which === 'weekly');
        if (!data) continue;
        const m = ownerReport({
          name: person.name,
          companyName: company.name,
          period: data.from === data.to ? longDay(data.to) : `${longDay(data.from)} to ${longDay(data.to)}`,
          weekly: which === 'weekly',
          currency: company.currency,
          link: `${env().APP_URL}/reports`,
          properties: data.properties,
          alerts: data.alerts,
        });
        // Logged as tried even when it failed, so a broken address is not mailed every 15 minutes.
        const r = await sendAndLog(
          company.id,
          OWNER_REPORT_KIND,
          { to: person.email, ...branded(m, readSettings(actor.company.settings).brandColor) },
          { userId: person.id, day: local.day },
        );
        if (r.ok) sent += 1;
      } catch (err) {
        logger.error({ err: String(err), companyId: company.id }, 'Owner report failed');
      }
    }
  }
  return sent;
}

/** Starts the in-process timer. One server only: a second one would be stopped by the log check. */
export function startOwnerReports(): () => void {
  const run = () =>
    void sendOwnerReports().catch((err: unknown) => logger.error({ err: String(err) }, 'Owner reports'));
  const first = setTimeout(run, 30_000);
  const timer = setInterval(run, EVERY_MS);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

/**
 * Sends the caller the report now, as it would go tomorrow morning, so an owner can see what
 * they will get. Logged as a sample: it never stops the scheduled report.
 */
export async function sendOwnerReportNow(actor: Actor): Promise<{ ok: boolean; to: string; error?: string }> {
  const local = zonedNow(actor.company.timezone);
  const [person] = await inCompany(actor.companyId, (tx) =>
    tx.select({ name: t.users.name, email: t.users.email }).from(t.users).where(eq(t.users.id, actor.userId)),
  );
  const data = await buildFor(actor, local.day, false);
  if (!person || !data) return { ok: false, to: person?.email ?? '', error: 'forbidden' };
  const m = ownerReport({
    name: person.name,
    companyName: actor.company.name,
    period: longDay(data.to),
    weekly: false,
    currency: actor.company.currency,
    link: `${env().APP_URL}/reports`,
    properties: data.properties,
    alerts: data.alerts,
  });
  const r = await sendAndLog(
    actor.companyId,
    'owner_report_sample',
    { to: person.email, ...branded(m, readSettings(actor.company.settings).brandColor) },
    { userId: actor.userId, day: local.day },
  );
  return r.ok ? { ok: true, to: person.email } : { ok: false, to: person.email, error: r.error };
}
