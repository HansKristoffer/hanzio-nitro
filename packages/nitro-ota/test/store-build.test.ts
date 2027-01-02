import { afterAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inspectCommand,
  publishCommand,
  reserveMajorCommand,
  rollbackCommand,
  stampCommand,
} from '../src/cli/commands';
import { generateKeyPair, sha256Hex } from '../src/core/crypto';
import type { OtaStampedConfig } from '../src/core/types';
import { wrapNativeOta, type HanzioOtaNative } from '../src/index';
import { memoryBucket } from './memory-bucket';

const key = generateKeyPair('k1');
const dir = mkdtempSync(join(tmpdir(), 'nitro-ota-store-build-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function git(cwd: string, ...args: string[]): string {
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
  const proc = Bun.spawnSync(['git', ...identity, ...args], { cwd });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  return proc.stdout.toString().trim();
}

/** An app with one native version, a bucket and the real commands. */
async function newApp() {
  const root = mkdtempSync(join(dir, 'app-'));
  const config = { app: 'demo', baseUrl: 'https://ota.example.com', publicKeys: { k1: key.publicKeyBase64 } };
  writeFileSync(join(root, 'ota.json'), JSON.stringify(config));
  mkdirSync(join(root, 'ios/NitroUI'), { recursive: true });
  writeFileSync(join(root, 'ios/NitroUI/AppDelegate.swift'), 'class AppDelegate {}');
  writeFileSync(join(root, '.gitignore'), 'ios/NitroUI/hanzio-ota.json\n.env');
  writeFileSync(join(root, '.env'), '');
  git(root, 'init', '-b', 'main');
  const runtime = {
    storage: memoryBucket(),
    env: { OTA_SIGNING_PRIVATE_KEY: key.privateKeyPem },
    patchMaker: (_from: Uint8Array, to: Uint8Array) => to,
    bundleRunner: async (options: { root: string; outputFile: string }) => {
      const [source, env] = ['index.ts', '.env'].map((file) => readFileSync(join(options.root, file), 'utf8'));
      writeFileSync(options.outputFile, `HBC:${source}${env}`);
      return { frameworkId: 'framework' };
    },
  };
  const app = { root, platform: 'ios' } as const;
  const commit = (source: string) => {
    writeFileSync(join(root, 'index.ts'), source);
    git(root, 'add', '-A');
    git(root, 'commit', '-m', source);
    return git(root, 'rev-parse', 'HEAD');
  };
  commit('first');
  await reserveMajorCommand(app, runtime);

  return {
    root,
    commit,
    publish: async (options: { rollout?: number; allowDiverged?: boolean } = {}) =>
      (await publishCommand({ ...app, ...options }, runtime)).release,
    rollback: () => rollbackCommand(app, runtime),
    build: async (options: { root?: string; gitSha?: string } = {}) =>
      (await stampCommand({ ...app, major: 1, ...options }, runtime)).stamped,
    /** What a phone with that store build is told, as "<status> <version>". */
    ask: async (build: OtaStampedConfig, activeSha256 = '') => {
      const { track } = await inspectCommand({ ...app, fingerprint: build.fingerprint }, runtime);
      const client = wrapNativeOta({
        getState: () => ({
          activeSha256,
          activeVersion: '',
          major: build.major,
          fingerprint: build.fingerprint,
          channel: build.channel,
          defaultChannel: build.channel,
          allowDevMenu: false,
          pinnedSha256: '',
          installId: 'phone-1',
          launchStatus: 'ok',
          rolledBackSha256: '',
          rolledBackVersion: '',
          stagedTargetSha256: '',
          blacklistedSha256sJson: '[]',
          cachedMinMajor: 0,
          cachedStoreUrl: '',
          includedRelease: build.includedRelease ?? '',
          lastInstallJson: '',
        }),
        fetchVerifiedManifests: async () => ({
          policyJson: '',
          trackJson: JSON.stringify(track),
          offline: false,
          verificationError: '',
        }),
        sha256Hex,
      } as Partial<HanzioOtaNative> as HanzioOtaNative);
      const result = await client.check();
      return result.status === 'ota-available' ? `${result.status} ${result.release.version}` : result.status;
    },
  };
}

describe('a new store build with the same native code', () => {
  test('keeps its own code until a newer update is out', async () => {
    const app = await newApp();
    await app.publish();
    app.commit('newer');
    const build = await app.build();
    expect(await app.ask(build)).toBe('up-to-date');

    await app.publish({ rollout: 0 });
    expect(await app.ask(build)).toBe('up-to-date');
    await app.publish({ rollout: 100 });
    expect(await app.ask(build)).toBe('ota-available 1.2');
  });

  test('made from an older commit gets the newer update', async () => {
    const app = await newApp();
    await app.publish();
    app.commit('newer');
    await app.publish();
    git(app.root, 'checkout', '-q', 'HEAD~1');
    expect(await app.ask(await app.build())).toBe('ota-available 1.2');
  });

  test('follows a rollback, because it can contain the update that was taken back', async () => {
    const app = await newApp();
    await app.publish();
    app.commit('broken');
    const before = await app.build();
    const broken = await app.publish();
    const after = await app.build();
    await app.rollback();
    const late = await app.build();

    for (const build of [before, after, late]) {
      expect(await app.ask(build)).toBe('ota-available 1.1');
      expect(await app.ask(build, broken.sha256)).toBe('ota-available 1.1');
    }

    // Slowly rolling out the fix doesn't change that for a phone that has to wait for it.
    app.commit('fixed');
    await app.publish({ rollout: 0 });
    expect(await app.ask(before)).toBe('ota-available 1.1');
  });

  test('gets a revert, even though that brings back a bundle it already contained', async () => {
    const app = await newApp();
    const good = await app.publish();
    app.commit('broken');
    const build = await app.build();
    app.commit('first');
    const reverted = await app.publish();
    expect(reverted.sha256).toBe(good.sha256);
    expect(await app.ask(build)).toBe(`ota-available ${reverted.version}`);
  });

  test('gets an old commit that is published again to replace a broken one', async () => {
    const app = await newApp();
    await app.publish();
    app.commit('broken');
    const build = await app.build();
    await app.publish();
    git(app.root, 'checkout', '-q', 'HEAD~1');
    await app.publish({ allowDiverged: true });
    expect(await app.ask(build)).toBe('ota-available 1.3');
  });

  test('gets its own commit when that is published again with another .env', async () => {
    const app = await newApp();
    await app.publish();
    const build = await app.build();
    writeFileSync(join(app.root, '.env'), 'API_URL=https://new.example.com');
    await app.publish();
    expect(await app.ask(build)).toBe('ota-available 1.2');
  });

  test('is not stamped when git cannot tell which updates it contains', async () => {
    const app = await newApp();
    await app.publish();
    const published = git(app.root, 'rev-parse', 'HEAD');
    app.commit('second');
    const head = app.commit('third');

    // A build machine that fetches one commit at a time, and still has the published one from last time.
    const shallow = mkdtempSync(join(dir, 'shallow-'));
    git(shallow, 'init', '-q');
    writeFileSync(join(shallow, '.env'), '');
    for (const sha of [published, head]) {
      git(shallow, 'fetch', '-q', '--depth', '1', `file://${app.root}`, sha);
      git(shallow, 'checkout', '-q', 'FETCH_HEAD');
    }
    await expect(app.build({ root: shallow })).rejects.toThrow(/fetch-depth: 0/);

    const noGit = mkdtempSync(join(dir, 'no-git-'));
    cpSync(app.root, noGit, { recursive: true, filter: (path) => !path.includes('/.git') });
    await expect(app.build({ root: noGit, gitSha: head })).rejects.toThrow(/fetch-depth: 0/);
    await expect(app.build({ gitSha: 'f'.repeat(40) })).rejects.toThrow(/fetch-depth: 0/);
  });
});
