import type { ViewProps } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import { useEffect, useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import { cn, isNitroRuntimeAvailable } from './runtime';

type GestureRecognizerItem = NonNullable<ViewProps['gestureRecognizers']>[number];

let cachedNucssView: typeof import('@nucss/nitro-ui').View | undefined;
let cachedRenderer: typeof import('nitro-ui-renderer') | undefined;

function getNucssView() {
  if (!cachedNucssView) {
    cachedNucssView = (require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui')).View;
  }
  return cachedNucssView;
}

function getRenderer() {
  if (!cachedRenderer) {
    cachedRenderer = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  }
  return cachedRenderer;
}

export interface PressableProps extends Omit<ViewProps, 'gestureRecognizers'> {
  ref?: Ref<ViewRef>;
  onPress?: () => void;
  onLongPress?: () => void;
  longPressDurationMs?: number;
  isDisabled?: boolean;
  /** Optional CSS class added when enabled (e.g. a `:active` scale/opacity transition class). */
  activeClassName?: string;
  /** Optional CSS class added when disabled (defaults to `'opacity-50'`). */
  disabledClassName?: string;
  accessibilityLabel?: string;
}

/**
 * Native gesture-backed Pressable for NitroUI + `@nucss/nitro-ui`.
 * Attaches UIKit/Android `TapGestureRecognizer` and `LongPressGestureRecognizer`
 * directly to the native view so tap feedback requires zero React re-renders.
 */
export function Pressable({
  ref,
  onPress,
  onLongPress,
  longPressDurationMs = 420,
  isDisabled,
  disabled,
  activeClassName,
  disabledClassName = 'opacity-50',
  className,
  accessibilityLabel,
  role = 'button',
  children,
  ...rest
}: PressableProps) {
  const effectiveDisabled = Boolean(isDisabled ?? disabled);
  const onPressRef = useRef(onPress);
  const onLongPressRef = useRef(onLongPress);
  const disabledRef = useRef(effectiveDisabled);

  useLayoutEffect(() => {
    onPressRef.current = onPress;
    onLongPressRef.current = onLongPress;
    disabledRef.current = effectiveDisabled;
  });

  const hasTap = Boolean(onPress);
  const hasLong = Boolean(onLongPress);

  const recognizers = useMemo<GestureRecognizerItem[] | undefined>(() => {
    if (!hasTap && !hasLong) return undefined;
    if (!isNitroRuntimeAvailable()) return undefined;

    const {
      GestureRecognizerState,
      LongPressGestureRecognizer,
      TapGestureRecognizer,
    } = getRenderer();

    const list: GestureRecognizerItem[] = [];
    if (hasTap) {
      const tap = new TapGestureRecognizer();
      tap.onTap = () => {
        if (!disabledRef.current) onPressRef.current?.();
      };
      list.push(tap);
    }
    if (hasLong) {
      const lp = new LongPressGestureRecognizer();
      lp.minimumPressDuration = longPressDurationMs / 1000;
      lp.onLongPress = ({ state }) => {
        if (!disabledRef.current && state === GestureRecognizerState.Began) {
          onLongPressRef.current?.();
        }
      };
      list.push(lp);
    }
    return list;
  }, [hasTap, hasLong, longPressDurationMs]);

  useEffect(() => {
    if (!recognizers) return;
    return () => {
      for (const gesture of recognizers) {
        gesture.dispose();
      }
    };
  }, [recognizers]);

  if (!isNitroRuntimeAvailable()) return null;

  const View = getNucssView();

  return (
    <View
      ref={ref}
      role={role}
      className={cn(
        !effectiveDisabled && activeClassName,
        effectiveDisabled && disabledClassName,
        className,
      )}
      disabled={effectiveDisabled}
      isUserInteractionEnabled={!effectiveDisabled}
      gestureRecognizers={recognizers}
      aria-label={accessibilityLabel}
      {...rest}
    >
      {children}
    </View>
  );
}
