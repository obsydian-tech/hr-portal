import { describe, expect, it } from 'vitest';
import { isEmail, nextWorkingDays } from './slots';

describe('nextWorkingDays', () => {
  it('starts today on a Monday, in South African time, and skips the weekend', () => {
    expect(nextWorkingDays(new Date('2026-11-16T09:00:00+02:00').getTime())).toEqual(['Mon 16 Nov', 'Tue 17 Nov', 'Wed 18 Nov', 'Thu 19 Nov', 'Fri 20 Nov']);
    expect(nextWorkingDays(new Date('2026-11-19T09:00:00+02:00').getTime())).toEqual(['Thu 19 Nov', 'Fri 20 Nov', 'Mon 23 Nov', 'Tue 24 Nov', 'Wed 25 Nov']);
  });
  it('starts on Monday from a Saturday', () => {
    expect(nextWorkingDays(new Date('2026-11-21T10:00:00+02:00').getTime())[0]).toBe('Mon 23 Nov');
  });
  it('uses South African time, not the machine\'s', () => {
    // 23:30 on Sunday in Los Angeles is already Monday morning in South Africa.
    expect(nextWorkingDays(new Date('2026-11-16T07:30:00Z').getTime())[0]).toBe('Mon 16 Nov');
  });
});

describe('isEmail', () => {
  it('takes any address in the shape name@example.com', () => {
    for (const a of ['jane@gmail.com', 'a.b@outlook.com', ' x@y.co ']) expect(isEmail(a)).toBe(true);
  });
  it('refuses words that are not an address', () => {
    for (const a of ['', 'jane', 'jane@', '@x.com', 'a b@c.com']) expect(isEmail(a)).toBe(false);
  });
});
