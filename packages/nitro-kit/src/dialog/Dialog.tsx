import type { ViewRef } from 'nitro-ui-renderer';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable } from '../Pressable';
import { afterPaint, cn, isNitroRuntimeAvailable } from '../runtime';

const EXIT_MS = 150;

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
  /** Mount above native navigation chrome for the whole enter and exit transition. */
  renderContainer?: (content: ReactNode) => ReactNode;
}

/** Keep the surface mounted for the same exit on backdrop, action and controlled closes. */
export function Dialog(props: DialogProps) {
  return isNitroRuntimeAvailable() ? <NativeDialog {...props} /> : null;
}

function NativeDialog(props: DialogProps) {
  const [present, setPresent] = useState(props.open);
  useLayoutEffect(() => {
    if (props.open) setPresent(true);
    else if (present) {
      const { Keyboard } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
      void Keyboard.dismiss().catch((error) =>
        console.warn('Dialog keyboard dismissal failed', error),
      );
      if (props.animated === false) return setPresent(false);
      const timer = setTimeout(() => setPresent(false), EXIT_MS);
      return () => clearTimeout(timer);
    }
  }, [props.open, props.animated, present]);

  if (!props.open && (!present || props.animated === false)) return null;
  const surface = <DialogSurface {...props} />;
  return props.renderContainer ? props.renderContainer(surface) : surface;
}

function DialogSurface({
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
  const { AnimationCurve, useKeyboardInset } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');

  const keyboard = useKeyboardInset();
  const panelRef = useRef<ViewRef | null>(null);
  const backdropRef = useRef<ViewRef | null>(null);
  const firstPaint = useRef(true);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || !backdrop) return;

    const opacity = open ? 1 : 0;
    const scale = open ? 1 : 0.96;
    const position = () => {
      panel.opacity = opacity;
      panel.setScale(scale, scale, 1);
    };
    if (firstPaint.current && animated) {
      panel.opacity = 0;
      panel.setScale(0.95, 0.95, 1);
      backdrop.opacity = 0;
    }
    firstPaint.current = false;
    if (!animated) {
      position();
      backdrop.opacity = opacity;
      return;
    }

    const move = open
      ? panel.animateSpring(0.32, 0.95, position)
      : panel.animate(EXIT_MS / 1000, AnimationCurve.EaseOut, position);
    const fade = backdrop.animate(open ? 0.2 : EXIT_MS / 1000, AnimationCurve.EaseOut, () => {
      backdrop.opacity = opacity;
    });
    const start = () => {
      move.startAnimation();
      fade.startAnimation();
    };
    const cancelStart = open ? afterPaint(start) : undefined;
    if (!open) start();
    return () => {
      cancelStart?.();
      move.stopAnimation(true);
      fade.stopAnimation(true);
    };
  }, [open, animated, AnimationCurve]);

  return (
    <View
      className={cn('flex flex-col items-center justify-center', containerClassName)}
      layout={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        paddingBottom: avoidKeyboard ? keyboard : 0,
        left: 0,
      }}
    >
      <Pressable
        ref={backdropRef}
        onPress={open && dismissOnBackdropPress ? onClose : undefined}
        aria-hidden={!open || !dismissOnBackdropPress}
        accessibilityLabel={dismissOnBackdropPress ? 'Dismiss' : undefined}
        className={backdropClassName}
        layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        ref={panelRef}
        inert={!open}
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
