import type { ScrollEvent } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import type { ScrollView as NativeScrollView } from 'nitro-ui-renderer/hybrids';
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Pressable } from '../Pressable';
import { cn, isNitroRuntimeAvailable } from '../runtime';
import { backdropOpacityForDrag, rubberBandOffset, shouldDismissSheet, shouldDragSheet } from './physics';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Optional header rendered above the scrollable body (receives `close` callback). */
  renderHeader?: (close: () => void) => ReactNode;
  /** Wrap body in a ScrollView that coordinates downward pan-to-dismiss at scroll offset 0. */
  scrollable?: boolean;
  /** Maximum height of the scrollable body in points (optional). */
  maxScrollHeight?: number;
  /** Continuous top corner radius in points (default 32). */
  cornerRadius?: number;
  /** Show the centered iOS-style grabber pill at the top (default true). */
  showGrabber?: boolean;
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
  return <NativeSheet {...props} />;
}

function NativeSheet({
  open,
  onClose,
  children,
  renderHeader,
  scrollable = true,
  maxScrollHeight,
  cornerRadius = 32,
  showGrabber = true,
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
  const scrollOffsetY = useRef(0);
  const dismissingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const dismissHapticRef = useRef(onDismissHaptic);
  const snapBackHapticRef = useRef(onSnapBackHaptic);

  onCloseRef.current = onClose;
  dismissHapticRef.current = onDismissHaptic;
  snapBackHapticRef.current = onSnapBackHaptic;

  useEffect(() => {
    if (open) {
      dismissingRef.current = false;
      scrollOffsetY.current = 0;
    }
  }, [open]);

  const finishClose = useCallback(() => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    void Keyboard.dismiss();
    dismissHapticRef.current?.();

    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (panel) {
      const height = Math.max(panel.getFrame().height, 360);
      const slideOut = panel.animate(0.22, AnimationCurve.EaseOut, () => {
        panel.setTranslation(0, height + 40, 0);
      });
      slideOut.startAnimation();
      if (backdrop) {
        const fadeOut = backdrop.animate(0.2, AnimationCurve.EaseOut, () => {
          backdrop.opacity = 0;
        });
        fadeOut.startAnimation();
      }
      setTimeout(() => {
        onCloseRef.current();
      }, 190);
      return;
    }

    onCloseRef.current();
  }, [AnimationCurve, Keyboard]);

  const handleScroll = useCallback((event: ScrollEvent) => {
    scrollOffsetY.current = Math.max(0, event.contentOffset.y);
  }, []);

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
          finishClose();
          return;
        }

        snapBackHapticRef.current?.();
        const spring = panel.animateSpring(0.38, 0.82, () => {
          panel.setTranslation(0, 0, 0);
        });
        spring.startAnimation();
        if (backdrop) {
          const restoreBackdrop = backdrop.animate(0.24, AnimationCurve.EaseOut, () => {
            backdrop.opacity = 1;
          });
          restoreBackdrop.startAnimation();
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
        onPress={finishClose}
        className={backdropClassName}
        layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        ref={panelRef}
        gestureRecognizers={panRecognizers}
        className={cn('flex flex-col overflow-hidden', className)}
        style={panelCornerStyle}
        layout={{
          // As in CSS, the absolutely positioned backdrop would otherwise cover the panel.
          position: 'relative',
          maxHeight: '88%',
          paddingBottom: Math.max(insets.bottom, 16) + keyboard,
        }}
      >
        {showGrabber ? (
          <View className="flex flex-col items-center pt-2.5 pb-1.5">
            <View className={cn('h-[5px] w-9 rounded-full', grabberClassName)} />
          </View>
        ) : null}

        {renderHeader ? renderHeader(finishClose) : null}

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
      </View>
    </View>
  );
}
