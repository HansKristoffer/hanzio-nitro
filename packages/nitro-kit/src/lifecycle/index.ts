import { useEffect, useRef } from 'react';

export type AppStateSubscriber = (
  listener: (state: 'active' | 'background') => void,
) => () => void;

/**
 * Invokes `onForeground` whenever the native app returns to `'active'` without
 * re-subscribing when callback references change.
 */
export function useAppForeground(
  subscribeAppState: AppStateSubscriber,
  onForeground: () => void,
): void {
  const callbackRef = useRef(onForeground);
  callbackRef.current = onForeground;

  useEffect(() => {
    return subscribeAppState((state) => {
      if (state === 'active') callbackRef.current();
    });
  }, [subscribeAppState]);
}
