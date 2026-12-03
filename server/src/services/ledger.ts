import { ACCOUNTS, newId, type AccountKey, type ChargeKind, type PaymentMethod } from '../contracts';
import { eq } from 'drizzle-orm';
import { t, type Tx } from '../data';

/**
 * THE ACCOUNTS. Every money event writes one balanced journal entry in the same
 * transaction as the event itself, so the accounts can never drift from the records.
 * Posted entries are never changed; cancelling an event posts the reverse entry.
 * The database refuses any entry whose debits and credits differ.
 */

export interface Line {
  account: AccountKey;
  debit?: number;
  credit?: number;
}

export function incomeAccount(kind: ChargeKind): AccountKey {
  if (kind === 'room' || kind === 'late_checkout' || kind === 'cancellation') return 'roomIncome';
  if (kind === 'food' || kind === 'room_service') return 'foodIncome';
  if (kind === 'drink') return 'drinkIncome';
  return 'otherIncome';
}

export function moneyAccount(method: PaymentMethod): AccountKey {
  if (method === 'cash') return 'cash';
  if (method === 'card') return 'card';
  if (method === 'bank') return 'bank';
  return 'mobile';
}

export async function post(
  tx: Tx,
  entry: {
    companyId: string;
    propertyId: string;
    day: string;
    source: string;
    sourceId: string;
    memo: string;
    lines: Line[];
    currency: string;
    reversesId?: string;
  },
): Promise<string> {
  const lines = entry.lines.filter((l) => (l.debit ?? 0) > 0 || (l.credit ?? 0) > 0);
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  if (debit !== credit) throw new Error(`Unbalanced entry for ${entry.source} (${debit} vs ${credit})`);
  if (!lines.length) return '';
  const id = newId();
  await tx.insert(t.journalEntries).values({
    id,
    companyId: entry.companyId,
    propertyId: entry.propertyId,
    day: entry.day,
    source: entry.source,
    sourceId: entry.sourceId,
    memo: entry.memo,
    reversesId: entry.reversesId ?? null,
  });
  for (const l of lines) {
    await tx.insert(t.journalLines).values({
      id: newId(),
      companyId: entry.companyId,
      entryId: id,
      account: ACCOUNTS[l.account].code,
      debit: l.debit ?? 0,
      credit: l.credit ?? 0,
      currency: entry.currency,
    });
  }
  return id;
}

/** Posts the exact opposite of every entry made for one source (a charge, a payment...). */
export async function reverse(tx: Tx, sourceId: string, day: string, memo: string): Promise<void> {
  const entries = await tx.select().from(t.journalEntries).where(eq(t.journalEntries.sourceId, sourceId));
  for (const e of entries.filter((x) => !x.reversesId)) {
    const lines = await tx.select().from(t.journalLines).where(eq(t.journalLines.entryId, e.id));
    const id = newId();
    await tx.insert(t.journalEntries).values({
      id,
      companyId: e.companyId,
      propertyId: e.propertyId,
      day,
      source: `${e.source}.void`,
      sourceId,
      memo,
      reversesId: e.id,
    });
    for (const l of lines) {
      await tx.insert(t.journalLines).values({
        id: newId(),
        companyId: l.companyId,
        entryId: id,
        account: l.account,
        debit: l.credit,
        credit: l.debit,
        currency: l.currency,
      });
    }
  }
}
