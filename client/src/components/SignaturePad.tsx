import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Button } from './ui';
import s from './SignaturePad.module.css';

export interface SignaturePadHandle {
  /** The signature as a PNG, or null when nothing was drawn. */
  toBlob: () => Promise<Blob | null>;
}

/** A box the guest signs in with a finger or a pen. Kept on the device until the stay is saved. */
export const SignaturePad = forwardRef<SignaturePadHandle, { onInk: (hasInk: boolean) => void; label: string }>(
  function SignaturePad({ onInk, label }, ref) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const drawing = useRef(false);
    const [ink, setInk] = useState(false);

    // A sharp line on every screen: the drawing surface follows the screen's pixel density.
    useEffect(() => {
      const c = canvas.current!;
      const ratio = window.devicePixelRatio || 1;
      c.width = c.clientWidth * ratio;
      c.height = c.clientHeight * ratio;
      const ctx = c.getContext('2d')!;
      ctx.scale(ratio, ratio);
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = getComputedStyle(c).color;
    }, []);

    useImperativeHandle(ref, () => ({
      toBlob: () =>
        new Promise((resolve) => {
          if (!ink || !canvas.current) return resolve(null);
          canvas.current.toBlob((b) => resolve(b), 'image/png');
        }),
    }));

    const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top] as const;
    };
    const mark = (has: boolean) => {
      setInk(has);
      onInk(has);
    };

    return (
      <div className={s.wrap}>
        <canvas
          ref={canvas}
          className={s.pad}
          aria-label={label}
          role="img"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = true;
            const ctx = e.currentTarget.getContext('2d')!;
            const [x, y] = point(e);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + 0.1, y + 0.1);
            ctx.stroke();
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const ctx = e.currentTarget.getContext('2d')!;
            const [x, y] = point(e);
            ctx.lineTo(x, y);
            ctx.stroke();
            if (!ink) mark(true);
          }}
          onPointerUp={() => (drawing.current = false)}
          onPointerCancel={() => (drawing.current = false)}
        />
        <div className={s.foot}>
          <span className={s.line}>The guest signs in the box with a finger or a pen</span>
          <Button
            size="small"
            variant="ghost"
            disabled={!ink}
            onClick={() => {
              const c = canvas.current!;
              c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
              mark(false);
            }}
          >
            Clear
          </Button>
        </div>
      </div>
    );
  },
);
