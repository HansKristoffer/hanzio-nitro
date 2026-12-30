// Adapted from expo-blur-drawer © 2026 Mehdi Davoodi. See BlurDrawer.LICENSE.
import type { SharedViewProps } from 'nitro-ui-renderer';
import {
  createContext,
  useCallback,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import type { BlurDrawerOptions, HanzioBlurDrawer } from './HanzioUI.nitro';

export type BlurDrawerSide = 'left' | 'right';
export interface BlurDrawerTint {
  /** CSS hex or rgb(a) colors, starting on the drawer side. */
  near: string;
  far: string;
}

export interface BlurDrawerRef {
  open(): void;
  close(): void;
  toggle(): void;
}

export interface BlurDrawerProps extends SharedViewProps {
  ref?: Ref<BlurDrawerRef>;
  /** Menu content slides and fades in. The screen behind it stays in place. */
  drawer: ReactNode;
  /** A stationary layer above the menu. Position its contents within the full view. */
  footer?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onTransitionEnd?: (open: boolean) => void;
  /** 0 closed, 1 open. Pulling past the end can briefly exceed 1. */
  onProgress?: (progress: number) => void;
  side?: BlurDrawerSide;
  /** Panel width and outside press boundary. Defaults to 80%. */
  drawerWidth?: number | `${number}%`;
  /** Drag travel in points. Defaults to 40% of the view width, capped at 172. */
  slideDistance?: number;
  gestureEnabled?: boolean;
  /** Limit opening swipes to this many points from the side. Defaults to the whole view. */
  edgeWidth?: number | 'full';
  /** Peak radius in points, approximated with system materials on iOS. Defaults to 24. */
  blurRadius?: number;
  /** Fraction of the peak blur at the opposite edge. Defaults to 0.3. */
  blurFalloff?: number;
  tint?: 'auto' | 'light' | 'dark' | BlurDrawerTint;
  /** Height in points over which the panel fades out at the bottom. */
  bottomFade?: number;
  /** Cover the existing keyboard where possible, keeping its input focused. Defaults to true. */
  overKeyboard?: boolean;
  closeOnPressOutside?: boolean;
}

const BlurDrawerContext = createContext<(BlurDrawerRef & { isOpen: boolean }) | null>(null);

export function useBlurDrawer() {
  const value = useContext(BlurDrawerContext);
  if (!value) throw new Error('useBlurDrawer must be called inside a BlurDrawer.');
  return value;
}

const light = { near: '#c8c8c9b3', far: '#ffffff59' };
const dark = { near: '#0c0c0dc7', far: '#00000066' };

function nonnegative(value: number | undefined, fallback: number) {
  return value != null && Number.isFinite(value) ? Math.max(0, value) : fallback;
}

export function drawerOptions(
  props: BlurDrawerProps,
  isOpen: boolean,
  eventCount: number,
  isDark: boolean,
): BlurDrawerOptions {
  const { edgeWidth, slideDistance } = props;
  const tint = props.tint ?? 'auto';
  const useDarkTint = tint === 'dark' || (tint === 'auto' && isDark);
  const colors = typeof tint === 'object' ? tint : useDarkTint ? dark : light;
  return {
    isOpen,
    eventCount,
    fromRight: props.side === 'right',
    gestureEnabled: props.gestureEnabled ?? true,
    edgeWidth: edgeWidth === 'full' ? -1 : nonnegative(edgeWidth, -1),
    slideDistance: nonnegative(slideDistance, 0) || -1,
    blurRadius: nonnegative(props.blurRadius, 24),
    blurFalloff: Math.min(1, nonnegative(props.blurFalloff, 0.3)),
    tintNear: colors.near,
    tintFar: colors.far,
    bottomFade: nonnegative(props.bottomFade, 0),
    overKeyboard: props.overKeyboard ?? true,
    closeOnPressOutside: props.closeOnPressOutside ?? true,
  };
}

interface HostProps extends SharedViewProps {
  options: BlurDrawerOptions;
  onStateChange: (open: boolean, eventCount: number) => void;
  onTransitionEnd?: BlurDrawerProps['onTransitionEnd'];
  onProgress?: BlurDrawerProps['onProgress'];
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    HanzioBlurDrawer: { view: HanzioBlurDrawer; props: HostProps };
  }
}

const defaultLayout = { width: '100%', height: '100%' } as const;
const fill = { ...defaultLayout, position: 'absolute', top: 0, left: 0 } as const;

function createRuntime() {
  const { View, registerView, viewPropsSetters, useColorScheme } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  const { HanzioBlurDrawer: NativeDrawer } = require('#nitro/HanzioBlurDrawer') as {
    HanzioBlurDrawer: new () => HanzioBlurDrawer;
  };
  const Host = registerView('HanzioBlurDrawer', () => new NativeDrawer(), {
    ...viewPropsSetters,
    options: (view, options, previous) => {
      // The navigator can rerender without changing any of the drawer's native options.
      let key: keyof BlurDrawerOptions;
      for (key in options) {
        if (options[key] !== previous?.[key]) return view.configure(options);
      }
    },
    onStateChange: (view, listener) => view.setOnStateChange(listener),
    onTransitionEnd: (view, listener) => view.setOnTransitionEnd(listener),
    onProgress: (view, listener) => view.setOnProgress(listener),
  });
  return { Host, View, useColorScheme };
}

let runtime: ReturnType<typeof createRuntime> | undefined;

export function BlurDrawer(props: BlurDrawerProps) {
  if (!('NitroModulesProxy' in globalThis)) return null;
  runtime ??= createRuntime();
  const { Host, View, useColorScheme } = runtime;
  const { open, onOpenChange, drawerWidth = '80%' } = props;
  const [ownOpen, setOwnOpen] = useState(props.defaultOpen ?? false);
  const [eventCount, setEventCount] = useState(0);
  const isOpen = open ?? ownOpen;
  const latest = useRef({ isOpen, controlled: open !== undefined, onOpenChange });
  useLayoutEffect(() => {
    latest.current = { isOpen, controlled: open !== undefined, onOpenChange };
  });

  const change = useCallback((next: boolean) => {
    if (next === latest.current.isOpen) return;
    if (!latest.current.controlled) {
      latest.current.isOpen = next;
      setOwnOpen(next);
    }
    latest.current.onOpenChange?.(next);
  }, []);
  const controls = useMemo(() => ({
    open: () => change(true),
    close: () => change(false),
    toggle: () => change(!latest.current.isOpen),
  }), [change]);
  const value = useMemo(() => ({ ...controls, isOpen }), [controls, isOpen]);
  useImperativeHandle(props.ref, () => controls, [controls]);

  const onStateChange = useCallback((next: boolean, count: number) => {
    // Acknowledge even a rejected controlled gesture so native can spring back.
    setEventCount(count);
    change(next);
  }, [change]);

  const options = drawerOptions(props, isOpen, eventCount, useColorScheme() === 'dark');
  const panelLayout = useMemo<SharedViewProps['layout']>(() => ({
    position: 'absolute', top: 0, height: '100%', width: drawerWidth,
    ...(options.fromRight ? { right: 0 } : { left: 0 }),
  }), [options.fromRight, drawerWidth]);
  return (
    <BlurDrawerContext.Provider value={value}>
      <Host
        layout={props.layout ?? defaultLayout}
        style={props.style}
        gestureRecognizers={props.gestureRecognizers}
        isUserInteractionEnabled={props.isUserInteractionEnabled}
        onStateChange={onStateChange}
        onTransitionEnd={props.onTransitionEnd}
        onProgress={props.onProgress}
        options={options}
      >
        <View layout={fill}>{props.children}</View>
        <View layout={panelLayout}>{props.drawer}</View>
        <View layout={fill}>{props.footer}</View>
      </Host>
    </BlurDrawerContext.Provider>
  );
}
