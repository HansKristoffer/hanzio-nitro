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
        stagedTargetSha256: OTA_EMBEDDED_TARGET,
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
      stagedTargetSha256: '',
      blacklistedSha256sJson: '[]',
      cachedMinMajor: 2,
      cachedStoreUrl: 'https://apps.apple.com/app/id1',
    };
    let nextFetch = { policyJson: '', trackJson: '', offline: true, verificationError: '' };
    const calls: string[] = [];

    const fakeNative: HanzioOtaNative = {
      getState: () => currentState,
      markReady: () => calls.push('markReady'),
      reportBootError: (reason) => calls.push(`reportBootError:${reason}`),
      fetchVerifiedManifests: async () => nextFetch,
      downloadRelease: async (sha) => {
        calls.push(`download:${sha}`);
        return true;
      },
      stageRevertToEmbedded: () => calls.push('stageRevert'),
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
