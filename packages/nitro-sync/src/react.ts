import { useCallback, useEffect, useSyncExternalStore } from 'react';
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
  const paramsKey = JSON.stringify(params ?? null);

  const subscribe = useCallback(
    (onStoreChange: () => void) => engine.subscribe(resource, params, onStoreChange),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, resource, paramsKey],
  );

  const getSnapshot = useCallback(
    () => (engine.get as (r: TName, p: unknown) => ResourceState<ResourceData<TResources[TName]>>)(resource, params),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, resource, paramsKey],
  );

  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const refresh = useCallback(
    (opts?: RefreshOptions) => engine.refresh(resource, params, opts),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, resource, paramsKey],
  );

  return { ...state, refresh };
}

/**
 * Registers the currently active screen & context with the sync engine so 1-hop
 * prefetches and screen-scoped polling follow navigation automatically.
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
  const ctxKey = JSON.stringify(ctx ?? null);
  useEffect(() => {
    engine.setScreen(screen, ctx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, screen, ctxKey]);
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
