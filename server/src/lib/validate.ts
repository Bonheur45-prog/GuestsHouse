import type { z } from 'zod';
import { AppError } from './errors';

/** Checks a value against a contract schema; a failure lists each bad field in plain words. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    fields[key] ??= issue.message;
  }
  throw new AppError('bad_request', fields);
}
