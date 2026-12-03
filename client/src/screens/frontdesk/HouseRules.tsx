import type { rulesAcceptance } from '../../contracts';
import { useEffect, useRef } from 'react';
import type { z } from 'zod';
import { SignaturePad, type SignaturePadHandle } from '../../components/SignaturePad';
import { Banner, Segmented, TextField } from '../../components/ui';
import { api, sendPicture } from '../../lib/api';
import s from './HouseRules.module.css';

export type RulesWay = 'drawn' | 'typed' | 'email';
export interface RulesChoice {
  way: RulesWay;
  name: string;
  /** Something was drawn in the signature box. */
  inked: boolean;
}

export const emptyRules = (name = ''): RulesChoice => ({ way: 'drawn', name, inked: false });

/** What is missing before the guest has accepted, or null when it is complete. */
export function rulesProblem(c: RulesChoice, guestEmail: string | null): string | null {
  if (c.way === 'email') return guestEmail ? null : 'The guest has no email address. Add one, or let them sign.';
  if (c.name.trim().length < 2) return 'Type the guest’s full name';
  if (c.way === 'drawn' && !c.inked) return 'Ask the guest to sign in the box';
  return null;
}

/** The acceptance as the server takes it. */
export function rulesBody(c: RulesChoice): z.infer<typeof rulesAcceptance> {
  return c.way === 'email' ? { method: 'email' } : { method: c.way, signedName: c.name.trim() };
}

/**
 * After the stay is saved: the drawn signature goes up, or the rules go out by email.
 * Returns a sentence for the person at the desk that says what really happened.
 */
export async function finishRules(
  stayId: string,
  c: RulesChoice,
  pad: SignaturePadHandle | null,
): Promise<{ ok: boolean; message: string }> {
  if (c.way === 'drawn') {
    const blob = await pad?.toBlob();
    if (!blob) return { ok: false, message: 'The signature was not kept. The typed name stands.' };
    const r = await sendPicture(`/api/files/signature/${stayId}`, blob);
    return r.ok
      ? { ok: true, message: 'Signature kept with the stay.' }
      : { ok: false, message: `The signature was not kept: ${r.error} The typed name stands.` };
  }
  if (c.way === 'email') {
    const r = await api.post<{ to: string }>(`/api/stays/${stayId}/email`, { kind: 'rules' });
    return r.ok
      ? { ok: true, message: `House rules sent to ${r.data.to}.` }
      : { ok: false, message: `The house rules email was not sent: ${r.error}` };
  }
  return { ok: true, message: '' };
}

/** The house rules and the three ways to accept them: sign, type the name, or email a copy. */
export function HouseRulesStep({
  rules,
  choice,
  onChange,
  guestEmail,
  padRef,
  required,
  error,
}: {
  rules: string;
  choice: RulesChoice;
  onChange: (c: RulesChoice) => void;
  guestEmail: string | null;
  padRef: React.RefObject<SignaturePadHandle | null>;
  required: boolean;
  error?: string | null;
}) {
  const keep = useRef(choice);
  useEffect(() => {
    keep.current = choice;
  });
  return (
    <div className={s.step}>
      <div className={s.rules} tabIndex={0} aria-label="House rules">
        {rules.split('\n').map((line, i) => (
          <p key={i}>{line || ' '}</p>
        ))}
      </div>
      <Segmented<RulesWay>
        label="How the guest accepts"
        value={choice.way}
        onChange={(way) => onChange({ ...choice, way })}
        options={[
          { value: 'drawn', label: 'Sign on the screen' },
          { value: 'typed', label: 'Type the name' },
          { value: 'email', label: 'Email a copy' },
        ]}
      />
      {choice.way !== 'email' ? (
        <TextField
          label="Guest's full name"
          hint={choice.way === 'typed' ? 'Typing the name stands for the signature.' : undefined}
          value={choice.name}
          onChange={(e) => onChange({ ...choice, name: e.target.value })}
        />
      ) : null}
      {choice.way === 'drawn' ? (
        <SignaturePad ref={padRef} label="Signature box" onInk={(inked) => onChange({ ...keep.current, inked })} />
      ) : null}
      {choice.way === 'email' ? (
        guestEmail ? (
          <p className={s.note}>
            A copy of the house rules goes to <strong>{guestEmail}</strong> once the guest is checked in.
          </p>
        ) : (
          <Banner tone="warn">The guest has no email address. Add one in the guest step, or let them sign.</Banner>
        )
      ) : null}
      {!required ? <p className={s.note}>Accepting the rules is optional at this guesthouse.</p> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
    </div>
  );
}
