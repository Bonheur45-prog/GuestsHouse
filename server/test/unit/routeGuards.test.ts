import { describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:5432/unused';
process.env.JWT_SECRET ??= 'unit-test-secret-that-is-long-enough-000';

/**
 * BUILD RULE: every route below the login line starts with exactly one access check.
 * This walks every router mounted in the app and fails for any route without one.
 */
describe('route guards', () => {
  it('gives every company and platform route exactly one access check', async () => {
    const { companyRouters } = await import('../../src/routes');
    const { platformRouter } = await import('../../src/routes/platform');
    const { meRouter } = await import('../../src/routes/auth');
    const { isAccessCheck } = await import('../../src/middleware/requirePermission');
    const routers: [string, unknown][] = [...companyRouters(), ['platform', platformRouter()], ['me', meRouter()]];
    let count = 0;
    const missing: string[] = [];
    for (const [base, router] of routers) {
      const stack = (
        router as {
          stack: { route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] } }[];
        }
      ).stack;
      for (const layer of stack) {
        if (!layer.route) continue;
        count += 1;
        const checks = layer.route.stack.filter((s) => isAccessCheck(s.handle)).length;
        const first = layer.route.stack[0] && isAccessCheck(layer.route.stack[0].handle);
        if (checks !== 1 || !first)
          missing.push(`${Object.keys(layer.route.methods).join(',')} /api/${base}${layer.route.path}`);
      }
    }
    expect(count).toBeGreaterThan(60);
    expect(missing).toEqual([]);
  });
});
