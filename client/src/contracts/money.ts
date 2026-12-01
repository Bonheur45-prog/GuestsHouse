/**
 * Money is always a whole number in the currency's smallest unit (for RWF, one franc),
 * with the currency stored next to it. Never a float.
 */

export function formatMoney(amount: number, currency = 'RWF'): string {
  const sign = amount < 0 ? '-' : '';
  const digits = Math.abs(Math.trunc(amount))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${currency} ${digits}`;
}

/**
 * The VAT inside or on top of an amount, rounded to a whole unit.
 * With prices that include VAT: vat = amount * rate / (100 + rate).
 */
export function vatOf(amount: number, ratePercent: number, pricesIncludeVat: boolean): number {
  if (ratePercent <= 0) return 0;
  const raw = pricesIncludeVat ? (amount * ratePercent) / (100 + ratePercent) : (amount * ratePercent) / 100;
  return Math.round(raw);
}

/** Splits a total evenly across n parts, giving the leftover units to the first parts. */
export function splitEvenly(total: number, parts: number): number[] {
  const base = Math.floor(total / parts);
  const rest = total - base * parts;
  return Array.from({ length: parts }, (_, i) => base + (i < rest ? 1 : 0));
}
