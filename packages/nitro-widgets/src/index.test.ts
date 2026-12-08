import { afterEach, describe, expect, test } from 'bun:test';
import {
  endAllLiveActivities,
  endLiveActivity,
  getWidgetData,
  hasInstalledWidget,
  isLiveActivitySupported,
  listActiveLiveActivityIds,
  removeWidgetData,
  resetWidgetsAdapter,
  setWidgetData,
  setWidgetsAdapter,
  startLiveActivity,
  subscribeLiveActivityPushToken,
  subscribePushToStartToken,
  updateLiveActivity,
} from './index';

afterEach(() => {
  resetWidgetsAdapter();
});

describe('@hanskristoffer/nitro-widgets', () => {
  test('publishes deduplicated JSON snapshots, reads, removes, and checks installed widgets', async () => {
    const published: Array<{ kind: string; json: string }> = [];
    const reloads: string[] = [];
    const store = new Map<string, string>();
    setWidgetsAdapter({
      setWidgetItem: (s, k, v) => {
        store.set(`${s}::${k}`, v);
      },
      getWidgetItem: (s, k) => store.get(`${s}::${k}`),
      removeWidgetItem: (s, k) => {
        store.delete(`${s}::${k}`);
      },
      publishWidgetSnapshot: (s, k, kind, json) => {
        store.set(`${s}::${k}`, json);
        published.push({ kind, json });
      },
      hasInstalledWidget: async (kind) => kind === 'NextSessionWidget',
      reloadAllTimelines: () => reloads.push('*'),
      reloadTimelines: (kind) => reloads.push(kind),
    });

    expect(await hasInstalledWidget('NextSessionWidget')).toBe(true);
    expect(await hasInstalledWidget('OtherWidget')).toBe(false);

    setWidgetData('group.demo.app', 'nextSession', { title: 'Aften-gus', clips: 4 }, {
      reloadKind: 'NextSessionWidget',
    });
    expect(getWidgetData<{ title: string; clips: number }>('group.demo.app', 'nextSession')).toEqual({
      title: 'Aften-gus',
      clips: 4,
    });
    expect(published).toHaveLength(1);
    expect(published[0]?.kind).toBe('NextSessionWidget');

    removeWidgetData('group.demo.app', 'nextSession');
    expect(getWidgetData('group.demo.app', 'nextSession')).toBeUndefined();
    expect(reloads).toEqual(['*']);
  });

  test('starts, updates, lists, and ends Live Activities via typed options', async () => {
    expect(isLiveActivitySupported()).toBe(false);

    const a = await startLiveActivity({
      kind: 'session-countdown',
      title: 'Aften-gus',
      subtitle: 'Nordhavn',
      status: 'Starts soon',
      endsAt: new Date('2026-12-08T19:00:00Z'),
      progress: 0.25,
      payload: { room: 'Sauna 1' },
    });
    const b = await startLiveActivity({ kind: 'session-countdown', title: 'Morgen-gus' });

    expect(listActiveLiveActivityIds()).toEqual([a.id, b.id]);
    expect(await updateLiveActivity(a.id, { status: 'Round 2', progress: 0.6 })).toBe(true);
    expect(await endLiveActivity(a.id, 'immediate')).toBe(true);
    expect(listActiveLiveActivityIds()).toEqual([b.id]);

    await endAllLiveActivities();
    expect(listActiveLiveActivityIds()).toEqual([]);
  });

  test('fan-outs Live Activity push token and push-to-start token subscriptions', () => {
    let tokenCb: ((id: string, token: string) => void) | undefined;
    let startCb: ((token: string) => void) | undefined;

    setWidgetsAdapter({
      setPushTokenListener: (cb) => {
        tokenCb = cb;
      },
      setPushToStartTokenListener: (cb) => {
        startCb = cb;
      },
    });

    const received: string[] = [];
    const unsubToken = subscribeLiveActivityPushToken((id, tok) => received.push(`${id}:${tok}`));
    const unsubStart = subscribePushToStartToken((tok) => received.push(`start:${tok}`));

    tokenCb?.('act-1', 'deadbeef');
    startCb?.('cafebabe');

    expect(received).toEqual(['act-1:deadbeef', 'start:cafebabe']);

    unsubToken();
    unsubStart();
    expect(tokenCb).toBeUndefined();
    expect(startCb).toBeUndefined();
  });
});
