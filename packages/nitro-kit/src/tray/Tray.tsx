import type { TextProps, ViewProps } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Pressable, type PressableProps } from '../Pressable';
import { isNitroRuntimeAvailable } from '../runtime';
import {
  backdropOpacityForDrag,
  rubberBandOffset,
  shouldDismissSheet,
  shouldDragSheet,
} from '../sheet/physics';
import { spring, TrayMotion, type TrayAnimation, type TrayTransition } from './motion';

export interface TrayRootProps {
  children: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  view?: string;
  defaultView?: string;
  onViewChange?: (view: string) => void;
  resetOnClose?: boolean;
  transition?: TrayTransition;
  animation?: TrayAnimation;
  animated?: boolean;
}

export interface TrayState {
  open: boolean;
  setOpen: (open: boolean) => void;
  close: () => void;
  view?: string;
  setView: (name: string) => void;
  goBack: () => void;
  canGoBack: boolean;
  fullScreen: boolean;
  setFullScreen: (value: boolean) => void;
}

interface Context extends TrayState {
  trigger: RefObject<ViewRef | null>;
  transition?: TrayTransition;
  animation: TrayAnimation;
  animated: boolean;
  registerViews: (views: ViewInfo[]) => void;
  didClose: () => void;
}

type ViewInfo = Pick<TrayViewProps, 'name' | 'fullScreen'>;

const TrayContext = createContext<Context | null>(null);

function useContextValue() {
  const value = useContext(TrayContext);
  if (!value) throw new Error('Tray components must be rendered inside <Tray.Root>');
  return value;
}

export function useTray(): TrayState {
  return useContextValue();
}

export function navigate(stack: string[], next: string) {
  if (stack[stack.length - 1] === next) return stack;
  const index = stack.indexOf(next);
  return index < 0 ? [...stack, next] : stack.slice(0, index + 1);
}

function Root({
  children,
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  view: controlledView,
  defaultView,
  onViewChange,
  resetOnClose = true,
  transition,
  animation = 'default',
  animated = true,
}: TrayRootProps) {
  const trigger = useRef<ViewRef | null>(null);
  const [visible, setVisible] = useState(defaultOpen);
  const [views, setViews] = useState<ViewInfo[]>([]);
  function registerViews(next: ViewInfo[]) {
    if (
      views.length !== next.length ||
      next.some((item, i) => item.name !== views[i]?.name || item.fullScreen !== views[i]?.fullScreen)
    ) {
      setViews(next);
    }
  }
  const initial = defaultView ?? controlledView ?? views[0]?.name;
  const [history, setHistory] = useState<string[]>([]);
  const [expanded, setFullScreen] = useState(false);
  const open = controlled ?? visible;
  const view = controlledView ?? history[history.length - 1] ?? initial;
  // Only accepted controlled changes belong in the back stack.
  useLayoutEffect(() => {
    if (!open || view === undefined) return;
    setHistory((stack) => navigate(stack, view));
  }, [open, view]);
  const fullScreen = expanded || !!views.find((item) => item.name === view)?.fullScreen;

  function setOpen(next: boolean) {
    if (next === open) return;
    if (controlled === undefined) setVisible(next);
    onOpenChange?.(next);
  }

  function setView(next: string) {
    if (next === view) return;
    if (controlledView === undefined) setHistory((stack) => navigate(stack, next));
    onViewChange?.(next);
  }

  function didClose() {
    setFullScreen(false);
    if (!resetOnClose) return;
    setHistory([]);
    if (controlledView !== undefined && initial !== undefined && controlledView !== initial) {
      onViewChange?.(initial);
    }
  }

  return (
    <TrayContext.Provider
      value={{
        open,
        setOpen,
        close: () => setOpen(false),
        view,
        setView,
        canGoBack: history.length > 1,
        goBack: () => {
          const previous = history[history.length - 2];
          if (previous !== undefined) setView(previous);
        },
        fullScreen,
        setFullScreen,
        registerViews,
        trigger,
        transition,
        animation,
        animated,
        didClose,
      }}
    >
      {children}
    </TrayContext.Provider>
  );
}

export interface TrayTriggerProps extends Omit<PressableProps, 'ref'> {
  morph?: boolean;
}

function Trigger({ morph, onPress, ...props }: TrayTriggerProps) {
  const { trigger, setOpen, transition, open } = useContextValue();
  const origin = useRef<ViewRef | null>(null);
  const register = useCallback(
    (node: ViewRef | null) => {
      if (!trigger.current || trigger.current === origin.current) trigger.current = node;
      origin.current = node;
    },
    [trigger],
  );
  return (
    <Pressable
      {...props}
      ref={(morph ?? transition === 'morph') ? register : undefined}
      aria-expanded={open}
      onPress={() => {
        onPress?.();
        trigger.current = origin.current;
        setOpen(true);
      }}
    />
  );
}

function Close({ onPress, ...props }: PressableProps) {
  const { open, close } = useTray();
  return (
    <Pressable
      {...props}
      onPress={() => {
        if (!open) return;
        onPress?.();
        close();
      }}
    />
  );
}

export interface TrayContentProps {
  children: ReactNode;
  className?: string;
  backdropClassName?: string;
  cornerRadius?: number;
  backgroundColor?: NonNullable<ViewProps['style']>['background'];
  dismissible?: boolean;
  fullScreen?: boolean;
  horizontalInset?: number;
  bottomOffset?: number;
  draggable?: boolean;
  maxWidth?: number;
  accessibilityLabel?: string;
}

function Content(props: TrayContentProps) {
  const { open, didClose } = useContextValue();
  const [retained, setRetained] = useState(false);
  useLayoutEffect(() => {
    if (open) setRetained(true);
  }, [open]);
  if ((!open && !retained) || !isNitroRuntimeAvailable()) return null;
  return (
    <Surface
      {...props}
      ready={retained}
      finish={() => {
        setRetained(false);
        didClose();
      }}
    />
  );
}

const fill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

function Surface({
  children,
  className,
  backdropClassName,
  backgroundColor,
  cornerRadius = 28,
  dismissible = true,
  fullScreen,
  horizontalInset = 12,
  bottomOffset = 12,
  draggable = true,
  maxWidth,
  accessibilityLabel,
  finish,
  ready,
}: TrayContentProps & { ready: boolean; finish: () => void }) {
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  const {
    Keyboard,
    GestureRecognizerState: State,
    PanGestureRecognizer,
    useKeyboardInset,
    useSafeAreaInsets,
  } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  const safe = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const tray = useContextValue();
  const expanded = fullScreen || tray.fullScreen;
  const host = useRef<ViewRef>(null);
  const panel = useRef<ViewRef>(null);
  const backdrop = useRef<ViewRef>(null);
  const [motion] = useState(() => new TrayMotion());
  const current = useRef(tray);

  const bottom = Math.max(safe.bottom + keyboard, expanded ? 0 : bottomOffset);
  const openBottom = useRef(bottom);
  useLayoutEffect(() => {
    if (tray.open) openBottom.current = bottom;
  }, [tray.open, bottom]);
  useLayoutEffect(() => {
    if (!tray.open)
      void Keyboard.dismiss().catch((error) => console.warn('Tray keyboard dismissal failed', error));
  }, [Keyboard, tray.open]);
  useLayoutEffect(() => () => motion.dispose(), [motion]);
  useLayoutEffect(() => {
    current.current = tray;
    // Let the first Body registration resolve fullscreen geometry before measuring.
    if (!ready || !host.current || !panel.current || !backdrop.current) return;
    if (typeof host.current.getFrameInWindow !== 'function') {
      throw new Error('Tray requires nitro-ui-renderer 0.7 or newer for window measurements.');
    }
    motion.update({
      host: host.current,
      panel: panel.current,
      backdrop: backdrop.current,
      trigger: tray.trigger,
      transition: tray.trigger.current ? 'morph' : (tray.transition ?? 'slide'),
      animation: tray.animation,
      animated: tray.animated,
      open: tray.open,
      didClose: finish,
    });
  });

  useLayoutEffect(() => {
    if (!ready || !tray.open || !tray.animated) return;
    const observe = () => {
      motion.checkLayout();
      frame = requestAnimationFrame(observe);
    };
    let frame = requestAnimationFrame(observe);
    return () => cancelAnimationFrame(frame);
  }, [motion, ready, tray.open, tray.animated]);

  const gestures = useMemo(() => {
    const pan = new PanGestureRecognizer();
    pan.gestureRecognizerShouldBegin = (gesture, view) => {
      const delta = gesture.translation(view);
      const { x, y } = delta.x || delta.y ? delta : gesture.velocity(view);
      return dismissible && draggable && current.current.open && shouldDragSheet(x, y, 0);
    };
    pan.onPan = (gesture, view) => {
      const card = panel.current;
      const shade = backdrop.current;
      const state = current.current;
      if (!card || !shade || !state.open) return;
      const height = card.getFrame().height;
      const { y } = gesture.translation(view);
      if (gesture.state === State.Began) motion.stop();
      if (gesture.state === State.Began || gesture.state === State.Changed) {
        card.setTranslation(0, rubberBandOffset(y), 0);
        shade.opacity = backdropOpacityForDrag(y, height);
      } else if (gesture.state === State.Ended || gesture.state === State.Cancelled) {
        if (gesture.state === State.Ended && shouldDismissSheet(y, gesture.velocity(view).y, height)) {
          state.close();
          // A controlled parent can reject dismissal. Restore only if still open after commit.
          requestAnimationFrame(() => {
            if (panel.current === card && current.current.open)
              motion.settle(card, shade, state.animation, state.animated);
          });
          return;
        }
        motion.settle(card, shade, state.animation, state.animated);
      }
    };
    return [pan];
  }, [dismissible, draggable, motion, PanGestureRecognizer, State]);

  useEffect(() => () => gestures.forEach((gesture) => gesture.dispose()), [gestures]);

  return (
    <View
      ref={host}
      layout={{
        ...fill,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        paddingLeft: Math.max(safe.left, expanded ? 0 : horizontalInset),
        paddingRight: Math.max(safe.right, expanded ? 0 : horizontalInset),
        paddingTop: safe.top,
        paddingBottom: tray.open ? bottom : openBottom.current,
      }}
    >
      <Pressable
        ref={backdrop}
        layout={fill}
        className={backdropClassName}
        aria-hidden={!dismissible || !tray.open}
        accessibilityLabel={dismissible ? 'Dismiss' : undefined}
        onPress={dismissible ? tray.close : () => {}}
      />
      <View
        ref={panel}
        inert={!tray.open}
        role="dialog"
        aria-modal={true}
        aria-label={accessibilityLabel}
        gestureRecognizers={gestures}
        className={className}
        style={{
          ...(backgroundColor !== undefined && { background: backgroundColor }),
          cornerRadius: expanded ? 0 : cornerRadius,
          cornerCurve: 'continuous',
        }}
        layout={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          flexShrink: 1,
          alignSelf: 'center',
          width: '100%',
          maxWidth: expanded ? undefined : maxWidth,
          flexGrow: expanded ? 1 : 0,
        }}
      >
        {children}
      </View>
    </View>
  );
}

export interface TrayViewProps extends ViewProps {
  name: string;
  fullScreen?: boolean;
}

function Section(props: ViewProps) {
  if (!isNitroRuntimeAvailable()) return null;
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  return <View {...props} />;
}

const flexible = { flexGrow: 1, flexShrink: 1, minHeight: 0 };
function NamedView({ name, fullScreen, layout, ...props }: TrayViewProps) {
  return useTray().view === name ? <Section {...props} layout={{ ...flexible, ...layout }} /> : null;
}

function Body({ children, layout, ...rest }: ViewProps) {
  const props = { ...rest, layout: { ...flexible, ...layout } };
  const tray = useContextValue();
  const views = Children.toArray(children).flatMap((child) =>
    isValidElement<TrayViewProps>(child) && child.type === NamedView
      ? [{ name: child.props.name, fullScreen: child.props.fullScreen }]
      : [],
  );
  useLayoutEffect(() => tray.registerViews(views));
  const view = tray.view ?? views[0]?.name;
  if (view === undefined || !views.length) return <Section {...props}>{children}</Section>;
  // Render the first view on the measuring commit, before registration reaches Root.
  return (
    <TrayContext.Provider value={{ ...tray, view }}>
      <Morph {...props} value={view}>
        {children}
      </Morph>
    </TrayContext.Provider>
  );
}

export interface TrayMorphProps extends ViewProps {
  value: string | number;
  transition?: TrayTransition;
}

function Morph({ value, transition, children, ...props }: TrayMorphProps) {
  const tray = useContext(TrayContext);
  const ref = useRef<ViewRef>(null);
  const before = useRef(value);
  useLayoutEffect(() => {
    const node = ref.current;
    const changed = before.current !== value;
    before.current = value;
    if (!node || !changed || tray?.animated === false) return;
    const kind = transition ?? tray?.transition ?? 'morph';
    node.opacity = 0;
    if (kind === 'slide') node.setTranslation(16, 0, 0);
    if (kind === 'scale' || kind === 'morph') node.setScale(0.94, 0.94, 1);
    const [duration, damping] = spring(tray?.animation ?? 'default');
    const restore = () => {
      node.opacity = 1;
      node.setTranslation(0, 0, 0);
      node.setScale(1, 1, 1);
    };
    const animator = node.animateSpring(duration, damping, restore);
    animator.startAnimation();
    return () => {
      animator.stopAnimation(true);
      restore();
    };
  }, [value, tray?.animated]);
  if (!isNitroRuntimeAvailable()) return null;
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  return (
    <View {...props} ref={ref}>
      {children}
    </View>
  );
}

function Label(props: TextProps) {
  if (!isNitroRuntimeAvailable()) return null;
  const { Text } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  return <Text {...props} />;
}

export const Tray = {
  Root,
  Trigger,
  Close,
  Content,
  Morph,
  Header: Section,
  Footer: Section,
  Body,
  View: NamedView,
  Title: Label,
  Description: Label,
};
