import type { ViewProps } from '@nucss/nitro-ui';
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

const REVEAL_MS = 200;

export type AccordionSelectionMode = 'single' | 'multiple';

/**
 * Pure state transition for toggling an accordion item in `'single'` or `'multiple'` mode.
 */
export function toggleAccordionValue(
  current: readonly string[],
  itemValue: string,
  selectionMode: AccordionSelectionMode = 'single',
  isCollapsible = true,
): string[] {
  const isOpen = current.includes(itemValue);
  if (selectionMode === 'single') {
    if (isOpen) return isCollapsible ? [] : [itemValue];
    return [itemValue];
  }
  if (isOpen) {
    if (!isCollapsible && current.length <= 1) return [...current];
    return current.filter((v) => v !== itemValue);
  }
  return [...current, itemValue];
}

interface AccordionContextValue {
  readonly expandedValues: readonly string[];
  readonly toggle: (itemValue: string) => void;
  readonly animated: boolean;
}

interface AccordionItemContextValue {
  readonly value: string;
  readonly isExpanded: boolean;
  readonly isDisabled: boolean;
  readonly toggle: () => void;
}

const AccordionContext = createContext<AccordionContextValue | null>(null);
const AccordionItemContext = createContext<AccordionItemContextValue | null>(null);

export function useAccordionItem(): AccordionItemContextValue {
  const ctx = useContext(AccordionItemContext);
  if (!ctx) throw new Error('useAccordionItem must be called inside <Accordion.Item>');
  return ctx;
}

export interface AccordionProps {
  selectionMode?: AccordionSelectionMode;
  /** Allow collapsing the last open item (default `true`). */
  isCollapsible?: boolean;
  /** Controlled expanded item values. */
  value?: string[];
  /** Initial expanded item values for uncontrolled usage. */
  defaultValue?: string[];
  onValueChange?: (values: string[]) => void;
  /** Animate content reveals (default `true`; set `false` for Reduce Motion). */
  animated?: boolean;
  children: ReactNode;
}

function AccordionRoot({
  selectionMode = 'single',
  isCollapsible = true,
  value: controlledValue,
  defaultValue = [],
  onValueChange,
  animated = true,
  children,
}: AccordionProps) {
  const [uncontrolled, setUncontrolled] = useState<string[]>(defaultValue);
  const isControlled = controlledValue !== undefined;
  const expandedValues = isControlled ? controlledValue : uncontrolled;
  const latestExpandedRef = useRef<readonly string[]>(expandedValues);
  const onValueChangeRef = useRef(onValueChange);

  useLayoutEffect(() => {
    latestExpandedRef.current = expandedValues;
    onValueChangeRef.current = onValueChange;
  });

  const toggle = useCallback(
    (itemValue: string) => {
      const next = toggleAccordionValue(
        latestExpandedRef.current,
        itemValue,
        selectionMode,
        isCollapsible,
      );
      if (!isControlled) {
        latestExpandedRef.current = next;
        setUncontrolled(next);
      }
      onValueChangeRef.current?.(next);
    },
    [isControlled, selectionMode, isCollapsible],
  );

  const contextValue = useMemo<AccordionContextValue>(
    () => ({ expandedValues, toggle, animated }),
    [expandedValues, toggle, animated],
  );

  return <AccordionContext.Provider value={contextValue}>{children}</AccordionContext.Provider>;
}

export interface AccordionItemProps extends ViewProps {
  value: string;
  isDisabled?: boolean;
  children: ReactNode;
}

function AccordionItem({ value, isDisabled = false, children, ...rest }: AccordionItemProps) {
  const ctx = useContext(AccordionContext);
  if (!ctx) throw new Error('Accordion.Item must be rendered inside <Accordion>');

  const isExpanded = ctx.expandedValues.includes(value);
  const toggle = useCallback(() => {
    if (!isDisabled) ctx.toggle(value);
  }, [ctx.toggle, value, isDisabled]);

  const itemContext = useMemo<AccordionItemContextValue>(
    () => ({ value, isExpanded, isDisabled, toggle }),
    [value, isExpanded, isDisabled, toggle],
  );

  if (!isNitroRuntimeAvailable()) {
    return (
      <AccordionItemContext.Provider value={itemContext}>{children}</AccordionItemContext.Provider>
    );
  }

  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  return (
    <AccordionItemContext.Provider value={itemContext}>
      <View {...rest}>{children}</View>
    </AccordionItemContext.Provider>
  );
}

export interface AccordionTriggerProps extends Omit<PressableProps, 'children'> {
  children: ReactNode | ((state: { isExpanded: boolean; isDisabled: boolean }) => ReactNode);
}

function AccordionTrigger({
  onPress,
  isDisabled: localDisabled,
  children,
  ...rest
}: AccordionTriggerProps) {
  const item = useAccordionItem();
  const disabled = Boolean(localDisabled || item.isDisabled || rest.disabled);

  const handlePress = useCallback(() => {
    if (disabled) return;
    item.toggle();
    onPress?.();
  }, [disabled, item.toggle, onPress]);

  return (
    <Pressable
      role="button"
      aria-expanded={item.isExpanded}
      isDisabled={disabled}
      onPress={handlePress}
      {...rest}
    >
      {typeof children === 'function'
        ? children({ isExpanded: item.isExpanded, isDisabled: disabled })
        : children}
    </Pressable>
  );
}

export interface AccordionContentProps extends ViewProps {
  animated?: boolean;
  children: ReactNode;
}

function AccordionContent({ animated: localAnimated, children, ...rest }: AccordionContentProps) {
  const root = useContext(AccordionContext);
  const item = useAccordionItem();
  const shouldAnimate = localAnimated ?? root?.animated ?? true;
  const [present, setPresent] = useState(item.isExpanded);

  // Keep the content measurable while closing. Reopening cancels removal and
  // lets the native CSS transition reverse from the current height.
  useEffect(() => {
    if (item.isExpanded || !shouldAnimate) {
      setPresent(item.isExpanded);
      return;
    }
    if (!present) return;
    const timer = setTimeout(() => setPresent(false), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [item.isExpanded, shouldAnimate, present]);

  if (!isNitroRuntimeAvailable() || (!item.isExpanded && !(shouldAnimate && present))) return null;
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  const content = <View {...rest}>{children}</View>;
  if (!shouldAnimate) return content;

  return (
    <View
      inert={!item.isExpanded}
      aria-hidden={!item.isExpanded}
      className={cn(
        'overflow-hidden [interpolate-size:allow-keywords] transition-[height,opacity] duration-200 ease-out motion-reduce:transition-none',
        item.isExpanded ? 'h-auto opacity-100 starting:h-0 starting:opacity-0' : 'h-0 opacity-0',
      )}
    >
      {content}
    </View>
  );
}

export const Accordion = Object.assign(AccordionRoot, {
  Item: AccordionItem,
  Trigger: AccordionTrigger,
  Content: AccordionContent,
});
