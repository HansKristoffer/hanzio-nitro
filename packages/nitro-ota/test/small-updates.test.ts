import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import {
  fingerprintCommand,
  initCommand,
  inspectCommand,
  pruneCommand,
  publishCommand,
  reserveMajorCommand,
  rollbackCommand,
  type CommandRuntime,
} from '../src/cli/commands';
import { bundleKey, patchKey, trackKey } from '../src/cli/config';
import type { BundleRunner } from '../src/cli/fingerprint';
import { withoutEmptyRecords } from '../src/cli/patches';
import { sha256Hex } from '../src/core/crypto';
import type { OtaTrackPayload } from '../src/core/types';
import { files, selection } from './generate-parity';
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

  test('gives phones on the last three updates and on the store build a patch', async () => {
    expect((await publish('1')).release.patches?.map((patch) => patch.fromSha256)).toEqual([sha256Hex(code('store'))]);
    for (const version of ['2', '3', '4']) await publish(version);
    const { release, fingerprint } = await publish('5');

    expect(release.patches?.map((patch) => patch.fromSha256)).toEqual(
      ['4', '3', '2', 'store'].map((v) => sha256Hex(code(v))),
    );
    const [patch] = release.patches!;
    const stored = bucket.objects.get(patchKey('demo', 'ios', 'production', patch!.sha256))!;
    expect(new TextDecoder().decode(stored)).toBe(`${sha256Hex(code('4'))}>${release.sha256}`);
    expect(patch).toMatchObject({ size: stored.byteLength, sha256: sha256Hex(stored) });
    // Small enough to come with the list itself, which only the newest update does.
    expect(patch!.data).toBe(Buffer.from(stored).toString('base64'));
    const { track } = await inspectCommand({ root: app, platform: 'ios', fingerprint }, runtime);
    expect(track!.releases.map((it) => it.patches?.some((p) => p.data) ?? false)).toEqual([true, false, false, false, false]);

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

  test('one failed patch does not cost the others', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await publish('1');
      const makePatch = runtime.patchMaker!;
      runtime.patchMaker = (from, to) => {
        if (sha256Hex(from) === sha256Hex(code('1'))) throw new Error('no luck');
        return makePatch(from, to);
      };
      expect((await publish('2')).release.patches?.map((patch) => patch.fromSha256)).toEqual([sha256Hex(code('store'))]);
    } finally {
      warn.mockRestore();
    }
  });

  test('keeps a big patch out of the list', async () => {
    runtime.patchMaker = () => new Uint8Array(2049);
    const [patch] = (await publish('1')).release.patches!;
    expect(patch!.data).toBeUndefined();
    expect(bucket.objects.get(patchKey('demo', 'ios', 'production', patch!.sha256))).toHaveLength(2049);
  });

  test('gives phones a patch back to the update before a rollback', async () => {
    await publish('1');
    const { release } = await publish('2');
    await publish('3');
    const { track } = await rollbackCommand({ root: app, platform: 'ios', mandatory: true }, runtime);
    const [target] = track.releases;
    expect(target).toMatchObject({ version: '1.2', sha256: release.sha256, mandatory: true });
    expect(target!.patches!.map((patch) => patch.fromSha256)).toEqual(['3', '1', 'store'].map((v) => sha256Hex(code(v))));
    expect(Buffer.from(target!.patches![0]!.data!, 'base64').toString()).toBe(`${sha256Hex(code('3'))}>${release.sha256}`);
  });

  test('lists an image once, however many updates have it', async () => {
    const image = (name: string) => join('drawable-xhdpi', `${name}.png`);
    let images = ['logo', 'photo'];
    runtime.bundleRunner = async (options) => {
      mkdirSync(join(options.assetsDir, 'drawable-xhdpi'), { recursive: true });
      for (const name of images) writeFileSync(join(options.assetsDir, image(name)), name);
      return runner(options);
    };
    const android = { platform: 'android' } as const;
    await reserveMajorCommand({ root: app, platform: 'android', gitSha: 'a'.repeat(40) }, runtime);
    await publish('1', android);
    images = ['logo', 'new'];
    const { release, fingerprint } = await publish('2', android);
    expect(release.assets?.map((asset) => asset.name)).toEqual(['logo', 'new']);

    const file = JSON.parse(new TextDecoder().decode(bucket.objects.get(trackKey('demo', 'android', 'production', fingerprint))));
    const signed = JSON.parse(Buffer.from(file.payload, 'base64').toString()) as OtaTrackPayload;
    expect(signed.assets?.map((asset) => asset.name)).toEqual(['logo', 'new', 'photo']);
    expect(signed.releases.map((it) => it.assets)).toEqual([[0, 1], [0, 2]]);
    const { track } = await inspectCommand({ root: app, platform: 'android', fingerprint }, runtime);
    expect(track!.releases[1]!.assets?.map((asset) => asset.name)).toEqual(['logo', 'photo']);
  });

  test('refuses an app that keeps React and NitroUI in its updates', async () => {
    runtime.bundleRunner = undefined;
    await expect(publishCommand({ root: app, platform: 'ios', gitSha: 'a'.repeat(40) }, runtime)).rejects.toThrow(/"enabled": true/);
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
    expect(release.patches).toHaveLength(2);
    expect(keys('patches')).toHaveLength(3);
    expect([...bucket.objects.keys()].some((key) => key.includes('/store-bundles/'))).toBe(true);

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

test('a patch keeps no records that do nothing', () => {
  const pack = (records: number[][]) => {
    const control = deflateSync(Buffer.from(Int32Array.from(records.flat()).buffer));
    const header = Buffer.alloc(32);
    header.write('NOTAPAT1');
    header.writeUInt32LE(control.length, 16);
    return Buffer.concat([header, control, Buffer.from('the rest')]);
  };
  const tidy = (records: number[][]) => {
    const patch = Buffer.from(withoutEmptyRecords(pack(records)));
    const end = 32 + patch.readUInt32LE(16);
    expect(patch.subarray(end).toString()).toBe('the rest');
    return [...new Int32Array(new Uint8Array(inflateSync(patch.subarray(32, end))).buffer)];
  };
  expect(tidy([[5, 0, 3], [0, 0, 7], [0, 0, -2], [1, 2, 0]])).toEqual([5, 0, 8, 1, 2, 0]);
  expect(tidy([[0, 0, 0], [0, 0, 4], [0, 0, 1], [1, 0, 0]])).toEqual([0, 0, 5, 1, 0, 0]);
});

test('parity.json has what TypeScript does, for the Swift and Kotlin tests', () => {
  const saved = JSON.parse(readFileSync(join(import.meta.dir, 'parity.json'), 'utf8')) as Record<string, unknown>;
  // When this fails: bun test/generate-parity.ts, and change the Kotlin and Swift code to match.
  expect(saved.selection).toEqual(JSON.parse(JSON.stringify(selection)));
  expect(saved.files).toEqual(JSON.parse(JSON.stringify(files)));
});
