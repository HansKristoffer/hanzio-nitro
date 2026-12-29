import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { doctorCommand, formatDoctorReport, initCommand } from '../src/cli/commands';

describe('nitro-ota doctor', () => {
  test('passes on a properly configured app and flags missing config / hardcoded versions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nitro-ota-doctor-'));
    const appDir = join(dir, 'app');
    const keysDir = join(dir, 'keys');
    mkdirSync(join(appDir, 'ios/NitroUI'), { recursive: true });
    mkdirSync(join(appDir, 'android/app'), { recursive: true });
    writeFileSync(join(appDir, 'app.json'), JSON.stringify({ name: 'Demo', modules: [] }, null, 2));
    writeFileSync(join(appDir, 'ios/NitroUI/Info.plist'), '<plist><dict></dict></plist>');
    writeFileSync(
      join(appDir, 'android/app/build.gradle.kts'),
      `defaultConfig {\n  versionCode = (project.findProperty("versionCode") as String?)?.toIntOrNull() ?: 1\n  versionName = (project.findProperty("versionName") as String?) ?: "1.0"\n}`,
    );

    try {
      // Missing ota.json -> error
      const beforeInit = await doctorCommand({ root: appDir, offline: true });
      expect(beforeInit.ok).toBe(false);
      expect(beforeInit.checks.find((c) => c.id === 'ota-config')?.status).toBe('error');

      // After init -> everything passes cleanly
      initCommand({
        root: appDir,
        app: 'demo',
        baseUrl: 'https://ota.example.com',
        keysDir,
      });

      const okRes = await doctorCommand({
        root: appDir,
        fetchFn: (async () => new Response(null, { status: 404 })) as unknown as typeof fetch,
      });
      expect(okRes.ok).toBe(true);
      expect(okRes.checks.every((c) => c.status === 'ok')).toBe(true);
      expect(formatDoctorReport(okRes)).toContain('✓ [ota-config]');

      // Hardcoded Android version triggers a warning
      writeFileSync(
        join(appDir, 'android/app/build.gradle.kts'),
        'defaultConfig {\n  versionCode = 1\n  versionName = "1.0"\n}',
      );
      const warnRes = await doctorCommand({ root: appDir, offline: true });
      expect(warnRes.ok).toBe(true);
      expect(warnRes.checks.find((c) => c.id === 'android-version')?.status).toBe('warn');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
