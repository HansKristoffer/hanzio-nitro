import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { partitionBundleAssets } from '../src/cli/assets';
import {
  computeFingerprint,
  readPrebuilt,
  writePrebuilt,
  type BundleRunner,
} from '../src/cli/fingerprint';
import {
  initCommand,
  pruneCommand,
  publishCommand,
  reserveMajorCommand,
  stampCommand,
} from '../src/cli/commands';
import { readOtaConfig } from '../src/cli/config';
import { memoryBucket } from './memory-bucket';

function initGitRepo(dir: string): void {
  const run = (args: string[]) => {
    const res = Bun.spawnSync(args, { cwd: dir, stdout: 'pipe', stderr: 'pipe' });
    if (res.exitCode !== 0) {
      throw new Error(`git ${args.join(' ')} failed: ${res.stderr.toString()}`);
    }
  };
  run(['git', 'init', '-b', 'main']);
  run(['git', 'config', 'user.email', 'test@example.com']);
  run(['git', 'config', 'user.name', 'Test']);
}

describe('OTA bitmap & font asset delivery', () => {
  test('partitions iOS asset catalog into OTA bitmaps/fonts vs embedded vectors', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nitro-ota-ios-assets-'));
    try {
      writeFileSync(join(dir, 'Contents.json'), '{"info":{"version":1}}');

      // Bitmap imageset
      const imgDir = join(dir, 'nitro_image_hero.imageset');
      mkdirSync(imgDir, { recursive: true });
      writeFileSync(
        join(imgDir, 'Contents.json'),
        JSON.stringify({
          images: [
            { filename: 'image@1x.png', scale: '1x' },
            { filename: 'image@2x.png', scale: '2x' },
          ],
        }),
      );
      writeFileSync(join(imgDir, 'image@1x.png'), 'png1');
      writeFileSync(join(imgDir, 'image@2x.png'), 'png2');

      // WebP dataset
      const webpDir = join(dir, 'nitro_webp_banner_2x.dataset');
      mkdirSync(webpDir, { recursive: true });
      writeFileSync(join(webpDir, 'Contents.json'), '{}');
      writeFileSync(join(webpDir, 'image.webp'), 'webp2');

      // Font dataset
      const fontDir = join(dir, 'nitro_font_inter.dataset');
      mkdirSync(fontDir, { recursive: true });
      writeFileSync(join(fontDir, 'Contents.json'), '{}');
      writeFileSync(join(fontDir, 'font.ttf'), 'ttf-data');

      // Vector imageset (must stay embedded)
      const vecDir = join(dir, 'nitro_image_icon.imageset');
      mkdirSync(vecDir, { recursive: true });
      writeFileSync(
        join(vecDir, 'Contents.json'),
        JSON.stringify({ images: [{ filename: 'icon.svg' }] }),
      );
      writeFileSync(join(vecDir, 'icon.svg'), '<svg/>');

      const res = partitionBundleAssets(dir, 'ios');
      expect(res.otaAssets.map((a) => `${a.kind}:${a.name}:${a.scale ?? ''}`)).toEqual([
        'font:nitro_font_inter:',
        'image:nitro_image_hero:1',
        'image:nitro_image_hero:2',
        'image:nitro_webp_banner:2',
      ]);

      // Changing the SVG vector changes embeddedAssetsHash; changing a PNG does not.
      const before = res.embeddedAssetsHash;
      writeFileSync(join(imgDir, 'image@1x.png'), 'png1-updated');
      expect(partitionBundleAssets(dir, 'ios').embeddedAssetsHash).toBe(before);

      writeFileSync(join(vecDir, 'icon.svg'), '<svg><rect/></svg>');
      expect(partitionBundleAssets(dir, 'ios').embeddedAssetsHash).not.toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('partitions Android assets, publishes & prunes OTA assets, and preserves prebuilt assets', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nitro-ota-and-assets-'));
    const appDir = join(root, 'app');
    const keysDir = join(root, 'keys');
    const prebuiltDir = join(root, 'prebuilt');
    mkdirSync(join(appDir, 'android'), { recursive: true });
    initGitRepo(appDir);

    const initRes = initCommand({
      root: appDir,
      app: 'demo',
      baseUrl: 'https://ota.example.com',
      keysDir,
    });
    const privateKey = await Bun.file(initRes.productionKey.privateKeyPath).text();
    const env = { OTA_SIGNING_PRIVATE_KEY: privateKey };
    const config = readOtaConfig(appDir);

    Bun.spawnSync(['git', 'add', '-A'], { cwd: appDir });
    Bun.spawnSync(['git', 'commit', '-m', 'init'], { cwd: appDir });

    let bitmapContent = 'png-v1';
    let fontContent = 'ttf-v1';
    let svgContent = '<svg>v1</svg>';
    let bundleContent = 'HBC:v1';

    const bundleRunner: BundleRunner = async ({ outputFile, assetsDir }) => {
      mkdirSync(join(assetsDir, 'drawable-xhdpi'), { recursive: true });
      mkdirSync(join(assetsDir, 'font'), { recursive: true });
      mkdirSync(join(assetsDir, 'svg'), { recursive: true });
      writeFileSync(join(assetsDir, 'drawable-xhdpi/nitro_image_hero.png'), bitmapContent);
      writeFileSync(join(assetsDir, 'font/nitro_font_inter.ttf'), fontContent);
      writeFileSync(join(assetsDir, 'svg/nitro_image_mark.svg'), svgContent);
      writeFileSync(outputFile, bundleContent);
      return { frameworkId: 'framework' };
    };

    const storage = memoryBucket();
    const patchMaker = (_from: Uint8Array, to: Uint8Array) => to;
    const runtime = { storage, bundleRunner, env, patchMaker };

    try {
      const fp1 = await computeFingerprint({ root: appDir, platform: 'android', config, keepBundle: true, bundleRunner });
      expect(fp1.otaAssets).toHaveLength(2);

      // Prebuilt round-trip preserves & verifies assets.
      writePrebuilt(prebuiltDir, 'android', fp1);
      const loadedPrebuilt = readPrebuilt(prebuiltDir, 'android');
      expect(loadedPrebuilt.fingerprint).toBe(fp1.fingerprint);
      expect(loadedPrebuilt.otaAssets).toHaveLength(2);

      // Reserve major & publish v1.1 with bitmap + font assets.
      await reserveMajorCommand({ root: appDir, platform: 'android' }, runtime);
      const pub1 = await publishCommand({ root: appDir, platform: 'android', message: 'v1.1' }, runtime);
      expect(pub1.release.assets).toHaveLength(2);
      const assetKeysBefore = (await storage.listObjects('demo/android/production/assets/')).map((object) => object.key);
      expect(assetKeysBefore).toHaveLength(2);

      // The store build of this commit has both, so its phones don't download them.
      const { stamped } = await stampCommand({ root: appDir, platform: 'android', major: 1 }, runtime);
      expect(stamped.embeddedAssets).toEqual(['nitro_font_inter', 'nitro_image_hero']);

      // Updating bitmap + font keeps the SAME native fingerprint (ships as Minor OTA 1.2!).
      bitmapContent = 'png-v2';
      fontContent = 'ttf-v2';
      bundleContent = 'HBC:v2';
      const fp2 = await computeFingerprint({ root: appDir, platform: 'android', config, bundleRunner });
      expect(fp2.fingerprint).toBe(fp1.fingerprint);

      // Updating SVG vector bumps the native fingerprint (requires Major build).
      svgContent = '<svg>v2</svg>';
      const fp3 = await computeFingerprint({ root: appDir, platform: 'android', config, bundleRunner });
      expect(fp3.fingerprint).not.toBe(fp1.fingerprint);

      // Prune removes unreferenced asset objects when no track references them.
      await storage.putObject(`demo/android/production/assets/${'f'.repeat(64)}.bin`, 'orphan');
      const pruned = await pruneCommand({ root: appDir, platform: 'android', minAgeHours: 0 }, runtime);
      expect(pruned.deletedKeys).toContain(`demo/android/production/assets/${'f'.repeat(64)}.bin`);
      expect(pruned.deletedKeys).not.toContain(assetKeysBefore[0]!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
