import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  OTA_EMBEDDED_TARGET,
  createMockOta,
  getOta,
  isNitroOtaRuntimeAvailable,
  resetOtaClient,
  setOtaClient,
  wrapNativeOta,
  type HanzioOtaNative,
  type NativeOtaState,
  type OtaRelease,
} from '../src/index';
import { sha256Hex } from '../src/core/crypto';

describe('@hanskristoffer/nitro-ota runtime SDK', () => {
  test('is Bun-test safe without NitroModulesProxy and defaults to disabled mock', async () => {
    resetOtaClient();
    expect(isNitroOtaRuntimeAvailable()).toBe(false);
    const ota = getOta();
    expect(ota.getState().launchStatus).toBe('disabled');
    expect(await ota.check()).toEqual({ status: 'disabled' });
    expect(await ota.download('abc')).toBe(false);
    expect(await ota.listDevTargets()).toEqual([]);
  });

  test('supports test override via setOtaClient / createMockOta', async () => {
    let reloaded = false;
    let reverted = false;
    setOtaClient({
      getState: () => ({
        version: '2.1',
        major: 2,
        activeSha256: 'sha21',
        fingerprint: 'fp2',
        channel: 'staging',
        defaultChannel: 'staging',
        allowDevMenu: true,
        pinnedSha256: null,
        installId: 'dev-1',
        launchStatus: 'ok',
        rolledBackSha256: null,
        rolledBackVersion: null,
        rolledBackReason: null,
        stagedTargetSha256: OTA_EMBEDDED_TARGET,
        lastInstall: null,
      }),
      check: async () => ({ status: 'revert-to-embedded', mandatory: true }),
      stageRevertToEmbedded: () => {
        reverted = true;
      },
      reload: () => {
        reloaded = true;
      },
    });

    const ota = getOta();
    const res = await ota.check();
    expect(res).toEqual({ status: 'revert-to-embedded', mandatory: true });
    ota.stageRevertToEmbedded();
    ota.reload();
    expect(reverted).toBe(true);
    expect(reloaded).toBe(true);

    resetOtaClient();
    expect(getOta().getState().launchStatus).toBe('disabled');
    expect(createMockOta().getState().version).toBe('0.0');
  });

  test('wrapNativeOta exercises real state mapping, verificationError, offline minMajor, mandatory revert, and dev switcher', async () => {
    let currentState: NativeOtaState = {
      activeSha256: 'sha11',
      activeVersion: '1.1',
      major: 1,
      fingerprint: 'fp1',
      channel: 'staging',
      defaultChannel: 'staging',
      allowDevMenu: true,
      pinnedSha256: '',
      installId: 'install-42',
      launchStatus: 'ok',
      rolledBackSha256: '',
      rolledBackVersion: '',
      rolledBackReason: 'boot_watchdog_timeout',
      stagedTargetSha256: '',
      blacklistedSha256sJson: '[]',
      cachedMinMajor: 2,
      cachedStoreUrl: 'https://apps.apple.com/app/id1',
      includedRelease: '',
      lastInstallJson: '',
    };
    let nextFetch = { policyJson: '', trackJson: '', offline: true, verificationError: '' };
    const calls: string[] = [];

    const fakeNative: HanzioOtaNative = {
      getState: () => currentState,
      markReady: () => calls.push('markReady'),
      reportBootError: (reason) => calls.push(`reportBootError:${reason}`),
      fetchVerifiedManifests: async () => nextFetch,
      downloadRelease: async (sha, onProgress) => {
        calls.push(`download:${sha}`);
        onProgress(50, 200);
        return true;
      },
      stageRevertToEmbedded: () => calls.push('stageRevert'),
      clearStagedTarget: () => calls.push('clearStaged'),
      applyStagedAndReload: () => calls.push('reload'),
      sha256Hex: (input) => sha256Hex(input),
      fetchDevIndex: async () =>
        JSON.stringify({
          schema: 1,
          kind: 'dev-index',
          app: 'demo',
          platform: 'ios',
          revision: 1,
          tracks: [
            { channel: 'pr-102', fingerprint: 'fp1', major: 1, releases: [] },
            { channel: 'staging', fingerprint: 'fp2', major: 2, releases: [] },
          ],
        }),
      setDevTarget: async (channel, pinned) => {
        calls.push(`setDevTarget:${channel}:${pinned}`);
        return true;
      },
      resetDevTarget: () => calls.push('resetDevTarget'),
    };

    const client = wrapNativeOta(fakeNative);
    expect(client.getState().rolledBackReason).toBe('boot_watchdog_timeout');

    expect(client.getState().lastInstall).toBeNull();
    const report = { sha256: 'sha11', version: '1.1', outcome: 'staged', method: 'patch', afterCrash: false };
    currentState = { ...currentState, lastInstallJson: JSON.stringify(report) };
    expect(client.getState().lastInstall).toMatchObject(report);

    const progress: unknown[] = [];
    await client.download('sha12', (step) => progress.push(step));
    await client.download('sha12');
    expect(progress).toEqual([{ downloadedBytes: 50, totalBytes: 200 }]);

    // Offline check uses cachedMinMajor to enforce store-update-required.
    expect(await client.check()).toEqual({
      status: 'store-update-required',
      minMajor: 2,
      storeUrl: 'https://apps.apple.com/app/id1',
    });

    // verificationError throws.
    nextFetch = { policyJson: '', trackJson: '', offline: false, verificationError: 'bad sig' };
    await expect(client.check()).rejects.toThrow(/bad sig/);

    // Track with empty releases + revertMandatory returns mandatory revert-to-embedded.
    currentState = { ...currentState, cachedMinMajor: 0 };
    nextFetch = {
      policyJson: '',
      trackJson: JSON.stringify({
        schema: 1,
        kind: 'track',
        app: 'demo',
        channel: 'staging',
        platform: 'ios',
        fingerprint: 'fp1',
        major: 1,
        lastMinor: 1,
        revision: 10,
        releases: [],
        revertMandatory: true,
      }),
      offline: false,
      verificationError: '',
    };
    expect(await client.check()).toEqual({ status: 'revert-to-embedded', mandatory: true });

    // listDevTargets computes compatible flag and selectDevTarget maps 'latest' -> ''.
    const targets = await client.listDevTargets();
    expect(targets.map((t) => [t.channel, t.compatible])).toEqual([
      ['pr-102', true],
      ['staging', false],
    ]);
    await client.selectDevTarget('pr-102', 'latest');
    await client.selectDevTarget('staging', OTA_EMBEDDED_TARGET);
    client.resetDevTarget();
    expect(calls).toContain('setDevTarget:pr-102:');
    expect(calls).toContain(`setDevTarget:staging:${OTA_EMBEDDED_TARGET}`);
    expect(calls).toContain('resetDevTarget');

    // listDevTargets throws when allowDevMenu is false.
    currentState = { ...currentState, allowDevMenu: false };
    await expect(client.listDevTargets()).rejects.toThrow(/Dev menu is disabled/);
  });

  test('check() forgets a downloaded release that was rolled back before it ever started', async () => {
    const release = (minor: number): OtaRelease => ({
      version: `1.${minor}`,
      major: 1,
      minor,
      gitSha: `git${minor}`,
      sha256: `sha1${minor}`,
      size: 1,
      url: `https://ota.example.com/1${minor}`,
      mandatory: false,
      publishedAt: '',
    });
    let cleared = 0;
    let staged = '';
    let fetched = { policyJson: '', trackJson: '', offline: false, verificationError: '' };
    const client = wrapNativeOta({
      getState: () => ({
        activeSha256: 'sha11',
        activeVersion: '1.1',
        major: 1,
        fingerprint: 'fp1',
        channel: 'production',
        defaultChannel: 'production',
        allowDevMenu: false,
        pinnedSha256: '',
        installId: 'install-1',
        launchStatus: 'ok',
        rolledBackSha256: '',
        rolledBackVersion: '',
        rolledBackReason: '',
        stagedTargetSha256: staged,
        blacklistedSha256sJson: '[]',
        cachedMinMajor: 0,
        cachedStoreUrl: '',
        includedRelease: '',
        lastInstallJson: '',
      }),
      fetchVerifiedManifests: async () => fetched,
      clearStagedTarget: () => {
        cleared += 1;
        staged = '';
      },
      sha256Hex: (input) => sha256Hex(input),
    } as Partial<HanzioOtaNative> as HanzioOtaNative);
    const checkWith = async (stagedSha: string, releases: OtaRelease[] | null) => {
      cleared = 0;
      staged = stagedSha;
      const trackJson = releases ? JSON.stringify({ major: 1, releases }) : '';
      fetched = { policyJson: '', trackJson, offline: releases === null, verificationError: '' };
      const { status } = await client.check();
      return [status, cleared];
    };

    // 1.2 is still offered, so it stays ready for the next launch.
    expect(await checkWith('sha12', [release(2), release(1)])).toEqual(['ota-available', 0]);
    // It was rolled back to the running 1.1, replaced by 1.3, or withdrawn with everything else.
    expect(await checkWith('sha12', [release(1)])).toEqual(['up-to-date', 1]);
    expect(await checkWith('sha12', [release(3), release(1)])).toEqual(['ota-available', 1]);
    expect(await checkWith('sha12', [])).toEqual(['revert-to-embedded', 1]);
    // Already on the way back to the store bundle, or no answer from the server.
    expect(await checkWith(OTA_EMBEDDED_TARGET, [])).toEqual(['revert-to-embedded', 0]);
    expect(await checkWith('sha12', null)).toEqual(['up-to-date', 0]);
  });

  test('markReady() leaves the first screen some time to fail', async () => {
    const calls: string[] = [];
    const markReady = () => void calls.push('ready');
    const client = wrapNativeOta({ markReady } as Partial<HanzioOtaNative> as HanzioOtaNative);
    client.markReady();
    setTimeout(() => calls.push('the screen shows saved data and fails'), 200);
    await Bun.sleep(800);
    expect(calls).toEqual(['the screen shows saved data and fails', 'ready']);
  });

  test('runtime entrypoint typechecks cleanly under a DOM-less Hermes tsconfig', () => {
    const pkgRoot = resolve(import.meta.dir, '..');
    const repoRoot = resolve(pkgRoot, '../..');
    const scratch = mkdtempSync(join(tmpdir(), 'nitro-ota-domless-'));
    try {
      const tsconfigPath = join(scratch, 'tsconfig.json');
      writeFileSync(
        tsconfigPath,
        JSON.stringify(
          {
            compilerOptions: {
              target: 'ESNext',
              module: 'ESNext',
              moduleResolution: 'bundler',
              lib: ['ES2022'],
              types: [],
              strict: true,
              noEmit: true,
              skipLibCheck: true,
              paths: {
                '#nitro/*': [join(pkgRoot, 'nitrogen/generated/shared/javascript/*.cjs')],
              },
            },
            files: [join(pkgRoot, 'src/index.ts')],
          },
          null,
          2,
        ),
      );

      const tscBin = join(repoRoot, 'node_modules/.bin/tsc');
      const proc = Bun.spawnSync([tscBin, '-p', tsconfigPath], {
        cwd: repoRoot,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      if (proc.exitCode !== 0) {
        throw new Error(
          `DOM-less Hermes typecheck failed:\n${proc.stdout.toString()}\n${proc.stderr.toString()}`,
        );
      }
      expect(proc.exitCode).toBe(0);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
