import type { ScrollEvent } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import { useCallback, useRef, type RefObject } from 'react';

export type ScrollEdgeVisibility = 'auto' | 'start' | 'end' | 'both' | 'none';

export interface ScrollEdgeStateInput {
  /** Current scroll offset along the active axis (`contentOffset.y` or `contentOffset.x`). */
  offset: number;
  /** Optional total scrollable content size along the axis; omit if only driving the start edge. */
  contentSize?: number;
  /** Optional visible container size along the axis. */
  containerSize?: number;
  /** Distance in points over which an edge fades from `0` to `1` (default `24`). */
  threshold?: number;
  /** Visibility mode (default `'auto'`). */
  visibility?: ScrollEdgeVisibility;
  /** Swap start/end edges for inverted lists (default `false`). */
  inverted?: boolean;
}

export interface ScrollEdgeOpacities {
  /** Opacity (`0`–`1`) for the top (vertical) or left (horizontal) edge overlay. */
  readonly start: number;
  /** Opacity (`0`–`1`) for the bottom (vertical) or right (horizontal) edge overlay. */
  readonly end: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Pure scroll-edge fade calculation (inspired by HeroUI Native's `ScrollShadow`).
 * Returns `[0, 1]` opacities for the start (top/left) and end (bottom/right) overlays
 * based on scroll offset, content overflow, visibility mode, and `inverted` state.
 */
export function computeScrollEdgeOpacities({
  offset,
  contentSize,
  containerSize,
  threshold = 24,
  visibility = 'auto',
  inverted = false,
}: ScrollEdgeStateInput): ScrollEdgeOpacities {
  if (visibility === 'none') return { start: 0, end: 0 };

  const span = Math.max(1, Number.isFinite(threshold) ? threshold : 24);
  const safeOffset = Number.isFinite(offset) ? Math.max(0, offset) : 0;

  let rawStart: number;
  let rawEnd: number;

  if (visibility === 'both') {
    rawStart = 1;
    rawEnd = 1;
  } else if (visibility === 'start') {
    rawStart = 1;
    rawEnd = 0;
  } else if (visibility === 'end') {
    rawStart = 0;
    rawEnd = 1;
  } else {
    rawStart = clamp01(safeOffset / span);
    if (
      contentSize !== undefined &&
      containerSize !== undefined &&
      Number.isFinite(contentSize) &&
      Number.isFinite(containerSize)
    ) {
      const remaining = Math.max(0, contentSize - containerSize - safeOffset);
      rawEnd = contentSize <= containerSize + 1 ? 0 : clamp01(remaining / span);
    } else {
      rawEnd = 0;
    }
  }

  return inverted ? { start: rawEnd, end: rawStart } : { start: rawStart, end: rawEnd };
}

export interface UseScrollEdgeFadeOptions {
  /** Ref to the top/left overlay view (e.g. a `ProgressiveBlurView` or gradient `View`). */
  startRef?: RefObject<ViewRef | null>;
  /** Ref to the bottom/right overlay view. */
  endRef?: RefObject<ViewRef | null>;
  /** Scroll axis (default `'vertical'`). */
  orientation?: 'vertical' | 'horizontal';
  /** Fade distance in points (default `24`). */
  threshold?: number;
  /** Visibility mode (default `'auto'`). */
  visibility?: ScrollEdgeVisibility;
  /** Swap start/end edges for inverted lists (default `false`). */
  inverted?: boolean;
  /** Optional total content size along the axis (for auto-hiding the end edge at the bottom). */
  contentSize?: number;
  /** Optional visible container size along the axis. */
  containerSize?: number;
  /** Optional upstream `onScroll` handler to compose with. */
  onScroll?: (event: ScrollEvent) => void;
}

/**
 * Drives the `opacity` of start/end scroll-edge overlays (such as `ProgressiveBlurView`)
 * directly on the native view refs from `ScrollView`'s `onScroll`, with zero React re-renders.
 */
export function useScrollEdgeFade({
  startRef,
  endRef,
  orientation = 'vertical',
  threshold = 24,
  visibility = 'auto',
  inverted = false,
  contentSize,
  containerSize,
  onScroll,
}: UseScrollEdgeFadeOptions) {
  const lastStart = useRef(-1);
  const lastEnd = useRef(-1);

  return useCallback(
    (event: ScrollEvent) => {
      const offset = orientation === 'horizontal' ? event.contentOffset.x : event.contentOffset.y;
      const { start, end } = computeScrollEdgeOpacities({
        offset,
        contentSize,
        containerSize,
        threshold,
        visibility,
        inverted,
      });

      if (startRef?.current && Math.abs(start - lastStart.current) > 0.005) {
        lastStart.current = start;
        startRef.current.opacity = start;
      }
      if (endRef?.current && Math.abs(end - lastEnd.current) > 0.005) {
        lastEnd.current = end;
        endRef.current.opacity = end;
      }

      onScroll?.(event);
    },
    [startRef, endRef, orientation, threshold, visibility, inverted, contentSize, containerSize, onScroll],
  );
}
