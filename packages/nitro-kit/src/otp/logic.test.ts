import { expect, test } from 'bun:test';
import { getOtpSlots, otpLength, sanitizeOtpValue } from './logic';

test('a pasted code fills exactly the number of slots used to detect completion', () => {
  for (const [requested, expected] of [
    [4.5, 4],
    [0, 1],
    [NaN, 6],
  ] as const) {
    const code = sanitizeOtpValue('12 34-56', requested);
    expect(otpLength(requested)).toBe(expected);
    expect(code).toHaveLength(expected);
    expect(getOtpSlots(code, requested, true)).toHaveLength(expected);
  }
});

test('a reusable global or sticky character filter accepts adjacent matches', () => {
  for (const pattern of [/[a-f]/gi, /[a-f]/iy]) {
    pattern.lastIndex = 1;
    expect(sanitizeOtpValue('AB-CD!', 4, pattern)).toBe('ABCD');
    expect(pattern.lastIndex).toBe(1);
  }
});
