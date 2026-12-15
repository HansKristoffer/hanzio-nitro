import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { SyncEngine } from './engine';
import type {
  ParamsArgs,
  RefreshOptions,
  ResourceData,
  ResourceMap,
  ResourceParams,
  ResourceState,
  SyncStatus,
  TriggerMap,
} from './types';

export interface UseResourceResult<TData> extends ResourceState<TData> {
  refresh: (options?: RefreshOptions) => Promise<void>;
}

/**
 * Synchronously reads a resource from the sync engine (persisted MMKV snapshot +
 * optimistic overlays) on the very first render, and only re-renders when that
 * specific resource's revision changes.
 */
export function useResource<
  TResources extends ResourceMap,
  TScreens extends string,
  TContext,
  TTriggers extends TriggerMap<TResources, TContext>,
  TName extends keyof TResources,
>(
  engine: SyncEngine<TResources, TScreens, TContext, TTriggers>,
  resource: TName,
  ...args: ParamsArgs<ResourceParams<TResources[TName]>>
): UseResourceResult<ResourceData<TResources[TName]>> {
  const params = args[0] as ResourceParams<TResources[TName]>;
  const resourceKey = (engine.getKey as (r: TName, p: unknown) => string)(resource, params);
  const latestParams = useRef(params);
  latestParams.current = params;

  const subscribe = useCallback(
    (onStoreChange: () => void) => engine.subscribe(resource, latestParams.current, onStoreChange),
    [engine, resource, resourceKey],
  );

  const getSnapshot = useCallback(
    () =>
      (engine.get as (r: TName, p: unknown) => ResourceState<ResourceData<TResources[TName]>>)(
        resource,
        latestParams.current,
      ),
    [engine, resource, resourceKey],
  );

  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const refresh = useCallback(
    (opts?: RefreshOptions) => engine.refresh(resource, latestParams.current, opts),
    [engine, resource, resourceKey],
  );

  return { ...state, refresh };
}

function safeContextSignature(ctx: unknown): string {
  if (ctx === null || ctx === undefined) return '';
  if (typeof ctx !== 'object') return String(ctx);
  try {
    return JSON.stringify(ctx, (_, value: unknown) =>
      typeof value === 'bigint' ? `${value.toString()}n` : value,
    );
  } catch {
    return String(Date.now());
  }
}

/**
 * Registers the currently active screen & context with the sync engine so 1-hop
 * prefetches and screen-scoped polling follow navigation automatically, and clears
 * the screen on unmount if it is still active.
 */
export function useSyncScreen<
  TResources extends ResourceMap,
  TScreens extends string,
  TContext,
  TTriggers extends TriggerMap<TResources, TContext>,
>(
  engine: SyncEngine<TResources, TScreens, TContext, TTriggers>,
  screen: TScreens | null,
  ctx: TContext,
): void {
  const latestCtx = useRef(ctx);
  latestCtx.current = ctx;
  const ctxSig = safeContextSignature(ctx);

  useEffect(() => {
    engine.setScreen(screen, latestCtx.current);
  }, [engine, screen, ctxSig]);

  useEffect(() => {
    return () => {
      if (screen !== null && engine.getStatus().screen === screen) {
        engine.setScreen(null, latestCtx.current);
      }
    };
  }, [engine, screen]);
}

/** Subscribes to global sync status (`screen`, `activeRequests`, `isPausedForIdle`, `lastError`). */
export function useSyncStatus<
  TResources extends ResourceMap,
  TScreens extends string,
  TContext,
  TTriggers extends TriggerMap<TResources, TContext>,
>(engine: SyncEngine<TResources, TScreens, TContext, TTriggers>): SyncStatus {
  const subscribe = useCallback(
    (onStoreChange: () => void) => engine.subscribeStatus(onStoreChange),
    [engine],
  );
  const getSnapshot = useCallback(() => engine.getStatus(), [engine]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
