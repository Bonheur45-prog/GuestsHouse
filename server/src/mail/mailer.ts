import { env } from '../config/env';
import { logger } from '../config/logger';

export interface Mail {
  to: string;
  toName?: string | undefined;
  subject: string;
  text: string;
  html: string;
  attachments?: { name: string; content: Buffer }[] | undefined;
}

export type SendResult = { ok: true; id: string | null } | { ok: false; error: string; notSetUp?: boolean };

/** The one way out for email. Sending never throws: the caller gets what happened. */
export interface Mailer {
  send(mail: Mail): Promise<SendResult>;
}

/** Brevo's transactional email API. */
class BrevoMailer implements Mailer {
  constructor(
    private apiKey: string,
    private from: { email: string; name: string },
  ) {}
  async send(mail: Mail): Promise<SendResult> {
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': this.apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: this.from,
          to: [{ email: mail.to, ...(mail.toName ? { name: mail.toName } : {}) }],
          subject: mail.subject,
          textContent: mail.text,
          htmlContent: mail.html,
          ...(mail.attachments?.length
            ? { attachment: mail.attachments.map((a) => ({ name: a.name, content: a.content.toString('base64') })) }
            : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        return { ok: false, error: `Brevo ${res.status}: ${body.message ?? 'refused'}` };
      }
      const body = (await res.json().catch(() => ({}))) as { messageId?: string };
      return { ok: true, id: body.messageId ?? null };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Could not reach Brevo' };
    }
  }
}

/** Used when no Brevo key is set: nothing leaves, and the caller is told so. */
class NotSetUpMailer implements Mailer {
  async send(mail: Mail): Promise<SendResult> {
    logger.info({ subject: mail.subject }, 'Email not sent: BREVO_API_KEY is not set');
    return { ok: false, error: 'Email is not set up on this server yet.', notSetUp: true };
  }
}

/** Tests: keeps every message in memory, like a fake mail server. */
export class MemoryMailer implements Mailer {
  sent: Mail[] = [];
  fail = false;
  async send(mail: Mail): Promise<SendResult> {
    if (this.fail) return { ok: false, error: 'Test mail server refused' };
    this.sent.push(mail);
    return { ok: true, id: `test-${this.sent.length}` };
  }
}

let current: Mailer | null = null;

export function mailer(): Mailer {
  if (current) return current;
  const e = env();
  current =
    e.NODE_ENV === 'test'
      ? new MemoryMailer()
      : e.BREVO_API_KEY
        ? new BrevoMailer(e.BREVO_API_KEY, { email: e.MAIL_FROM_EMAIL, name: e.MAIL_FROM_NAME })
        : new NotSetUpMailer();
  return current;
}

/** Tests only: the fake mail server. */
export function testMailbox(): MemoryMailer {
  const m = mailer();
  if (!(m instanceof MemoryMailer)) throw new Error('Not in tests');
  return m;
}
