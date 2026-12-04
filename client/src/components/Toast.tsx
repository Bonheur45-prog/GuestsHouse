import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

/**
 * Short messages after an action. "Saved" only after the server said so; "Saved on this
 * device" when the action is waiting in the outbox.
 */
type Tone = 'ok' | 'queued' | 'error';
interface ToastItem {
  id: number;
  text: string;
  tone: Tone;
}

const Ctx = createContext<(text: string, tone?: Tone) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const show = useCallback((text: string, tone: Tone = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-2), { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'error' ? 6000 : 3500);
  }, []);
  return (
    <Ctx.Provider value={show}>
      {children}
      <div
        aria-live="polite"
        style={{
          position: 'fixed',
          zIndex: 60,
          left: '50%',
          bottom: 'calc(84px + env(safe-area-inset-bottom))',
          transform: 'translateX(-50%)',
          display: 'grid',
          gap: 8,
          width: 'min(420px, calc(100vw - 32px))',
        }}
      >
        {items.map((t) => (
          <div
            key={t.id}
            style={{
              padding: '12px 16px',
              borderRadius: 'var(--radius-md)',
              background:
                t.tone === 'error' ? 'var(--danger)' : t.tone === 'queued' ? 'var(--ochre-strong)' : 'var(--ink)',
              color: 'var(--on-ink)',
              fontWeight: 'var(--weight-bold)',
              boxShadow: 'var(--shadow-panel)',
            }}
          >
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  return useContext(Ctx);
}
