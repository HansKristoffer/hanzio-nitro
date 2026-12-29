import type { ViewRef } from 'nitro-ui-renderer';
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Pressable } from '../Pressable';
import { cn, isNitroRuntimeAvailable } from '../runtime';

type NativeAnimator = ReturnType<ViewRef['animate']>;

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Close the dialog when the dimmed backdrop is tapped (default `true`). */
  dismissOnBackdropPress?: boolean;
  /** Lift the dialog above the software keyboard using `useKeyboardInset` (default `true`). */
  avoidKeyboard?: boolean;
  /** Animate enter and exit transitions (default `true`; set `false` for Reduce Motion). */
  animated?: boolean;
  /** Screen reader label for the dialog surface. */
  accessibilityLabel?: string;
  /** Class applied to the centered dialog panel. */
  className?: string;
  /** Class applied to the dimmed backdrop behind the dialog. */
  backdropClassName?: string;
  /** Class applied to the outer centering container (e.g. horizontal padding). */
  containerClassName?: string;
}

function stopActive(ref: { current: NativeAnimator | null }) {
  if (ref.current) {
    ref.current.stopAnimation(true);
    ref.current = null;
  }
}

/**
 * Centered modal dialog primitive for NitroUI + `@nucss/nitro-ui`.
 * Zero frame-1 flash (`useLayoutEffect` pre-positioning), critically-damped scale+fade enter,
 * fast asymmetric ease-in exit, interruptible native animators, and keyboard avoidance.
 */
export function Dialog(props: DialogProps) {
  if (!props.open || !isNitroRuntimeAvailable()) return null;
  return <NativeDialog {...props} />;
}

function NativeDialog({
  open,
  onClose,
  children,
  dismissOnBackdropPress = true,
  avoidKeyboard = true,
  animated = true,
  accessibilityLabel,
  className,
  backdropClassName,
  containerClassName,
}: DialogProps) {
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  const { AnimationCurve, Keyboard, useKeyboardInset } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');

  const keyboard = useKeyboardInset();
  const panelRef = useRef<ViewRef | null>(null);
  const backdropRef = useRef<ViewRef | null>(null);
  const panelAnimRef = useRef<NativeAnimator | null>(null);
  const backdropAnimRef = useRef<NativeAnimator | null>(null);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  const animatedRef = useRef(animated);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    animatedRef.current = animated;
  });

  useLayoutEffect(() => {
    if (!open) return;
    closingRef.current = false;
    if (!animatedRef.current) return;

    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (panel) {
      stopActive(panelAnimRef);
      panel.opacity = 0;
      panel.setScale(0.95, 0.95, 1);
      const spring = panel.animateSpring(0.32, 0.95, () => {
        panel.opacity = 1;
        panel.setScale(1, 1, 1);
      });
      panelAnimRef.current = spring;
      spring.startAnimation();
    }
    if (backdrop) {
      stopActive(backdropAnimRef);
      backdrop.opacity = 0;
      const fade = backdrop.animate(0.2, AnimationCurve.EaseOut, () => {
        backdrop.opacity = 1;
      });
      backdropAnimRef.current = fade;
      fade.startAnimation();
    }
  }, [open, AnimationCurve]);

  useEffect(() => {
    return () => {
      stopActive(panelAnimRef);
      stopActive(backdropAnimRef);
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    void Keyboard.dismiss();

    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (panel && animatedRef.current) {
      stopActive(panelAnimRef);
      stopActive(backdropAnimRef);
      const exit = panel.animate(0.15, AnimationCurve.EaseIn, () => {
        panel.opacity = 0;
        panel.setScale(0.96, 0.96, 1);
      });
      panelAnimRef.current = exit;
      exit.startAnimation();
      if (backdrop) {
        const fade = backdrop.animate(0.14, AnimationCurve.EaseOut, () => {
          backdrop.opacity = 0;
        });
        backdropAnimRef.current = fade;
        fade.startAnimation();
      }
      if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        onCloseRef.current();
      }, 150);
      return;
    }

    onCloseRef.current();
  }, [AnimationCurve, Keyboard]);

  return (
    <View
      className={cn('flex flex-col items-center justify-center', containerClassName)}
      layout={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: avoidKeyboard ? keyboard : 0,
        left: 0,
      }}
    >
      <Pressable
        ref={backdropRef}
        onPress={dismissOnBackdropPress ? requestClose : undefined}
        accessibilityLabel="Dismiss"
        className={backdropClassName}
        layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        ref={panelRef}
        role="dialog"
        aria-modal={true}
        aria-label={accessibilityLabel}
        className={cn('flex flex-col', className)}
        layout={{ position: 'relative' }}
      >
        {children}
      </View>
    </View>
  );
}
