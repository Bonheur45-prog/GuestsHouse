import { X } from '@phosphor-icons/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './ui';
import s from './Panel.module.css';

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

/**
 * The side panel. Most work happens here, on top of the screen it belongs to, so a
 * receptionist never loses their place on the board. On a phone it rises from the bottom.
 */
export function Panel({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
  headerExtra,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  headerExtra?: ReactNode;
}) {
  useEscape(onClose);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return createPortal(
    <>
      <div className={s.backdrop} onClick={onClose} aria-hidden />
      <div
        ref={ref}
        tabIndex={-1}
        className={`${s.panel} ${wide ? s.wide : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
      >
        <div className={s.head}>
          <div className={s.headText}>
            <h2 className={s.title}>{title}</h2>
            {subtitle ? <div className={s.subtitle}>{subtitle}</div> : null}
          </div>
          {headerExtra}
          <Button variant="ghost" iconOnly icon={<X size={20} weight="bold" />} onClick={onClose}>
            Close
          </Button>
        </div>
        <div className={s.body}>{children}</div>
        {footer ? <div className={s.foot}>{footer}</div> : null}
      </div>
    </>,
    document.body,
  );
}

export function Dialog({
  title,
  children,
  actions,
  onClose,
}: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
  onClose: () => void;
}) {
  useEscape(onClose);
  return createPortal(
    <>
      <div className={s.dialogBackdrop} onClick={onClose} aria-hidden />
      <div className={s.dialog} role="dialog" aria-modal="true" aria-label={title}>
        <h2 style={{ fontSize: 'var(--text-xl)' }}>{title}</h2>
        {children}
        <div className={s.dialogActions}>{actions}</div>
      </div>
    </>,
    document.body,
  );
}
