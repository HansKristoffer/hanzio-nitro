import type { ViewProps } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Pressable, type PressableProps } from '../Pressable';
import { cn, isNitroRuntimeAvailable } from '../runtime';

type NativeAnimator = ReturnType<ViewRef['animate']>;

interface TabsContextValue {
  readonly value: string;
  readonly setValue: (next: string) => void;
  readonly animated: boolean;
  readonly registerTrigger: (tabValue: string, node: ViewRef | null) => void;
  readonly getTriggerNode: (tabValue: string) => ViewRef | null;
  readonly layoutVersion: number;
}

const TabsContext = createContext<TabsContextValue | null>(null);

export function useTabs(): { value: string; setValue: (next: string) => void; animated: boolean } {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs compound components must be rendered inside <Tabs>');
  return { value: ctx.value, setValue: ctx.setValue, animated: ctx.animated };
}

export interface TabsProps {
  /** Controlled active tab value. */
  value?: string;
  /** Initial active tab value for uncontrolled usage. */
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Animate indicator transitions (default `true`; set `false` for Reduce Motion). */
  animated?: boolean;
  children: ReactNode;
}

function TabsRoot({
  value: controlledValue,
  defaultValue = '',
  onValueChange,
  animated = true,
  children,
}: TabsProps) {
  const [uncontrolled, setUncontrolled] = useState(defaultValue);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const isControlled = controlledValue !== undefined;
  const activeValue = isControlled ? controlledValue : uncontrolled;
  const onValueChangeRef = useRef(onValueChange);
  const triggersRef = useRef(new Map<string, ViewRef>());

  useLayoutEffect(() => {
    onValueChangeRef.current = onValueChange;
  });

  const setValue = useCallback(
    (next: string) => {
      if (!isControlled) setUncontrolled(next);
      onValueChangeRef.current?.(next);
    },
    [isControlled],
  );

  const registerTrigger = useCallback((tabValue: string, node: ViewRef | null) => {
    const map = triggersRef.current;
    if (node) {
      if (map.get(tabValue) !== node) {
        map.set(tabValue, node);
        setLayoutVersion((v) => v + 1);
      }
    } else if (map.delete(tabValue)) {
      setLayoutVersion((v) => v + 1);
    }
  }, []);

  const getTriggerNode = useCallback(
    (tabValue: string) => triggersRef.current.get(tabValue) ?? null,
    [],
  );

  const contextValue = useMemo<TabsContextValue>(
    () => ({
      value: activeValue,
      setValue,
      animated,
      registerTrigger,
      getTriggerNode,
      layoutVersion,
    }),
    [activeValue, setValue, animated, registerTrigger, getTriggerNode, layoutVersion],
  );

  return <TabsContext.Provider value={contextValue}>{children}</TabsContext.Provider>;
}

export interface TabsListProps extends ViewProps {
  children: ReactNode;
}

function TabsList({ className, children, ...rest }: TabsListProps) {
  if (!isNitroRuntimeAvailable()) return null;
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  return (
    <View role="tablist" className={cn('flex flex-row relative', className)} {...rest}>
      {children}
    </View>
  );
}

export interface TabsTriggerProps extends Omit<PressableProps, 'children'> {
  value: string;
  children: ReactNode | ((state: { isSelected: boolean }) => ReactNode);
}

function TabsTrigger({ value, onPress, children, ...rest }: TabsTriggerProps) {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs.Trigger must be rendered inside <Tabs>');
  const isSelected = ctx.value === value;

  const refCallback = useCallback(
    (node: ViewRef | null) => {
      ctx.registerTrigger(value, node);
    },
    [ctx.registerTrigger, value],
  );

  const handlePress = useCallback(() => {
    if (!isSelected) ctx.setValue(value);
    onPress?.();
  }, [ctx.setValue, value, onPress, isSelected]);

  return (
    <Pressable
      ref={refCallback}
      role="tab"
      aria-selected={isSelected}
      onPress={handlePress}
      {...rest}
    >
      {typeof children === 'function' ? children({ isSelected }) : children}
    </Pressable>
  );
}

export interface TabsIndicatorProps extends ViewProps {
  /** Override root `animated` setting for the sliding indicator. */
  animated?: boolean;
}

function TabsIndicator(props: TabsIndicatorProps) {
  return isNitroRuntimeAvailable() ? <NativeIndicator {...props} /> : null;
}

/** Measure after native layout, then move one indicator between the real trigger frames. */
function NativeIndicator({ animated, layout, style, ...rest }: TabsIndicatorProps) {
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  const { useRootContext } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  const controller = useRootContext();
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs.Indicator must be rendered inside <Tabs>');

  const indicatorRef = useRef<ViewRef | null>(null);
  const animRef = useRef<NativeAnimator | null>(null);
  const last = useRef<{ value: string; frame: ReturnType<ViewRef['getFrame']> } | null>(null);
  const shouldAnimate = animated ?? ctx.animated;

  const position = useCallback(() => {
    const indicator = indicatorRef.current;
    if (!indicator) return;
    const trigger = ctx.getTriggerNode(ctx.value)?.getFrame();
    const previous = last.current;
    if (!trigger || trigger.width <= 0) {
      animRef.current?.stopAnimation(true);
      animRef.current = null;
      last.current = null;
      indicator.opacity = 0;
      return;
    }

    const current = indicator.getFrame();
    const frame = {
      x: trigger.x,
      y: current.y,
      width: trigger.width,
      height: current.height || trigger.height,
    };
    const changed = previous && previous.value !== ctx.value;
    if (
      !changed &&
      previous &&
      shouldAnimate &&
      current.width > 0 &&
      previous.frame.x === frame.x &&
      previous.frame.y === frame.y &&
      previous.frame.width === frame.width &&
      previous.frame.height === frame.height
    )
      return;

    animRef.current?.stopAnimation(true);
    animRef.current = null;
    last.current = { value: ctx.value, frame };
    indicator.opacity = 1;
    if (!previous || !changed || !shouldAnimate) {
      indicator.setFrame(frame);
      return;
    }

    // A layout pass can reset an absolutely positioned indicator's width.
    if (!current.width) indicator.setFrame(previous.frame);
    const spring = indicator.animateSpring(0.28, 0.95, () => indicator.setFrame(frame));
    animRef.current = spring;
    spring.startAnimation();
  }, [ctx.getTriggerNode, ctx.value, shouldAnimate]);

  useLayoutEffect(() => {
    // On mount the triggers can still have their previous layout, for example
    // when larger text just switched a vertical list back to a tab bar.
    if (last.current) return position();
    const frame = requestAnimationFrame(position);
    return () => cancelAnimationFrame(frame);
  });
  useEffect(() => {
    let frame: number | undefined;
    const subscription = controller.addOnSizeChangedListener(() => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    });
    return () => {
      subscription.remove();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [controller, position]);

  useLayoutEffect(() => () => animRef.current?.stopAnimation(true), []);

  return (
    <View
      {...rest}
      ref={indicatorRef}
      isUserInteractionEnabled={false}
      aria-hidden
      layout={{ position: 'absolute', left: 0, bottom: 0, height: 2, ...layout }}
      style={{ ...style, opacity: 0 }}
    />
  );
}

export interface TabsContentProps extends ViewProps {
  value: string;
  /** Keep content mounted when inactive (default `false`). */
  forceMount?: boolean;
  children: ReactNode;
}

function TabsContent({ value, forceMount = false, children, layout, ...rest }: TabsContentProps) {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs.Content must be rendered inside <Tabs>');
  const isSelected = ctx.value === value;
  if (!isSelected && !forceMount) return null;
  if (!isNitroRuntimeAvailable()) return null;

  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  return (
    <View
      {...rest}
      role="tabpanel"
      inert={!isSelected || rest.inert}
      layout={isSelected ? layout : { ...layout, display: 'none' }}
    >
      {children}
    </View>
  );
}

export const Tabs = Object.assign(TabsRoot, {
  List: TabsList,
  Trigger: TabsTrigger,
  Indicator: TabsIndicator,
  Content: TabsContent,
});
