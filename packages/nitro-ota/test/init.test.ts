import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decideCommand, initCommand, prReportCommand } from '../src/cli/commands';
import { readOtaConfig } from '../src/cli/config';
import type { OtaStorage } from '../src/cli/r2';

describe('nitro-ota init & manifest error reporting', () => {
  test('init generates keypairs, writes valid ota.json, updates app.json and .gitignore, and refuses overwrite', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nitro-ota-init-'));
    const appDir = join(dir, 'app');
    const keysDir = join(dir, 'keys');
    mkdirSync(appDir, { recursive: true });
    writeFileSync(
      join(appDir, 'app.json'),
      JSON.stringify({ name: 'Demo', modules: ['node_modules/@hanskristoffer/nitro-device'] }, null, 2),
    );
    writeFileSync(join(appDir, '.gitignore'), 'node_modules/\n');

    try {
      const result = initCommand({
        root: appDir,
        app: 'demo',
        baseUrl: 'https://ota.example.com/',
        keysDir,
        initialMajor: 2,
        iosStoreUrl: 'https://apps.apple.com/app/id123',
        androidStoreUrl: 'https://play.google.com/store/apps/details?id=com.example.demo',
      });

      expect(result.appJsonUpdated).toBe(true);
      expect(result.gitignoreUpdated).toBe(true);
      expect(existsSync(result.productionKey.privateKeyPath)).toBe(true);
      expect(existsSync(result.previewKey!.privateKeyPath)).toBe(true);

      const config = readOtaConfig(appDir);
      expect(config.app).toBe('demo');
      expect(config.baseUrl).toBe('https://ota.example.com');
      expect(config.initialMajor).toBe(2);
      expect(config.publicKeys.k1).toBe(result.productionKey.publicKeyBase64);
      expect(config.previewPublicKeys?.['preview-1']).toBe(result.previewKey!.publicKeyBase64);
      expect(config.policy.ios).toEqual({ minMajor: 2, storeUrl: 'https://apps.apple.com/app/id123' });
      expect(config.policy.android).toEqual({
        minMajor: 2,
        storeUrl: 'https://play.google.com/store/apps/details?id=com.example.demo',
      });

      const appJson = JSON.parse(readFileSync(join(appDir, 'app.json'), 'utf8')) as { modules: string[]; ota: unknown };
      expect(appJson.ota).toEqual({ enabled: true });
      expect(appJson.modules).toContain('node_modules/@hanskristoffer/nitro-ota');

      const gitignore = readFileSync(join(appDir, '.gitignore'), 'utf8');
      expect(gitignore).toContain('ios/NitroUI/hanzio-ota.json');
      expect(gitignore).toContain('android/app/src/main/assets/hanzio-ota.json');

      expect(() =>
        initCommand({
          root: appDir,
          app: 'demo',
          baseUrl: 'https://ota.example.com',
          keysDir: join(dir, 'keys-2'),
        }),
      ).toThrow(/already exists/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('decideCommand and prReportCommand return a structured failed report when remote manifests fail to fetch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nitro-ota-fetch-err-'));
    const appDir = join(dir, 'app');
    const keysDir = join(dir, 'keys');
    mkdirSync(appDir, { recursive: true });
    initCommand({
      root: appDir,
      app: 'demo',
      baseUrl: 'https://ota.example.com',
      keysDir,
    });

    const failingStorage: OtaStorage = {
      async getObject() {
        throw new Error('getaddrinfo ENOTFOUND ota.example.com');
      },
      async headObject() {
        return null;
      },
      async putObject() {
        return { etag: null };
      },
      async deleteObject() {},
      async listObjects() {
        return [];
      },
    };

    const stubBundleRunner = async ({ outputFile }: { outputFile: string }) => {
      writeFileSync(outputFile, 'stub-hbc');
      return { frameworkId: 'framework' };
    };

    try {
      const report = await decideCommand(
        { root: appDir, platform: 'ios' },
        { storage: failingStorage, bundleRunner: stubBundleRunner },
      );
      expect(report.status).toBe('failed');
      expect(report.blockReason).toBe('manifest-fetch-error');
      expect(report.explanation).toContain('ENOTFOUND ota.example.com');

      const prReport = await prReportCommand(
        { root: appDir, platforms: ['ios', 'android'] },
        { storage: failingStorage, bundleRunner: stubBundleRunner },
      );
      expect(prReport.outcome).toBe('fail');
      expect(prReport.markdown).toContain('🔴 Failed');
      expect(prReport.markdown).toContain('ENOTFOUND ota.example.com');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
