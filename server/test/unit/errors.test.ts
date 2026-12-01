import { ERROR } from '../../src/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/errors';
import { parse } from '../../src/lib/validate';
import { stayBody } from '../../src/contracts';

describe('errors and validation', () => {
  it('gives every error a status and a message for people', () => {
    for (const [code, e] of Object.entries(ERROR)) {
      expect(e.status, code).toBeGreaterThanOrEqual(400);
      expect(e.message.length, code).toBeGreaterThan(10);
    }
  });
  it('lists each bad field in plain words and refuses unknown fields', () => {
    try {
      parse(stayBody, { id: 'x', roomId: 'y', arrival: '2026-1-1', checkInNow: true, admin: true });
      throw new Error('should fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const fields = (error as AppError).fields!;
      expect(fields.id).toBe('Not a valid id');
      expect(fields.arrival).toContain('2026-12-01');
      expect(Object.keys(fields).join(' ')).toContain('departure');
    }
  });
});
