import s from './Stock.module.css';

const TICKS = 12;
export const qty = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString('en', { maximumFractionDigits: 3 });

/**
 * StockPro's notched ruler: ticks fill from the left as stock grows, green when healthy and red
 * at or below the order level. The number is always written next to it, so colour is never alone.
 */
export function StockGauge({ quantity, lowLevel, unit }: { quantity: number; lowLevel: number; unit: string }) {
  const ceiling = Math.max(lowLevel * 3, quantity, 10);
  const filled = Math.round(Math.max(0, Math.min(1, quantity / ceiling)) * TICKS);
  const status = quantity <= 0 ? 'out' : lowLevel > 0 && quantity <= lowLevel ? 'low' : 'healthy';
  return (
    <div className={s.gauge}>
      <div className={s.ticks} data-status={status} aria-hidden>
        {Array.from({ length: TICKS }, (_, i) => (
          <span key={i} className={s.tick} data-filled={i < filled} />
        ))}
      </div>
      <span className={s.gaugeLabel} data-status={status}>
        {qty(quantity)} {unit}
        {status === 'low' ? ', low' : status === 'out' ? ', none left' : ''}
      </span>
    </div>
  );
}
