import type { ViewProps } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import { useEffect, useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import { cn, isNitroRuntimeAvailable } from './runtime';

type NativeAnimator = ReturnType<ViewRef['animate']>;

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

export const DEFAULT_PRESS_SCALE = 0.985;
export const PRESS_SCALE_REFERENCE_WIDTH = 300;

/**
 * Normalizes a press-down scale factor by the element's width so small icon buttons and wide cards
 * depress by a consistent optical distance (clamped to `[0.9, 1]`).
 */
export function computePressScale(
  baseScale: number,
  width: number,
  ignoreCoefficient = false,
): number {
  if (!Number.isFinite(baseScale) || baseScale >= 1) return 1;
  const clampedBase = Math.max(0.85, baseScale);
  const coefficient =
    ignoreCoefficient || !Number.isFinite(width) || width <= 0
      ? 1
      : PRESS_SCALE_REFERENCE_WIDTH / width;
  const adjusted = 1 - (1 - clampedBase) * coefficient;
  return Math.max(0.9, Math.min(1, adjusted));
}

export interface PressableProps extends Omit<ViewProps, 'gestureRecognizers'> {
  ref?: Ref<ViewRef>;
  onPress?: () => void;
  onLongPress?: () => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
  longPressDurationMs?: number;
  isDisabled?: boolean;
  /**
   * Native UI-thread press-in scale feedback. Pass `true` for the width-normalized default
   * (`0.985` at 300pt width) or a custom target scale (e.g. `0.97`). Zero React re-renders.
   */
  pressScale?: boolean | number;
  /** Disable width-based normalization when `pressScale` is enabled. */
  ignoreScaleCoefficient?: boolean;
  /** Animate `pressScale` transitions (default `true`; set `false` for Reduce Motion). */
  animated?: boolean;
  /** Optional CSS class added when enabled (e.g. a `:active` scale/opacity transition class). */
  activeClassName?: string;
  /** Optional CSS class added when disabled (defaults to `'opacity-50'`). */
  disabledClassName?: string;
  accessibilityLabel?: string;
}

/**
 * Native gesture-backed Pressable for NitroUI + `@nucss/nitro-ui`.
 * Attaches UIKit/Android `TapGestureRecognizer` and `LongPressGestureRecognizer`
 * directly to the native view so tap and press-scale feedback require zero React re-renders.
 */
export function Pressable({
  ref,
  onPress,
  onLongPress,
  onPressIn,
  onPressOut,
  longPressDurationMs = 420,
  isDisabled,
  disabled,
  pressScale = false,
  ignoreScaleCoefficient = false,
  animated = true,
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
  const onPressInRef = useRef(onPressIn);
  const onPressOutRef = useRef(onPressOut);
  const disabledRef = useRef(effectiveDisabled);
  const pressScaleRef = useRef(pressScale);
  const ignoreScaleCoeffRef = useRef(ignoreScaleCoefficient);
  const animatedRef = useRef(animated);

  useLayoutEffect(() => {
    onPressRef.current = onPress;
    onLongPressRef.current = onLongPress;
    onPressInRef.current = onPressIn;
    onPressOutRef.current = onPressOut;
    disabledRef.current = effectiveDisabled;
    pressScaleRef.current = pressScale;
    ignoreScaleCoeffRef.current = ignoreScaleCoefficient;
    animatedRef.current = animated;
  });

  const hasTap = Boolean(onPress);
  const hasLong = Boolean(onLongPress);
  const hasPressTrack = Boolean(pressScale || onPressIn || onPressOut);

  const recognizers = useMemo<GestureRecognizerItem[] | undefined>(() => {
    if (!hasTap && !hasLong && !hasPressTrack) return undefined;
    if (!isNitroRuntimeAvailable()) return undefined;

    const {
      AnimationCurve,
      GestureRecognizerState,
      LongPressGestureRecognizer,
      TapGestureRecognizer,
    } = getRenderer();

    const list: GestureRecognizerItem[] = [];
    let longPressRecognizer: InstanceType<typeof LongPressGestureRecognizer> | undefined;

    if (hasLong) {
      const lp = new LongPressGestureRecognizer();
      lp.minimumPressDuration = longPressDurationMs / 1000;
      lp.onLongPress = ({ state }) => {
        if (!disabledRef.current && state === GestureRecognizerState.Began) {
          onLongPressRef.current?.();
        }
      };
      longPressRecognizer = lp;
      list.push(lp);
    }

    if (hasTap) {
      const tap = new TapGestureRecognizer();
      tap.onTap = () => {
        if (!disabledRef.current) onPressRef.current?.();
      };
      if (longPressRecognizer && 'shouldRequireFailureOf' in tap) {
        const lpRef = longPressRecognizer;
        tap.shouldRequireFailureOf = (_recognizer, other) => other === lpRef;
      }
      list.push(tap);
    }

    if (hasPressTrack) {
      const touch = new LongPressGestureRecognizer();
      touch.minimumPressDuration = 0;
      touch.allowableMovement = 24;
      if ('shouldRecognizeSimultaneouslyWith' in touch) {
        touch.shouldRecognizeSimultaneouslyWith = () => true;
      }
      let pressed = false;
      let activeAnim: NativeAnimator | null = null;
      touch.onLongPress = ({ state }, view) => {
        if (state === GestureRecognizerState.Began) {
          if (disabledRef.current || pressed) return;
          pressed = true;
          onPressInRef.current?.();
          const scaleOpt = pressScaleRef.current;
          if (scaleOpt && animatedRef.current) {
            if (activeAnim) {
              activeAnim.stopAnimation(true);
              activeAnim = null;
            }
            const base = typeof scaleOpt === 'number' ? scaleOpt : DEFAULT_PRESS_SCALE;
            const target = computePressScale(base, view.getFrame().width, ignoreScaleCoeffRef.current);
            const anim = view.animate(0.12, AnimationCurve.EaseOut, () => {
              view.setScale(target, target, 1);
            });
            activeAnim = anim;
            anim.startAnimation();
          }
        } else if (
          state === GestureRecognizerState.Ended ||
          state === GestureRecognizerState.Cancelled ||
          state === GestureRecognizerState.Failed
        ) {
          if (!pressed) return;
          pressed = false;
          onPressOutRef.current?.();
          if (pressScaleRef.current) {
            if (activeAnim) {
              activeAnim.stopAnimation(true);
              activeAnim = null;
            }
            if (animatedRef.current) {
              const spring = view.animateSpring(0.26, 0.95, () => {
                view.setScale(1, 1, 1);
              });
              activeAnim = spring;
              spring.startAnimation();
            } else {
              view.setScale(1, 1, 1);
            }
          }
        }
      };
      list.push(touch);
    }

    return list;
  }, [hasTap, hasLong, hasPressTrack, longPressDurationMs]);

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
