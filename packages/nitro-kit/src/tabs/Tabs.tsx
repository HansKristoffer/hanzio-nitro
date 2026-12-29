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
    ctx.setValue(value);
    onPress?.();
  }, [ctx.setValue, value, onPress]);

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

/**
 * Sliding indicator that tracks the active `<Tabs.Trigger>` frame.
 * Snaps immediately on first measurement (`hasMeasured` guard) and springs with a critically-damped
 * interruptible `Animator` on subsequent tab changes.
 */
function TabsIndicator({ animated: localAnimated, layout, ...rest }: TabsIndicatorProps) {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs.Indicator must be rendered inside <Tabs>');

  const indicatorRef = useRef<ViewRef | null>(null);
  const animRef = useRef<NativeAnimator | null>(null);
  const hasMeasuredRef = useRef(false);
  const shouldAnimate = localAnimated ?? ctx.animated;

  useEffect(() => {
    if (!isNitroRuntimeAvailable()) return;

    const position = () => {
      const indicator = indicatorRef.current;
      const trigger = ctx.getTriggerNode(ctx.value);
      if (!indicator || !trigger) return;
      const frame = trigger.getFrame();
      if (frame.width <= 0) return;

      if (animRef.current) {
        animRef.current.stopAnimation(true);
        animRef.current = null;
      }

      const applyTarget = () => {
        const currentFrame = indicator.getFrame();
        indicator.setFrame({
          x: frame.x,
          y: currentFrame.y,
          width: frame.width,
          height: currentFrame.height > 0 ? currentFrame.height : frame.height,
        });
        indicator.opacity = 1;
      };

      if (!hasMeasuredRef.current || !shouldAnimate) {
        hasMeasuredRef.current = true;
        applyTarget();
        return;
      }

      const spring = indicator.animateSpring(0.28, 0.95, applyTarget);
      animRef.current = spring;
      spring.startAnimation();
    };

    const id = setTimeout(position, 0);
    return () => clearTimeout(id);
  }, [ctx.value, ctx.layoutVersion, ctx.getTriggerNode, shouldAnimate]);

  useEffect(() => {
    return () => {
      if (animRef.current) {
        animRef.current.stopAnimation(true);
        animRef.current = null;
      }
    };
  }, []);

  if (!isNitroRuntimeAvailable()) return null;
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');

  return (
    <View
      ref={indicatorRef}
      isUserInteractionEnabled={false}
      layout={{ position: 'absolute', left: 0, bottom: 0, height: 2, ...layout }}
      style={{ opacity: 0 }}
      {...rest}
    />
  );
}

export interface TabsContentProps extends ViewProps {
  value: string;
  /** Keep content mounted when inactive (default `false`). */
  forceMount?: boolean;
  children: ReactNode;
}

function TabsContent({ value, forceMount = false, children, ...rest }: TabsContentProps) {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs.Content must be rendered inside <Tabs>');
  const isSelected = ctx.value === value;
  if (!isSelected && !forceMount) return null;
  if (!isNitroRuntimeAvailable()) return null;

  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  return (
    <View
      role="tabpanel"
      style={!isSelected ? { opacity: 0 } : undefined}
      layout={!isSelected ? { display: 'none' } : undefined}
      {...rest}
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
