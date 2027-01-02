import type { ScrollEvent } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import type { ScrollView as NativeScrollView } from 'nitro-ui-renderer/hybrids';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';

import { Pressable } from '../Pressable';
import { afterPaint, cn, isNitroRuntimeAvailable } from '../runtime';
import {
  backdropOpacityForDrag,
  rubberBandOffset,
  sheetDismissDuration,
  shouldDismissSheet,
  shouldDragSheet,
} from './physics';

type NativeAnimator = ReturnType<ViewRef['animate']>;

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Mount the sheet above native navigation, with the host's own safe areas. */
  renderContainer?: (content: ReactNode) => ReactNode;
  /** Optional sticky header rendered above the scrollable body (receives `close` callback). */
  renderHeader?: (close: () => void) => ReactNode;
  /** Optional sticky footer rendered below the scrollable body (receives `close` callback). */
  renderFooter?: (close: () => void) => ReactNode;
  /** Wrap body in a ScrollView that coordinates downward pan-to-dismiss at scroll offset 0. */
  scrollable?: boolean;
  /** Called while the scrollable body scrolls. */
  onScroll?: (event: ScrollEvent) => void;
  /** Maximum height of the scrollable body in points (optional). */
  maxScrollHeight?: number;
  /** Continuous top corner radius in points (default 32). */
  cornerRadius?: number;
  /** Show the centered iOS-style grabber pill at the top (default true). */
  showGrabber?: boolean;
  /** Animate enter, snap-back, and exit transitions (default `true`; set `false` for Reduce Motion). */
  animated?: boolean;
  /** Screen reader label for the sheet dialog surface. */
  accessibilityLabel?: string;
  /** Class applied to the sheet panel surface. */
  className?: string;
  /** Class applied to the dimmed backdrop behind the sheet. */
  backdropClassName?: string;
  /** Class applied to the grabber pill. */
  grabberClassName?: string;
  /** Class applied to the body container / ScrollView. */
  bodyClassName?: string;
  /** Optional haptic callback invoked when dismissing the sheet. */
  onDismissHaptic?: () => void;
  /** Optional haptic callback invoked when the sheet springs back. */
  onSnapBackHaptic?: () => void;
}

/**
 * Interactive bottom sheet built directly on NitroUI's native `PanGestureRecognizer`,
 * `animateSpring`, `useKeyboardInset`, and continuous squircle corners.
 * Drives translation and backdrop opacity on the native UI thread with zero React
 * re-renders per drag frame.
 */
export function Sheet(props: SheetProps) {
  if (!props.open || !isNitroRuntimeAvailable()) return null;
  const sheet = <NativeSheet {...props} />;
  return props.renderContainer ? props.renderContainer(sheet) : sheet;
}

function stopActive(ref: { current: NativeAnimator | null }) {
  if (ref.current) {
    ref.current.stopAnimation(true);
    ref.current = null;
  }
}

function NativeSheet({
  open,
  onClose,
  children,
  renderHeader,
  renderFooter,
  scrollable = true,
  onScroll,
  maxScrollHeight,
  cornerRadius = 32,
  showGrabber = true,
  animated = true,
  accessibilityLabel,
  className,
  backdropClassName,
  grabberClassName,
  bodyClassName,
  onDismissHaptic,
  onSnapBackHaptic,
}: SheetProps) {
  const { ScrollView, View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  const {
    AnimationCurve,
    GestureRecognizerState,
    Keyboard,
    PanGestureRecognizer,
    useKeyboardInset,
    useSafeAreaInsets,
  } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');

  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const panelRef = useRef<ViewRef | null>(null);
  const backdropRef = useRef<ViewRef | null>(null);
  const scrollRef = useRef<NativeScrollView | null>(null);
  const panelAnimatorRef = useRef<NativeAnimator | null>(null);
  const backdropAnimatorRef = useRef<NativeAnimator | null>(null);
  const scrollOffsetY = useRef(0);
  const dismissingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  const dismissHapticRef = useRef(onDismissHaptic);
  const snapBackHapticRef = useRef(onSnapBackHaptic);
  const animatedRef = useRef(animated);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    dismissHapticRef.current = onDismissHaptic;
    snapBackHapticRef.current = onSnapBackHaptic;
    animatedRef.current = animated;
  });

  // Keep the header in the viewport during entry. On Android a fully
  // off-screen header won't load its images until the next layout pass.
  useLayoutEffect(() => {
    if (!open) return;
    dismissingRef.current = false;
    scrollOffsetY.current = 0;

    if (!animatedRef.current) return;

    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || !backdrop) return;
    panel.opacity = 0;
    backdrop.opacity = 0;
    return afterPaint(() => {
      if (dismissingRef.current) return;
      panel.setTranslation(0, 32, 0);
      const slideIn = panel.animate(0.24, AnimationCurve.EaseOut, () => {
        panel.opacity = 1;
        panel.setTranslation(0, 0, 0);
      });
      panelAnimatorRef.current = slideIn;
      slideIn.startAnimation();
      const fadeIn = backdrop.animate(0.22, AnimationCurve.EaseOut, () => {
        backdrop.opacity = 1;
      });
      backdropAnimatorRef.current = fadeIn;
      fadeIn.startAnimation();
    });
  }, [open, AnimationCurve]);

  useEffect(() => {
    return () => {
      stopActive(panelAnimatorRef);
      stopActive(backdropAnimatorRef);
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  const finishClose = useCallback(
    (releaseVelocityY = 0, currentOffsetY = 0) => {
      if (dismissingRef.current) return;
      dismissingRef.current = true;
      void Keyboard.dismiss();
      dismissHapticRef.current?.();

      const panel = panelRef.current;
      const backdrop = backdropRef.current;
      if (panel && animatedRef.current) {
        stopActive(panelAnimatorRef);
        stopActive(backdropAnimatorRef);
        const targetY = (panel.getFrame().height || 360) + 8;
        const remaining = Math.max(40, targetY - Math.max(0, currentOffsetY));
        const duration = sheetDismissDuration(remaining, releaseVelocityY);
        const slideOut = panel.animate(duration, AnimationCurve.EaseIn, () => {
          panel.setTranslation(0, targetY, 0);
        });
        panelAnimatorRef.current = slideOut;
        slideOut.startAnimation();
        if (backdrop) {
          const fadeOut = backdrop.animate(Math.max(0.1, duration - 0.02), AnimationCurve.EaseOut, () => {
            backdrop.opacity = 0;
          });
          backdropAnimatorRef.current = fadeOut;
          fadeOut.startAnimation();
        }
        if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          onCloseRef.current();
        }, Math.round(duration * 1000));
        return;
      }

      onCloseRef.current();
    },
    [AnimationCurve, Keyboard],
  );

  const handleClose = useCallback(() => finishClose(0, 0), [finishClose]);

  const handleScroll = useCallback(
    (event: ScrollEvent) => {
      scrollOffsetY.current = Math.max(0, event.contentOffset.y);
      onScroll?.(event);
    },
    [onScroll],
  );

  const panRecognizers = useMemo(() => {
    const pan = new PanGestureRecognizer();
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      if (dismissingRef.current) return false;
      const moved = recognizer.translation(view);
      // iOS can ask before the translation has a value. The velocity already has the direction then.
      const { x, y } = moved.x === 0 && moved.y === 0 ? recognizer.velocity(view) : moved;
      return shouldDragSheet(x, y, scrollOffsetY.current);
    };

    // On iOS the ScrollView's own pan would otherwise win and rubber-band the content instead.
    // NitroUI before 0.7 can't relate gestures, so there the sheet only closes from its header.
    if ('shouldBeRequiredToFailBy' in pan) {
      pan.shouldBeRequiredToFailBy = (_: unknown, other: unknown) =>
        other === (scrollRef.current as { panGestureRecognizer?: unknown } | null)?.panGestureRecognizer;
    }

    pan.onPan = (recognizer, view) => {
      if (dismissingRef.current) return;
      const panel = panelRef.current ?? view;
      const backdrop = backdropRef.current;
      const frameHeight = Math.max(panel.getFrame().height, 320);
      const { y: dy } = recognizer.translation(view);
      const { y: vy } = recognizer.velocity(view);

      if (recognizer.state === GestureRecognizerState.Began) {
        // Cancel any in-flight enter/snap-back spring so the finger catches the sheet cleanly.
        stopActive(panelAnimatorRef);
        stopActive(backdropAnimatorRef);
        panel.opacity = 1;
      }

      if (
        recognizer.state === GestureRecognizerState.Began ||
        recognizer.state === GestureRecognizerState.Changed
      ) {
        panel.setTranslation(0, rubberBandOffset(dy), 0);
        if (backdrop) {
          backdrop.opacity = backdropOpacityForDrag(dy, frameHeight);
        }
        return;
      }

      if (
        recognizer.state === GestureRecognizerState.Ended ||
        recognizer.state === GestureRecognizerState.Cancelled
      ) {
        if (
          recognizer.state === GestureRecognizerState.Ended &&
          shouldDismissSheet(dy, vy, frameHeight)
        ) {
          finishClose(vy, dy);
          return;
        }

        snapBackHapticRef.current?.();
        if (animatedRef.current) {
          stopActive(panelAnimatorRef);
          stopActive(backdropAnimatorRef);
          const spring = panel.animateSpring(0.34, 0.94, () => {
            panel.setTranslation(0, 0, 0);
          });
          panelAnimatorRef.current = spring;
          spring.startAnimation();
          if (backdrop) {
            const restoreBackdrop = backdrop.animate(0.22, AnimationCurve.EaseOut, () => {
              backdrop.opacity = 1;
            });
            backdropAnimatorRef.current = restoreBackdrop;
            restoreBackdrop.startAnimation();
          }
        } else {
          panel.setTranslation(0, 0, 0);
          if (backdrop) backdrop.opacity = 1;
        }
      }
    };

    return [pan];
  }, [AnimationCurve, GestureRecognizerState, PanGestureRecognizer, finishClose]);

  const panelCornerStyle = useMemo(
    () => ({
      cornerRadius,
      maskedCorners: ['topLeft', 'topRight'] as ('topLeft' | 'topRight')[],
      cornerCurve: 'continuous' as const,
    }),
    [cornerRadius],
  );

  return (
    <View
      className="flex flex-col justify-end"
      layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
    >
      <Pressable
        ref={backdropRef}
        onPress={handleClose}
        accessibilityLabel="Dismiss"
        className={backdropClassName}
        layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        ref={panelRef}
        role="dialog"
        aria-modal={true}
        aria-label={accessibilityLabel}
        gestureRecognizers={panRecognizers}
        className={cn('flex flex-col overflow-hidden', className)}
        style={panelCornerStyle}
        layout={{
          // As in CSS, the absolutely positioned backdrop would otherwise cover the panel.
          position: 'relative',
          maxHeight: '88%',
          paddingBottom: Math.max(insets.bottom + 12, 16) + keyboard,
        }}
      >
        {showGrabber ? (
          <View className="flex flex-col items-center pt-2.5 pb-1.5">
            <View className={cn('h-[5px] w-9 rounded-full', grabberClassName)} />
          </View>
        ) : null}

        {renderHeader ? renderHeader(handleClose) : null}

        {scrollable ? (
          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            contentInsetAdjustmentBehavior="never"
            onScroll={handleScroll}
            className={cn('flex flex-col shrink min-h-0', bodyClassName)}
            layout={maxScrollHeight ? { maxHeight: maxScrollHeight } : undefined}
          >
            {children}
          </ScrollView>
        ) : (
          <View className={cn('flex flex-col', bodyClassName)}>{children}</View>
        )}

        {renderFooter ? renderFooter(handleClose) : null}
      </View>
    </View>
  );
}
