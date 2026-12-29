import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable } from '../Pressable';
import { cn, isNitroRuntimeAvailable } from '../runtime';
import { getOtpSlots, sanitizeOtpValue, type OtpPattern, type OtpSlotState } from './logic';

export interface OtpInputRenderInputProps {
  value: string;
  onChangeText: (text: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  maxLength: number;
  disabled: boolean;
  focusRef: { current: (() => void) | null };
}

export interface OtpInputProps {
  value: string;
  onChangeText: (value: string) => void;
  /** Fired once whenever the sanitized value reaches `maxLength`. */
  onComplete?: (code: string) => void;
  /** Number of code slots (default `6`). */
  maxLength?: number;
  /** Allowed character filter (default `'numeric'`). */
  pattern?: OtpPattern;
  disabled?: boolean;
  /** Render function for each visual digit slot. */
  renderSlot: (slot: OtpSlotState) => ReactNode;
  /**
   * Optional custom hidden input renderer (e.g. `@hanskristoffer/nitro-ui`'s `<TextFieldView
   * contentType="oneTimeCode" keyboardType="number" />` for native iOS SMS autofill).
   * Falls back to `@nucss/nitro-ui`'s `<TextInput>` when omitted.
   */
  renderInput?: (props: OtpInputRenderInputProps) => ReactNode;
  className?: string;
  accessibilityLabel?: string;
}

/**
 * Headless OTP / verification-code input primitive.
 * Handles paste/SMS autofill sanitization, slot active/caret state, tap-to-focus, and `onComplete`.
 */
export function OtpInput({
  value,
  onChangeText,
  onComplete,
  maxLength = 6,
  pattern = 'numeric',
  disabled = false,
  renderSlot,
  renderInput,
  className,
  accessibilityLabel = 'One-time code',
}: OtpInputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const focusRef = useRef<(() => void) | null>(null);
  const lastCompletedRef = useRef('');
  const onChangeRef = useRef(onChangeText);
  const onCompleteRef = useRef(onComplete);

  useLayoutEffect(() => {
    onChangeRef.current = onChangeText;
    onCompleteRef.current = onComplete;
  });

  const sanitized = useMemo(
    () => sanitizeOtpValue(value, maxLength, pattern),
    [value, maxLength, pattern],
  );

  const slots = useMemo(
    () => getOtpSlots(sanitized, maxLength, isFocused && !disabled),
    [sanitized, maxLength, isFocused, disabled],
  );

  const handleChangeText = useCallback(
    (raw: string) => {
      if (disabled) return;
      const next = sanitizeOtpValue(raw, maxLength, pattern);
      onChangeRef.current(next);
      if (next.length === maxLength && next !== lastCompletedRef.current) {
        lastCompletedRef.current = next;
        onCompleteRef.current?.(next);
      } else if (next.length < maxLength) {
        lastCompletedRef.current = '';
      }
    },
    [disabled, maxLength, pattern],
  );

  const handleFocus = useCallback(() => setIsFocused(true), []);
  const handleBlur = useCallback(() => setIsFocused(false), []);
  const handlePress = useCallback(() => {
    if (!disabled) focusRef.current?.();
  }, [disabled]);

  if (!isNitroRuntimeAvailable()) return null;

  const { TextInput, View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');

  const inputElement = renderInput ? (
    renderInput({
      value: sanitized,
      onChangeText: handleChangeText,
      onFocus: handleFocus,
      onBlur: handleBlur,
      maxLength,
      disabled,
      focusRef,
    })
  ) : (
    <TextInput
      ref={(node) => {
        focusRef.current = node ? () => node.focus() : null;
      }}
      defaultValue={sanitized}
      onBeforeTextChange={({ proposedText }) => sanitizeOtpValue(proposedText, maxLength, pattern)}
      onTextChanged={({ text }) => handleChangeText(text)}
      isUserInteractionEnabled={!disabled}
      layout={{ position: 'absolute', width: 1, height: 1 }}
      style={{ opacity: 0 }}
    />
  );

  return (
    <Pressable
      onPress={handlePress}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      className={cn('flex flex-row items-center', className)}
    >
      <View
        isUserInteractionEnabled={false}
        layout={{ position: 'absolute', width: 1, height: 1 }}
        style={{ opacity: 0 }}
      >
        {inputElement}
      </View>
      {slots.map((slot) => renderSlot(slot))}
    </Pressable>
  );
}
