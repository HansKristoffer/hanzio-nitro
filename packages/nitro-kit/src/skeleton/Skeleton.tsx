import type { ViewProps } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { isNitroRuntimeAvailable } from '../runtime';

type NativeAnimator = ReturnType<ViewRef['animate']>;

interface SkeletonGroupContextValue {
  readonly isLoading: boolean;
  readonly animated: boolean;
}

const SkeletonGroupContext = createContext<SkeletonGroupContextValue | null>(null);

export interface SkeletonGroupProps {
  /** Whether nested `<Skeleton>` placeholders are loading (default `true`). */
  isLoading?: boolean;
  /** Cascade animation on/off to nested `<Skeleton>`s (default `true`; set `false` for Reduce Motion). */
  animated?: boolean;
  children: ReactNode;
}

/**
 * Coordinates loading and animation state across a group of `<Skeleton>` placeholders.
 */
export function SkeletonGroup({
  isLoading = true,
  animated = true,
  children,
}: SkeletonGroupProps) {
  const value = useMemo(() => ({ isLoading, animated }), [isLoading, animated]);
  return <SkeletonGroupContext.Provider value={value}>{children}</SkeletonGroupContext.Provider>;
}

export interface SkeletonProps extends ViewProps {
  /** Show the skeleton placeholder when `true`, or `children` when `false`. Defaults to parent `<SkeletonGroup>` or `true`. */
  isLoading?: boolean;
  /** Pulse opacity on the native UI thread (default `true`; inherits `false` from `<SkeletonGroup>`). */
  animated?: boolean;
  /** Lowest pulse opacity (`0`–`1`, default `0.45`). */
  minOpacity?: number;
  /** Highest pulse opacity (`0`–`1`, default `1`). */
  maxOpacity?: number;
  /** Duration of one half-cycle in milliseconds (default `750`). */
  durationMs?: number;
  children?: ReactNode;
}

/**
 * Zero-theme pulsing skeleton placeholder driven on the native UI thread via NitroUI's `Animator`.
 * Automatically cancels its animation on unmount and renders `children` when `isLoading` is `false`.
 */
export function Skeleton({
  isLoading: localIsLoading,
  animated: localAnimated,
  minOpacity = 0.45,
  maxOpacity = 1,
  durationMs = 750,
  children,
  ...rest
}: SkeletonProps) {
  const group = useContext(SkeletonGroupContext);
  const isLoading = localIsLoading ?? group?.isLoading ?? true;
  const animated = group?.animated === false ? false : (localAnimated ?? true);

  if (!isLoading) {
    return <>{children}</>;
  }
  if (!isNitroRuntimeAvailable()) return null;

  return (
    <NativeSkeleton
      animated={animated}
      minOpacity={minOpacity}
      maxOpacity={maxOpacity}
      durationMs={durationMs}
      {...rest}
    />
  );
}

function NativeSkeleton({
  animated,
  minOpacity,
  maxOpacity,
  durationMs,
  ...rest
}: Omit<SkeletonProps, 'isLoading' | 'children'> & {
  animated: boolean;
  minOpacity: number;
  maxOpacity: number;
  durationMs: number;
}) {
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  const { AnimationCurve } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');

  const viewRef = useRef<ViewRef | null>(null);
  const animRef = useRef<NativeAnimator | null>(null);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const low = Math.max(0, Math.min(1, minOpacity));
    const high = Math.max(low, Math.min(1, maxOpacity));

    if (!animated) {
      view.opacity = (low + high) / 2;
      return;
    }

    const halfSec = Math.max(0.2, durationMs / 1000);
    let cancelled = false;
    let goingDown = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    view.opacity = high;

    const step = () => {
      if (cancelled || !viewRef.current) return;
      if (animRef.current) {
        animRef.current.stopAnimation(true);
        animRef.current = null;
      }
      const target = goingDown ? low : high;
      goingDown = !goingDown;
      const anim = viewRef.current.animate(halfSec, AnimationCurve.EaseInOut, () => {
        if (viewRef.current) viewRef.current.opacity = target;
      });
      animRef.current = anim;
      anim.startAnimation();
      timer = setTimeout(step, Math.round(halfSec * 1000));
    };

    step();

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      if (animRef.current) {
        animRef.current.stopAnimation(true);
        animRef.current = null;
      }
    };
  }, [animated, minOpacity, maxOpacity, durationMs, AnimationCurve]);

  return <View ref={viewRef} aria-busy={true} {...rest} />;
}
