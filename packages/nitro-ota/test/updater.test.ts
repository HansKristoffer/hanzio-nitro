import { describe, expect, test } from 'bun:test';
import {
  checkForOtaUpdate,
  createMockOta,
  createOtaUpdater,
  formatOtaVersionSuffix,
  reportOtaBootError,
  type OtaState,
} from '../src/index';

function makeState(overrides: Partial<OtaState> = {}): OtaState {
  return {
    version: '2.0',
    major: 2,
    activeSha256: null,
    fingerprint: 'fp2',
    channel: 'production',
    defaultChannel: 'production',
    allowDevMenu: false,
    pinnedSha256: null,
    installId: 'install-1',
    launchStatus: 'embedded',
    rolledBackSha256: null,
    rolledBackVersion: null,
    rolledBackReason: null,
    stagedTargetSha256: null,
    lastInstall: null,
    ...overrides,
  };
}

describe('OTA updater helpers', () => {
  test('formatOtaVersionSuffix formats disabled, embedded, OTA, staging, and preview states', () => {
    expect(formatOtaVersionSuffix(makeState({ launchStatus: 'disabled', major: 0 }))).toBe('');
    expect(formatOtaVersionSuffix(makeState())).toBe(' · 2.0 embedded');
    expect(
      formatOtaVersionSuffix(makeState({ launchStatus: 'ok', version: '2.3', activeSha256: 'abc' })),
    ).toBe(' · OTA 2.3');
    expect(
      formatOtaVersionSuffix(
        makeState({ launchStatus: 'ok', version: '2.3', activeSha256: 'abc', channel: 'staging' }),
      ),
    ).toBe(' · OTA 2.3 · staging');
    expect(
      formatOtaVersionSuffix(
        makeState({ launchStatus: 'ok', version: '2.pr-12.1', activeSha256: 'abc', channel: 'pr-12' }),
      ),
    ).toBe(' · OTA 2.pr-12.1');
  });

  test('reportOtaBootError forwards errors safely without throwing', () => {
    const reasons: string[] = [];
    reportOtaBootError(
      new Error('first paint failed'),
      createMockOta({ reportBootError: (reason) => reasons.push(reason) }),
    );
    expect(reasons).toEqual(['first paint failed']);

    expect(() =>
      reportOtaBootError(
        'boom',
        createMockOta({
          reportBootError: () => {
            throw new Error('native unavailable');
          },
        }),
      ),
    ).not.toThrow();
  });

  test('checkForOtaUpdate downloads optional updates, skips alreadyStaged, and reloads mandatory', async () => {
    const downloaded: string[] = [];
    let reloaded = 0;

    const optionalOta = createMockOta({
      getState: () => makeState(),
      check: async () => ({
        status: 'ota-available',
        release: {
          version: '2.1',
          major: 2,
          minor: 1,
          gitSha: 'a'.repeat(40),
          sha256: 'b'.repeat(64),
          size: 42,
          mandatory: false,
          alreadyStaged: false,
        },
      }),
      download: async (sha, onProgress) => {
        downloaded.push(sha);
        onProgress?.({ downloadedBytes: 1, totalBytes: 2 });
        return true;
      },
      reload: () => {
        reloaded += 1;
      },
    });

    const progress: unknown[] = [];
    expect(await checkForOtaUpdate(optionalOta, (step) => progress.push(step))).toEqual({
      kind: 'update-ready',
      update: { kind: 'ota', version: '2.1', sha256: 'b'.repeat(64) },
      alreadyStaged: false,
    });
    expect(downloaded).toEqual(['b'.repeat(64)]);
    expect(progress).toEqual([{ downloadedBytes: 1, totalBytes: 2 }]);
    expect(reloaded).toBe(0);

    const mandatoryStaged = createMockOta({
      getState: () => makeState(),
      check: async () => ({
        status: 'ota-available',
        release: {
          version: '2.2',
          major: 2,
          minor: 2,
          gitSha: 'a'.repeat(40),
          sha256: 'c'.repeat(64),
          size: 42,
          mandatory: true,
          alreadyStaged: true,
        },
      }),
      download: async () => {
        throw new Error('should not re-download when alreadyStaged');
      },
      reload: () => {
        reloaded += 1;
      },
    });

    expect(await checkForOtaUpdate(mandatoryStaged)).toEqual({ kind: 'reloading' });
    expect(reloaded).toBe(1);
  });

  test('createOtaUpdater enforces cooldown, deduplicates prompts per release, and tracks storeUpdate', async () => {
    let clock = 1_000;
    let checkCalls = 0;
    let mode: 'ota' | 'store' | 'up-to-date' = 'ota';
    const prompts: string[] = [];
    const storeUpdates: Array<number | null> = [];

    const ota = createMockOta({
      getState: () => makeState(),
      check: async () => {
        checkCalls += 1;
        if (mode === 'store') {
          return { status: 'store-update-required', minMajor: 3, storeUrl: 'https://apps.apple.com/app/id1' };
        }
        if (mode === 'up-to-date') return { status: 'up-to-date' };
        return {
          status: 'ota-available',
          release: {
            version: '2.1',
            major: 2,
            minor: 1,
            gitSha: 'a'.repeat(40),
            sha256: 'sha21',
            size: 100,
            mandatory: false,
            alreadyStaged: checkCalls > 1,
          },
        };
      },
      download: async () => true,
    });

    const updater = createOtaUpdater({
      ota,
      recheckIntervalMs: 30_000,
      now: () => clock,
      onUpdateReady: (_reload, update) => {
        prompts.push(update.kind === 'ota' ? update.sha256 : 'embedded');
      },
      onStoreUpdateChange: (req) => {
        storeUpdates.push(req?.minMajor ?? null);
      },
    });

    // First check downloads and prompts once.
    await updater.check(true);
    expect(checkCalls).toBe(1);
    expect(prompts).toEqual(['sha21']);
    expect(updater.getPendingUpdate()).toEqual({ kind: 'ota', version: '2.1', sha256: 'sha21' });

    // Within cooldown: non-forced check is skipped.
    clock += 5_000;
    expect(await updater.check(false)).toBeNull();
    expect(checkCalls).toBe(1);

    // After cooldown: same release does not re-prompt.
    clock += 30_000;
    await updater.check(false);
    expect(checkCalls).toBe(2);
    expect(prompts).toEqual(['sha21']);

    // Forced store update transitions state once.
    mode = 'store';
    clock += 30_000;
    await updater.check(false);
    expect(updater.getStoreUpdate()).toEqual({
      minMajor: 3,
      storeUrl: 'https://apps.apple.com/app/id1',
    });
    expect(storeUpdates).toEqual([3]);

    // Clearing store update notifies once.
    mode = 'up-to-date';
    clock += 30_000;
    await updater.check(false);
    expect(updater.getStoreUpdate()).toBeNull();
    expect(updater.getPendingUpdate()).toBeNull();
    expect(storeUpdates).toEqual([3, null]);
  });

  const available = { version: '2.1', major: 2, minor: 1, gitSha: 'a', sha256: 'sha21', size: 1, mandatory: false, alreadyStaged: false };

  test('checks at the same time share one outcome', async () => {
    let calls = 0;
    const updater = createOtaUpdater({
      ota: createMockOta({
        getState: () => makeState(),
        check: async () => {
          calls += 1;
          return { status: 'ota-available', release: available };
        },
        download: async () => true,
      }),
    });
    const [first, second] = await Promise.all([updater.check(true), updater.check(true)]);
    expect(first?.kind).toBe('update-ready');
    expect(second).toEqual(first);
    expect(calls).toBe(1);
  });

  test('tries again right away after an error', async () => {
    let calls = 0;
    const errors: unknown[] = [];
    const updater = createOtaUpdater({
      ota: createMockOta({
        getState: () => makeState(),
        check: async () => {
          calls += 1;
          throw new Error('no connection');
        },
      }),
      onError: (error) => errors.push(error),
    });
    await updater.check();
    await updater.check();
    expect(calls).toBe(2);
    expect(errors).toHaveLength(2);
  });

  test('an update stays ready offline, and is offered again after it was withdrawn', async () => {
    let online = true;
    let staged: string | null = null;
    let prompts = 0;
    const updater = createOtaUpdater({
      ota: createMockOta({
        getState: () => makeState({ stagedTargetSha256: staged }),
        check: async () => (online ? { status: 'ota-available', release: available } : { status: 'up-to-date' }),
        download: async (sha256) => {
          staged = sha256;
          return true;
        },
      }),
      onUpdateReady: () => (prompts += 1),
    });
    await updater.check(true);
    online = false;
    await updater.check(true);
    expect(updater.getPendingUpdate()).toMatchObject({ sha256: 'sha21' });

    staged = null;
    await updater.check(true);
    expect(updater.getPendingUpdate()).toBeNull();
    online = true;
    await updater.check(true);
    expect(prompts).toBe(2);
  });
});
