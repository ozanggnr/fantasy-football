import { describe, expect, it } from 'vitest';
import { formatCountdown } from './countdown';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

describe('formatCountdown', () => {
  it('shows hours, minutes and seconds inside the last day', () => {
    expect(formatCountdown(90 * SECOND)).toBe('00:01:30');
    expect(formatCountdown(5 * HOUR + MINUTE + SECOND)).toBe('05:01:01');
  });

  it('rounds partial seconds down', () => {
    expect(formatCountdown(59_999)).toBe('00:00:59');
  });

  it('switches to days and hours from 24 hours out', () => {
    expect(formatCountdown(24 * HOUR)).toBe('1d 00h');
    expect(formatCountdown(26 * HOUR)).toBe('1d 02h');
    expect(formatCountdown(3 * 24 * HOUR + 5 * HOUR + 59 * MINUTE)).toBe('3d 05h');
  });

  it('says Locked at zero and below', () => {
    expect(formatCountdown(0)).toBe('Locked');
    expect(formatCountdown(-5 * SECOND)).toBe('Locked');
  });
});
