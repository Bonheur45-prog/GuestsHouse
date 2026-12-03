import { brandPalette, formatMoney } from '../contracts';

/** Every value put into HTML goes through this. */
export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface Message {
  subject: string;
  text: string;
  html: string;
}

/** One simple, white layout with the brand colour; works in every mail app. */
function layout(title: string, body: string, footer: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f7f9fc;font-family:Arial,Helvetica,sans-serif;color:#0d2a63">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f9fc;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #d9e1ee;border-radius:12px">
<tr><td style="padding:24px 28px 8px"><div style="font-size:12px;color:#5b6b86;letter-spacing:.04em">${esc(footer)}</div>
<h1 style="margin:8px 0 0;font-size:22px;color:#0d2a63">${esc(title)}</h1></td></tr>
<tr><td style="padding:8px 28px 28px;font-size:15px;line-height:1.55">${body}</td></tr>
</table>
<p style="font-size:12px;color:#8a97ad;margin:16px 0 0">Sent by GuestsHouse for ${esc(footer)}.</p>
</td></tr></table></body></html>`;
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#0b3a8f;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;display:inline-block">${esc(label)}</a></p>`;
}

function rows(lines: [string, string][]): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:12px 0">${lines
    .map(
      ([a, b], i) =>
        `<tr><td style="padding:8px 0;border-top:${i ? '1px solid #e5ebf4' : '0'}">${esc(a)}</td><td align="right" style="padding:8px 0;border-top:${i ? '1px solid #e5ebf4' : '0'};font-weight:bold;white-space:nowrap">${esc(b)}</td></tr>`,
    )
    .join('')}</table>`;
}

export function invitation(p: {
  name: string;
  companyName: string;
  inviterName: string;
  link: string;
  days: number;
}): Message {
  const subject = `${p.inviterName} invited you to ${p.companyName} on GuestsHouse`;
  return {
    subject,
    text: `Hello ${p.name},\n\n${p.inviterName} added you to ${p.companyName} on GuestsHouse. Choose your password here:\n${p.link}\n\nThe link works once and ends in ${p.days} days.`,
    html: layout(
      `Welcome, ${p.name.split(' ')[0]}`,
      `<p>${esc(p.inviterName)} added you to <strong>${esc(p.companyName)}</strong> on GuestsHouse.</p>${button(p.link, 'Choose my password')}<p style="color:#5b6b86;font-size:13px">The link works once and ends in ${p.days} days. If you did not expect this, you can ignore it.</p>`,
      p.companyName,
    ),
  };
}

export function passwordReset(p: { name: string; link: string; minutes: number }): Message {
  return {
    subject: 'Choose a new GuestsHouse password',
    text: `Hello ${p.name},\n\nSomeone asked to change the password of your GuestsHouse account. If it was you, choose a new one here:\n${p.link}\n\nThe link works once and ends in ${p.minutes} minutes. If it was not you, ignore this email: your password stays the same.`,
    html: layout(
      'Choose a new password',
      `<p>Someone asked to change the password of your GuestsHouse account. If it was you:</p>${button(p.link, 'Choose a new password')}<p style="color:#5b6b86;font-size:13px">The link works once and ends in ${p.minutes} minutes. If it was not you, ignore this email: your password stays the same.</p>`,
      'GuestsHouse',
    ),
  };
}

export function bookingConfirmation(p: {
  guestName: string;
  companyName: string;
  propertyName: string;
  roomType: string;
  arrival: string;
  departure: string;
  nights: number;
  total: number;
  paid: number;
  currency: string;
  checkInTime: string;
  checkOutTime: string;
  phone: string | null;
  reference: string;
  /** The house rules, when the guest accepts them by email. */
  houseRules?: string | null;
}): Message {
  const rules = p.houseRules?.trim() || null;
  const lines: [string, string][] = [
    ['Arrival', `${p.arrival}, from ${p.checkInTime}`],
    ['Departure', `${p.departure}, by ${p.checkOutTime}`],
    ['Room', p.roomType],
    ['Nights', String(p.nights)],
    ['Price', formatMoney(p.total, p.currency)],
    ...(p.paid ? ([['Paid', formatMoney(p.paid, p.currency)]] as [string, string][]) : []),
  ];
  const rulesText = rules ? `\n\nHouse rules\n${rules}\n\nBy staying with us you accept these rules.` : '';
  const rulesHtml = rules
    ? `<h2 style="font-size:16px;margin:24px 0 8px">House rules</h2><p>${esc(rules).replace(/\n/g, '<br>')}</p><p>By staying with us you accept these rules.</p>`
    : '';
  return {
    subject: rules ? `Your stay at ${p.propertyName} and our house rules` : `Your stay at ${p.propertyName} is booked`,
    text: `Hello ${p.guestName},\n\nYour stay at ${p.propertyName} is booked (${p.reference}).\n${lines.map(([a, b]) => `${a}: ${b}`).join('\n')}${rulesText}\n${p.phone ? `\nQuestions? Call ${p.phone}.` : ''}\n\nSee you soon,\n${p.companyName}`,
    html: layout(
      `See you soon, ${p.guestName.split(' ')[0]}`,
      `<p>Your stay at <strong>${esc(p.propertyName)}</strong> is booked. Your reference is <strong>${esc(p.reference)}</strong>.</p>${rows(lines)}${rulesHtml}${p.phone ? `<p>Questions? Call <a href="tel:${esc(p.phone)}" style="color:#0b3a8f">${esc(p.phone)}</a>.</p>` : ''}`,
      p.companyName,
    ),
  };
}

export function receipt(p: {
  guestName: string;
  companyName: string;
  propertyName: string;
  room: string;
  arrival: string;
  departure: string;
  lines: { description: string; amount: number }[];
  payments: { method: string; amount: number; day: string }[];
  total: number;
  paid: number;
  vat: number;
  currency: string;
  taxNumber: string | null;
}): Message {
  const m = (n: number) => formatMoney(n, p.currency);
  const charged: [string, string][] = p.lines.map((l) => [l.description, m(l.amount)]);
  const paid: [string, string][] = p.payments.map((x) => [`${x.method}, ${x.day}`, m(x.amount)]);
  const balance = p.total - p.paid;
  const notEbm = 'This receipt is not an EBM invoice.';
  return {
    subject: `Your receipt from ${p.propertyName}`,
    text: `Hello ${p.guestName},\n\nThank you for staying at ${p.propertyName}, room ${p.room}, ${p.arrival} to ${p.departure}.\n\n${charged.map(([a, b]) => `${a}: ${b}`).join('\n')}\nTotal: ${m(p.total)}${p.vat ? ` (VAT ${m(p.vat)})` : ''}\n\nPaid:\n${paid.map(([a, b]) => `${a}: ${b}`).join('\n') || 'Nothing yet'}\n${balance > 0 ? `Still to pay: ${m(balance)}` : 'Paid in full.'}\n\n${p.companyName}${p.taxNumber ? `, TIN ${p.taxNumber}` : ''}. ${notEbm}`,
    html: layout(
      'Thank you for staying with us',
      `<p>${esc(p.guestName)}, room ${esc(p.room)}, ${esc(p.arrival)} to ${esc(p.departure)}.</p>${rows([...charged, ['Total', m(p.total)]])}${p.vat ? `<p style="color:#5b6b86;font-size:13px">Of which VAT ${esc(m(p.vat))}.</p>` : ''}<h2 style="font-size:16px;margin:20px 0 0">Paid</h2>${paid.length ? rows(paid) : '<p>Nothing yet.</p>'}<p style="font-weight:bold">${balance > 0 ? `Still to pay: ${esc(m(balance))}` : 'Paid in full.'}</p><p style="color:#5b6b86;font-size:12px">${esc(p.companyName)}${p.taxNumber ? `, TIN ${esc(p.taxNumber)}` : ''}. ${notEbm}</p>`,
      p.companyName,
    ),
  };
}

export interface OwnerReportProperty {
  name: string;
  occupancy: number;
  nightsSold?: number;
  nightsAvailable?: number;
  averageRate?: number;
  income: number;
  received: number;
  receivedBy?: { label: string; amount: number }[];
  expenses: number;
  /** The house this morning, for people who see the front desk. */
  now?: { occupied: number; total: number; arrivals: number; departures: number; owedInHouse: number } | null;
}

/**
 * The owner's report: yesterday's money and rooms, the house this morning, and what needs
 * them. Written for an owner who is away: everything that matters, nothing to click first.
 */
export function ownerReport(p: {
  name: string;
  companyName: string;
  period: string;
  weekly: boolean;
  currency: string;
  link: string;
  properties: OwnerReportProperty[];
  alerts: string[];
}): Message {
  const m = (n: number) => formatMoney(n, p.currency);
  const sum = (k: 'income' | 'received' | 'expenses') => p.properties.reduce((n, x) => n + x[k], 0);
  const title = p.weekly ? 'Your week' : 'Your day';
  const when = p.weekly ? 'last week' : 'yesterday';
  const sold = (x: OwnerReportProperty) =>
    x.nightsAvailable
      ? `${x.nightsSold ?? 0} of ${x.nightsAvailable} room nights sold (${x.occupancy}%)`
      : `${x.occupancy}% rooms sold`;
  const received = (x: OwnerReportProperty) =>
    x.receivedBy?.length ? x.receivedBy.map((r) => `${r.label} ${m(r.amount)}`).join(', ') : m(x.received);
  const nowLine = (x: OwnerReportProperty) =>
    x.now
      ? `${x.now.occupied} of ${x.now.total} rooms in use, ${x.now.arrivals} arriving, ${x.now.departures} leaving today${x.now.owedInHouse ? `, guests in the house owe ${m(x.now.owedInHouse)}` : ''}`
      : null;

  const textProps = p.properties
    .map((x) =>
      [
        `${x.name}`,
        `  ${sold(x)}${x.averageRate ? `, average ${m(x.averageRate)} a night` : ''}`,
        `  Income ${m(x.income)}, received ${received(x)}, expenses ${m(x.expenses)}`,
        nowLine(x) ? `  This morning: ${nowLine(x)}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');

  const htmlProps = p.properties
    .map(
      (x) =>
        `<h2 style="font-size:16px;margin:24px 0 0">${esc(x.name)}</h2>${rows([
          ['Rooms sold', sold(x)],
          ...(x.averageRate ? ([['Average price a night', m(x.averageRate)]] as [string, string][]) : []),
          ['Income', m(x.income)],
          ['Received', received(x)],
          ['Expenses', m(x.expenses)],
        ])}${nowLine(x) ? `<p style="margin:4px 0 0;color:#5b6b86">This morning: ${esc(nowLine(x)!)}</p>` : ''}`,
    )
    .join('');

  return {
    subject: `${p.companyName}: ${when}, ${m(sum('income'))} income, ${m(sum('received'))} received${p.alerts.length ? `, ${p.alerts.length} to look at` : ''}`,
    text: `${title} at ${p.companyName}, ${p.period}\n\nIncome ${m(sum('income'))}, received ${m(sum('received'))}, expenses ${m(sum('expenses'))}.\n\n${textProps}\n${p.alerts.length ? `\nNeeds you:\n${p.alerts.map((a) => `- ${a}`).join('\n')}\n` : '\nNothing needs you today.\n'}\nOpen GuestsHouse: ${p.link}`,
    html: layout(
      `${title}, ${p.name.split(' ')[0]}`,
      `<p style="color:#5b6b86">${esc(p.period)}</p>${rows([
        ['Income', m(sum('income'))],
        ['Received', m(sum('received'))],
        ['Expenses', m(sum('expenses'))],
      ])}${
        p.alerts.length
          ? `<h2 style="font-size:16px;margin:20px 0 0;color:#c26a00">Needs you</h2><ul style="padding-left:20px">${p.alerts.map((a) => `<li style="margin:6px 0">${esc(a)}</li>`).join('')}</ul>`
          : '<p style="color:#0a7a48;font-weight:bold">Nothing needs you today.</p>'
      }${htmlProps}${button(p.link, 'Open GuestsHouse')}<p style="color:#5b6b86;font-size:12px">You get this ${p.weekly ? 'every Monday' : 'every morning'}. Change it in GuestsHouse, My account.</p>`,
      p.companyName,
    ),
  };
}

export function platformInvoice(p: {
  companyName: string;
  number: string;
  description: string;
  amount: number;
  currency: string;
  dueOn: string;
  howToPay: string;
  link: string;
  footer: string;
}): Message {
  const amount = formatMoney(p.amount, p.currency);
  const howHtml = p.howToPay
    ? `<p><strong>How to pay</strong><br>${esc(p.howToPay).replace(/\n/g, '<br>')}</p>`
    : '<p>Reply to this email to ask how to pay.</p>';
  return {
    subject: `GuestsHouse invoice ${p.number}: ${amount}, due ${p.dueOn}`,
    text: `Hello,\n\nInvoice ${p.number} for ${p.companyName}: ${p.description}.\nAmount: ${amount}\nDue: ${p.dueOn}\n\n${p.howToPay ? `How to pay:\n${p.howToPay}\n\n` : ''}Please put ${p.number} as the payment reference.\nSee your invoices: ${p.link}\n\n${p.footer}`,
    html: layout(
      `Invoice ${p.number}`,
      `${rows([
        ['For', p.description],
        ['Amount', amount],
        ['Due', p.dueOn],
      ])}${howHtml}<p>Please put <strong>${esc(p.number)}</strong> as the payment reference.</p>${button(p.link, 'See my invoices')}<p style="color:#5b6b86;font-size:13px">${esc(p.footer)}</p>`,
      p.companyName,
    ),
  };
}

export function platformPaymentReceived(p: {
  companyName: string;
  number: string;
  amount: number;
  currency: string;
  left: number;
  paidUntil: string | null;
}): Message {
  const amount = formatMoney(p.amount, p.currency);
  const left =
    p.left > 0
      ? `${formatMoney(p.left, p.currency)} is still to pay on this invoice.`
      : 'This invoice is paid in full.';
  const until = p.paidUntil ? ` GuestsHouse is paid until ${p.paidUntil}.` : '';
  return {
    subject: `Payment received: ${amount} for ${p.number}`,
    text: `Hello,\n\nWe received ${amount} from ${p.companyName} for invoice ${p.number}. ${left}${until}\n\nThank you.`,
    html: layout(
      'Payment received, thank you',
      `<p>We received <strong>${esc(amount)}</strong> for invoice ${esc(p.number)}.</p><p>${esc(left)}${esc(until)}</p>`,
      p.companyName,
    ),
  };
}

/**
 * The company's own colour on an email it sends to its guests or staff: the top band and the
 * button. GuestsHouse's own emails (invoices, password links) keep GuestsHouse's colours.
 */
export function branded(m: Message, hex: string | null | undefined): Message {
  if (!hex) return m;
  const p = brandPalette(hex);
  const html = m.html
    .replace(/background:#0b3a8f/g, `background:${p.brand}`)
    .replace(
      '<tr><td style="padding:24px 28px 8px">',
      `<tr><td style="height:6px;background:${p.brand};border-radius:12px 12px 0 0;font-size:0;line-height:0">&nbsp;</td></tr><tr><td style="padding:24px 28px 8px">`,
    );
  return { ...m, html };
}
