export type OtpPattern = 'numeric' | 'alphanumeric' | RegExp;

export interface OtpSlotState {
  readonly index: number;
  readonly char: string;
  readonly isActive: boolean;
  readonly isFilled: boolean;
  readonly hasFakeCaret: boolean;
}

export function otpLength(requested: number): number {
  return Number.isFinite(requested) ? Math.max(1, Math.floor(requested)) : 6;
}

/**
 * Strips disallowed characters and clamps an OTP string (including full-code pastes and SMS
 * autofill) to `maxLength`.
 */
export function sanitizeOtpValue(
  raw: string,
  maxLength: number,
  pattern: OtpPattern = 'numeric',
): string {
  if (!raw) return '';
  let filtered: string;
  if (pattern === 'numeric') {
    filtered = raw.replace(/\D+/g, '');
  } else if (pattern === 'alphanumeric') {
    filtered = raw.replace(/[^a-zA-Z0-9]+/g, '');
  } else {
    // Stateful flags would carry the previous character's match into the next test.
    const matcher = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
    filtered = [...raw].filter((ch) => matcher.test(ch)).join('');
  }
  return filtered.slice(0, otpLength(maxLength));
}

/**
 * Computes per-slot render state for an OTP input of `maxLength` digits.
 */
export function getOtpSlots(value: string, maxLength: number, isFocused: boolean): OtpSlotState[] {
  const limit = otpLength(maxLength);
  const activeIndex = isFocused ? Math.min(value.length, limit - 1) : -1;
  const slots: OtpSlotState[] = [];
  for (let i = 0; i < limit; i++) {
    const char = value[i] ?? '';
    const isFilled = char.length > 0;
    const isActive = i === activeIndex;
    slots.push({
      index: i,
      char,
      isActive,
      isFilled,
      hasFakeCaret: isActive && !isFilled,
    });
  }
  return slots;
}
