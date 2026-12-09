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
} from '../src/index';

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
