import { describe, expect, it } from 'vitest';
import {
  activeModules,
  addDays,
  ALL_PERMISSIONS,
  DEFAULT_ROLES,
  effectiveSettings,
  formatMoney,
  isCalendarDay,
  isId,
  MODULES,
  moduleOf,
  newId,
  nightsOf,
  PERMISSIONS,
  readSettings,
  splitEvenly,
  vatOf,
  zonedNow,
} from '../../src/contracts';

describe('ids', () => {
  it('makes valid, unique, time-ordered UUID v7 ids', () => {
    const a = newId(1_000);
    const b = newId(2_000);
    expect(isId(a)).toBe(true);
    expect(a[14]).toBe('7');
    expect(a < b).toBe(true);
    expect(new Set(Array.from({ length: 1000 }, () => newId())).size).toBe(1000);
  });
});

describe('dates', () => {
  it('counts nights from arrival to the night before departure', () => {
    expect(nightsOf('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
    expect(nightsOf('2026-12-01', '2026-12-01')).toEqual([]);
  });
  it('adds days across months and checks real dates', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(isCalendarDay('2026-02-30')).toBe(false);
    expect(isCalendarDay('2026-12-01')).toBe(true);
  });
  it('gives the day in Kigali, two hours ahead of UTC', () => {
    expect(zonedNow('Africa/Kigali', new Date('2026-12-01T22:30:00Z'))).toEqual({ day: '2026-12-02', time: '00:30' });
  });
});

describe('money', () => {
  it('formats whole francs', () => {
    expect(formatMoney(1234567)).toBe('RWF 1,234,567');
    expect(formatMoney(-500)).toBe('-RWF 500');
  });
  it('works out VAT inside and on top of a price', () => {
    expect(vatOf(11800, 18, true)).toBe(1800);
    expect(vatOf(10000, 18, false)).toBe(1800);
    expect(vatOf(10000, 0, true)).toBe(0);
  });
  it('splits a total without losing a franc', () => {
    expect(splitEvenly(100, 3)).toEqual([34, 33, 33]);
  });
});

describe('modules and permissions', () => {
  it('gives every permission to exactly one known module', () => {
    for (const p of ALL_PERMISSIONS) expect(MODULES).toContain(moduleOf(p));
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
    for (const m of MODULES) for (const p of PERMISSIONS[m]) expect(moduleOf(p)).toBe(m);
  });
  it('keeps core modules on and needs both switches for the others', () => {
    expect(activeModules([], [])).toEqual(['frontdesk', 'money', 'admin']);
    expect(activeModules(['restaurant', 'tax'], ['tax'])).toEqual(['frontdesk', 'money', 'restaurant', 'admin']);
    expect(activeModules([], ['frontdesk'])).toContain('frontdesk');
  });
  it('only uses real permissions in the default roles', () => {
    for (const role of DEFAULT_ROLES) for (const p of role.permissions) expect(ALL_PERMISSIONS).toContain(p);
  });
});

describe('settings', () => {
  it('fills every default for a new company', () => {
    const s = readSettings({});
    expect(s.checkOutTime).toBe('11:00');
    expect(s.paymentMethods).toContain('cash');
    expect(s.offlineMaxHours).toBe(72);
  });
  it('keeps valid stored values and defaults broken ones', () => {
    const s = readSettings({ checkOutTime: '12:30', checkInTime: 'noon', mealsInRooms: false });
    expect(s.checkOutTime).toBe('12:30');
    expect(s.checkInTime).toBe('14:00');
    expect(s.mealsInRooms).toBe(false);
  });
  it('lets a property override only what it may', () => {
    const s = effectiveSettings({ checkOutTime: '11:00', cashShifts: true }, { checkOutTime: '10:00' });
    expect(s.checkOutTime).toBe('10:00');
    expect(effectiveSettings({}, { cashShifts: false }).cashShifts).toBe(true);
  });
});

describe('settings changes', () => {
  it('changes only what was sent, never resetting the rest to defaults', async () => {
    const { settingsPatchSchema, propertySettingsSchema } = await import('../../src/contracts');
    expect(settingsPatchSchema.parse({ checkOutTime: '10:00' })).toEqual({ checkOutTime: '10:00' });
    expect(propertySettingsSchema.parse({})).toEqual({});
    expect(() => propertySettingsSchema.parse({ cashShifts: false })).toThrow();
  });
});
