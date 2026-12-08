import { afterEach, describe, expect, test } from 'bun:test';
import {
  endLiveActivity,
  getWidgetData,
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
  test('writes, reads, removes typed JSON widget data and reloads timelines', () => {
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
      reloadAllTimelines: () => reloads.push('*'),
      reloadTimelines: (kind) => reloads.push(kind),
    });

    setWidgetData('group.demo.app', 'nextSession', { title: 'Aften-gus', clips: 4 }, {
      reloadKind: 'NextSessionWidget',
    });
    expect(getWidgetData<{ title: string; clips: number }>('group.demo.app', 'nextSession')).toEqual({
      title: 'Aften-gus',
      clips: 4,
    });
    expect(reloads).toEqual(['NextSessionWidget']);

    removeWidgetData('group.demo.app', 'nextSession');
    expect(getWidgetData('group.demo.app', 'nextSession')).toBeUndefined();
    expect(reloads).toEqual(['NextSessionWidget', '*']);
  });

  test('starts, updates, lists, and ends Live Activities via typed options', async () => {
    expect(isLiveActivitySupported()).toBe(false);

    const started = await startLiveActivity({
      kind: 'session-countdown',
      title: 'Aften-gus',
      subtitle: 'Nordhavn',
      status: 'Starts soon',
      endsAt: new Date('2026-12-08T19:00:00Z'),
      progress: 0.25,
      payload: { room: 'Sauna 1' },
    });

    expect(started.id).toMatch(/^mock-activity-/);
    expect(listActiveLiveActivityIds()).toEqual([started.id]);

    expect(await updateLiveActivity(started.id, { status: 'Round 2', progress: 0.6 })).toBe(true);
    expect(await endLiveActivity(started.id, 'immediate')).toBe(true);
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
