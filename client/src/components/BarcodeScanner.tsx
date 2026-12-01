import { Keyboard, Scan } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Dialog } from './Panel';
import { Banner, Button, TextField } from './ui';
import s from './BarcodeScanner.module.css';

/**
 * Reads a barcode with the camera (StockPro's scanner: html5-qrcode, loaded only when opened).
 * Typing the code is always there too, for a torn label, bad light or no camera.
 */
export function BarcodeScanner({ onDetected, onClose }: { onDetected: (code: string) => void; onClose: () => void }) {
  const viewId = `scan-${useId().replace(/:/g, '')}`;
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const found = useRef(onDetected);
  useEffect(() => {
    found.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    if (typing) return;
    let stop: (() => Promise<void>) | null = null;
    let cancelled = false;
    void import('html5-qrcode')
      .then(async ({ Html5Qrcode, Html5QrcodeSupportedFormats: F }) => {
        if (cancelled) return;
        const scanner = new Html5Qrcode(viewId, {
          formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.QR_CODE, F.ITF],
          verbose: false,
        });
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 260, height: 140 } },
          (code) => {
            void scanner.stop().catch(() => undefined);
            found.current(code.trim());
          },
          () => undefined,
        );
        stop = () => scanner.stop().catch(() => undefined);
        if (cancelled) void stop();
      })
      .catch(() => {
        if (!cancelled) {
          setError('The camera could not be opened. Type the code instead.');
          setTyping(true);
        }
      });
    return () => {
      cancelled = true;
      if (stop) void stop();
    };
  }, [typing, viewId]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (typed.trim()) onDetected(typed.trim());
  }

  return (
    <Dialog
      title="Scan a barcode"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Back</Button>
          {typing ? (
            <Button icon={<Scan size={18} />} onClick={() => setTyping(false)}>
              Use the camera
            </Button>
          ) : (
            <Button icon={<Keyboard size={18} />} onClick={() => setTyping(true)}>
              Type the code
            </Button>
          )}
        </>
      }
    >
      {error ? <Banner tone="warn">{error}</Banner> : null}
      {typing ? (
        <form onSubmit={submit} className={s.typed}>
          <TextField
            label="Barcode"
            inputMode="numeric"
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            hint="The numbers under the bars."
          />
          <Button type="submit" variant="primary" disabled={!typed.trim()}>
            Find
          </Button>
        </form>
      ) : (
        <>
          <div id={viewId} className={s.view} />
          <p className={s.hint}>Hold the barcode inside the frame. It is read by itself.</p>
        </>
      )}
    </Dialog>
  );
}
