import { ERROR, type ErrorCode } from '@gh/contracts';

/**
 * A failure the person can act on. Throw it anywhere in a service; the error handler turns
 * it into `{ error, code }` with the right status. The message comes from the contracts so
 * the same words appear everywhere.
 */
export class AppError extends Error {
  override name = 'AppError';
  constructor(
    readonly code: ErrorCode,
    readonly fields?: Record<string, string>,
    message?: string,
  ) {
    super(message ?? ERROR[code].message);
  }
  get status(): number {
    return ERROR[this.code].status;
  }
}

export function fail(code: ErrorCode, fields?: Record<string, string>, message?: string): never {
  throw new AppError(code, fields, message);
}
