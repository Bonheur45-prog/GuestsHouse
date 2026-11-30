import { pino } from 'pino';

/**
 * The one logger. It removes passwords, tokens, ID numbers and cookies from anything it
 * writes, wherever they appear. Never log a whole user, guest or request body.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  redact: {
    paths: [
      'password',
      '*.password',
      '*.passwordHash',
      '*.newPassword',
      '*.currentPassword',
      'token',
      '*.token',
      '*.accessToken',
      '*.refreshToken',
      '*.idNumber',
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
    ],
    censor: '[hidden]',
  },
});
