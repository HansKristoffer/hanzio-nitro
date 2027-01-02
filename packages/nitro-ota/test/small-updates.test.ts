import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fingerprintCommand,
  initCommand,
  pruneCommand,
  publishCommand,
  reserveMajorCommand,
  type CommandRuntime,
} from '../src/cli/commands';
import { bundleKey, patchKey } from '../src/cli/config';
import type { BundleRunner } from '../src/cli/fingerprint';
import { sha256Hex } from '../src/core/crypto';
import { selection } from './generate-parity';
import { memoryBucket } from './memory-bucket';

const HOUR = 60 * 60 * 1000;

describe('small updates', () => {
  const folder = mkdtempSync(join(tmpdir(), 'nitro-ota-small-'));
  let app: string;
  let clock: number;
  let bundle: string;
  let frameworkId: string;
  let bucket: ReturnType<typeof memoryBucket>;
  let runtime: CommandRuntime;

  const git = (...args: string[]) => {
    const proc = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: app });
    if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  };
  const runner: BundleRunner = async ({ outputFile, assetsDir }) => {
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(outputFile, bundle);
    writeFileSync(`${outputFile}.map`, `map of ${bundle}`);
    return { frameworkId, sourceMapFile: `${outputFile}.map` };
  };
  // Big enough that the made up patch below is worth it.
  const code = (version: string) => `${version}:${Array.from({ length: 200 }, (_, i) => sha256Hex(`${version}${i}`)).join('')}`;
  const publish = (version: string, options: Partial<Parameters<typeof publishCommand>[0]> = {}) => {
    bundle = code(version);
    git('commit', '--allow-empty', '-m', version);
    return publishCommand({ root: app, platform: 'ios', ...options }, runtime);
  };
  const keys = (kind: string) => [...bucket.objects.keys()].filter((key) => key.includes(`/${kind}/`));

  beforeEach(async () => {
    app = mkdtempSync(join(folder, 'app-'));
    clock = Date.parse('2027-01-02T00:00:00Z');
    bundle = code('store');
    frameworkId = 'framework-1';
    bucket = memoryBucket(() => new Date(clock));
    const keysDir = join(app, '../keys', String(Math.random()));
    const init = initCommand({ root: app, app: 'demo', baseUrl: 'https://ota.example.com', keysDir });
    runtime = {
      storage: bucket,
      bundleRunner: runner,
      patchMaker: (from, to) => new TextEncoder().encode(`${sha256Hex(from)}>${sha256Hex(to)}`),
      now: () => new Date((clock += 1000)),
      env: {
        OTA_SIGNING_PRIVATE_KEY: readFileSync(init.productionKey.privateKeyPath, 'utf8'),
        OTA_PREVIEW_SIGNING_PRIVATE_KEY: readFileSync(init.previewKey!.privateKeyPath, 'utf8'),
      },
    };
    git('init', '-b', 'main');
    await reserveMajorCommand({ root: app, platform: 'ios', gitSha: 'a'.repeat(40) }, runtime);
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  test('gives phones on the last three updates a patch', async () => {
    expect((await publish('1')).release.patches).toBeUndefined();
    for (const version of ['2', '3', '4']) await publish(version);
    const { release } = await publish('5');

    expect(release.patches?.map((patch) => patch.fromSha256)).toEqual(['4', '3', '2'].map((v) => sha256Hex(code(v))));
    const [patch] = release.patches!;
    const stored = bucket.objects.get(patchKey('demo', 'ios', 'production', patch!.sha256))!;
    expect(new TextDecoder().decode(stored)).toBe(`${sha256Hex(code('4'))}>${release.sha256}`);
    expect(patch).toMatchObject({ size: stored.byteLength, sha256: sha256Hex(stored) });
    expect(patch!.url).toBe(`https://ota.example.com/demo/ios/production/patches/${patch!.sha256}`);

    // A wider rollout is the same update.
    const wider = await publishCommand({ root: app, platform: 'ios', rollout: 50 }, runtime);
    expect(wider.release.patches).toEqual(release.patches!);
    expect(wider.release.version).toBe(release.version);
  });

  test('publishes without patches when they fail, save little or are for a preview', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await publish('1');
      runtime.patchMaker = () => {
        throw new Error('no luck');
      };
      expect((await publish('2')).release.patches).toBeUndefined();
      expect(warn.mock.calls.join()).toContain('no luck');
      runtime.patchMaker = (_from, to) => to;
      expect((await publish('3')).release.patches).toBeUndefined();

      runtime.patchMaker = () => new Uint8Array(1);
      await publish('4', { channel: 'pr-1', preview: true });
      expect((await publish('5', { channel: 'pr-1', preview: true })).release.patches).toBeUndefined();
    } finally {
      warn.mockRestore();
    }
  });

  test('needs a new store build when the React or NitroUI inside the app changes', async () => {
    const before = await fingerprintCommand({ root: app, platform: 'ios' }, runtime);
    bundle = code('other');
    expect((await fingerprintCommand({ root: app, platform: 'ios' }, runtime)).fingerprint).toBe(before.fingerprint);
    frameworkId = 'framework-2';
    expect((await fingerprintCommand({ root: app, platform: 'ios' }, runtime)).fingerprint).not.toBe(before.fingerprint);
  });

  test('saves the source map and keeps it out of the public bucket', async () => {
    const sourceMapDir = join(app, 'maps');
    const { release, sourceMapPath } = await publish('1', { sourceMapDir });
    expect(sourceMapPath).toBe(join(sourceMapDir, `ios-1.1-${release.sha256.slice(0, 12)}.hbc.map`));
    expect(readFileSync(sourceMapPath!, 'utf8')).toBe(`map of ${code('1')}`);
    expect([...bucket.objects.keys()].some((key) => key.includes('map'))).toBe(false);
  });

  test('prune waits a day before it deletes a file that no track names', async () => {
    const unused = bundleKey('demo', 'ios', 'production', 'f'.repeat(64));
    await publish('1');
    const { release } = await publish('2');
    await bucket.putObject(unused, 'uploaded by a publish that is still busy');
    await bucket.putObject(patchKey('demo', 'ios', 'production', 'e'.repeat(64)), 'old patch');

    const prune = (options = {}) => pruneCommand({ root: app, platform: 'ios', ...options }, runtime);
    clock += 23 * HOUR;
    expect((await prune()).deletedKeys).toEqual([]);
    clock += 2 * HOUR;
    expect((await prune({ dryRun: true })).deletedKeys).toHaveLength(2);
    expect(bucket.objects.has(unused)).toBe(true);

    // Uploaded again right after prune made its list.
    const list = bucket.listObjects;
    bucket.listObjects = async (prefix) => {
      const objects = await list(prefix);
      if (prefix.endsWith('/tracks/')) await bucket.putObject(unused, 'again');
      return objects;
    };
    expect((await prune()).deletedKeys).toEqual([patchKey('demo', 'ios', 'production', 'e'.repeat(64))]);
    bucket.listObjects = list;
    expect((await prune({ minAgeHours: 0 })).deletedKeys).toEqual([unused]);

    expect(keys('bundles')).toHaveLength(2);
    expect(keys('patches')).toEqual([patchKey('demo', 'ios', 'production', release.patches![0]!.sha256)]);

    // No date could mean new.
    await bucket.putObject(unused, 'no date');
    bucket.modified.delete(unused);
    expect((await prune({ minAgeHours: 0 })).deletedKeys).toEqual([]);
    await expect(prune({ minAgeHours: -1 })).rejects.toThrow(/--min-age-hours/);
  });

  test('publishing makes an old unused bundle new again', async () => {
    await publish('1');
    const key = bundleKey('demo', 'ios', 'production', sha256Hex(code('2')));
    await bucket.putObject(key, 'left behind');
    clock += 48 * HOUR;
    await publish('2');
    expect(clock - bucket.modified.get(key)!.getTime()).toBeLessThan(HOUR);
  });
});

test('parity.json has what TypeScript decides, for the Swift and Kotlin tests', () => {
  const saved = JSON.parse(readFileSync(join(import.meta.dir, 'parity.json'), 'utf8')) as { selection: unknown };
  // When this fails: bun test/generate-parity.ts, and change HanzioOtaSelection in both languages.
  expect(saved.selection).toEqual(JSON.parse(JSON.stringify(selection)));
});
