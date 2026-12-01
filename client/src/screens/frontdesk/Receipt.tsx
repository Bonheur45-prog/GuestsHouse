import { effectiveSettings, PAYMENT_METHOD_LABEL, type StayDetail } from '../../contracts';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { dateTimeLabel, dayLabel, money } from '../../lib/format';
import { useMe } from '../../lib/session';
import { Picture } from '../../components/Picture';

/** The guest's bill as a printable page (or "Save as PDF" from the print window). */
export function Receipt({ stay, onDone }: { stay: StayDetail; onDone: () => void }) {
  const me = useMe();
  const settings = effectiveSettings(me.view.company?.settings, me.property?.settings);
  useEffect(() => {
    const t = setTimeout(() => {
      window.print();
      onDone();
    }, 50);
    return () => clearTimeout(t);
  }, [onDone]);
  const live = stay.folio.charges.filter((c) => !c.voidedAt);
  const paid = stay.folio.payments.filter((p) => !p.voidedAt);
  const vat = live.reduce((s, c) => s + c.vatAmount, 0);
  return createPortal(
    <div className="print-only" style={{ fontFamily: 'var(--font-body)', color: 'black', padding: 24, maxWidth: 640 }}>
      <style>{`@media screen { .print-only { display: none } } @media print { body > *:not(.print-only) { display: none !important } .print-only { display: block } }`}</style>
      {me.view.company?.logo ? (
        <Picture
          kind="logo"
          id={me.view.company.id}
          token={me.view.company.logo}
          alt=""
          style={{ width: 'auto', height: 56, objectFit: 'contain', marginBottom: 8 }}
        />
      ) : null}
      <h1 style={{ fontSize: 22, color: me.view.company?.settings.brandColor ? 'var(--brand)' : undefined }}>
        {me.view.company?.name}
      </h1>
      <p>{me.property?.name}</p>
      {settings.receiptHeader ? <p style={{ whiteSpace: 'pre-line' }}>{settings.receiptHeader}</p> : null}
      {settings.taxNumber && me.view.access?.modules.includes('tax') ? <p>TIN {settings.taxNumber}</p> : null}
      <hr />
      <p>
        <strong>{stay.guestName}</strong>, room {stay.roomNumber}
        <br />
        {dayLabel(stay.arrival, true)} to {dayLabel(stay.departure, true)}
      </p>
      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12 }}>
        <tbody>
          {live.map((c) => (
            <tr key={c.id}>
              <td style={{ padding: '4px 0' }}>{c.description}</td>
              <td style={{ textAlign: 'right' }}>{money(c.amount, stay.currency)}</td>
            </tr>
          ))}
          <tr>
            <td style={{ paddingTop: 8 }}>
              <strong>Total</strong>
            </td>
            <td style={{ textAlign: 'right', paddingTop: 8 }}>
              <strong>{money(stay.folio.totalCharges, stay.currency)}</strong>
            </td>
          </tr>
          {vat ? (
            <tr>
              <td>Of which VAT</td>
              <td style={{ textAlign: 'right' }}>{money(vat, stay.currency)}</td>
            </tr>
          ) : null}
          {paid.map((p) => (
            <tr key={p.id}>
              <td>
                Paid by {PAYMENT_METHOD_LABEL[p.method]}, {dateTimeLabel(p.createdAt)}
              </td>
              <td style={{ textAlign: 'right' }}>−{money(p.amount, stay.currency)}</td>
            </tr>
          ))}
          <tr>
            <td style={{ paddingTop: 8 }}>
              <strong>{stay.folio.balance > 0 ? 'Still owed' : 'Balance'}</strong>
            </td>
            <td style={{ textAlign: 'right', paddingTop: 8 }}>
              <strong>{money(stay.folio.balance, stay.currency)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
      {/* TODO: official EBM receipts need the RRA integration; this bill is not an EBM receipt. */}
      <p style={{ marginTop: 16 }}>{settings.receiptFooter}</p>
    </div>,
    document.body,
  );
}
