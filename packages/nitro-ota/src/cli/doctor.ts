import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { OtaAppConfig } from '../core/types';
import { readOtaConfig } from './config';

export type DoctorCheckStatus = 'ok' | 'warn' | 'error';

export interface DoctorCheck {
  id: string;
  status: DoctorCheckStatus;
  message: string;
  hint?: string;
}

export interface DoctorResult {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorOptions {
  root: string;
  /** Skip checking HTTPS reachability of `baseUrl` (default false). */
  offline?: boolean;
  /** Override fetch for tests. */
  fetchFn?: typeof fetch;
}

const REQUIRED_GITIGNORE = [
  'ios/NitroUI/hanzio-ota.json',
  'android/app/src/main/assets/hanzio-ota.json',
] as const;

/**
 * Validates an app's `@hanskristoffer/nitro-ota` setup before cutting a store build:
 * `ota.json`, `app.json` module entry, `.gitignore`, iOS `MARKETING_VERSION`,
 * Android `-PversionName`/`-PversionCode`, and HTTPS reachability of `baseUrl`.
 */
export async function doctorCommand(options: DoctorOptions): Promise<DoctorResult> {
  const root = resolve(options.root);
  const checks: DoctorCheck[] = [];

  // 1. ota.json
  let config: OtaAppConfig | null = null;
  try {
    config = readOtaConfig(root);
    checks.push({
      id: 'ota-config',
      status: 'ok',
      message: `ota.json valid (app "${config.app}", channel "${config.channel}", baseUrl ${config.baseUrl})`,
    });
  } catch (err) {
    checks.push({
      id: 'ota-config',
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
      hint: 'Run `bunx --no-install @hanskristoffer/nitro-ota init --app <slug> --base-url <https://...> --keys-dir <dir>`',
    });
  }

  // 2. app.json module entry
  const appJsonPath = join(root, 'app.json');
  if (!existsSync(appJsonPath)) {
    checks.push({
      id: 'app-json',
      status: 'warn',
      message: 'No app.json found in app root',
    });
  } else {
    try {
      const appJson = JSON.parse(readFileSync(appJsonPath, 'utf8')) as { modules?: unknown; ota?: { enabled?: unknown } };
      const modules = Array.isArray(appJson.modules) ? appJson.modules : [];
      const hasOta = modules.some(
        (m) => typeof m === 'string' && m.includes('@hanskristoffer/nitro-ota'),
      );
      if (hasOta) {
        checks.push({
          id: 'app-json',
          status: 'ok',
          message: 'app.json registers @hanskristoffer/nitro-ota',
        });
      } else {
        checks.push({
          id: 'app-json',
          status: 'error',
          message: 'app.json is missing "node_modules/@hanskristoffer/nitro-ota" in "modules"',
          hint: 'Add "node_modules/@hanskristoffer/nitro-ota" to app.json modules and run `bun run nitro-ui prepare`.',
        });
      }
      if (appJson.ota?.enabled === true) {
        checks.push({ id: 'small-updates', status: 'ok', message: 'Updates leave out React and NitroUI' });
      } else {
        checks.push({
          id: 'small-updates',
          status: 'warn',
          message: 'Every update carries all of React and NitroUI, and has no source map',
          hint: 'Set "ota": { "enabled": true } in app.json. It needs a new store build (a new Major).',
        });
      }
    } catch (err) {
      checks.push({
        id: 'app-json',
        status: 'error',
        message: `Failed to parse app.json: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  // 3. .gitignore stamped hanzio-ota.json files
  const gitignorePath = join(root, '.gitignore');
  const gitignoreLines = existsSync(gitignorePath)
    ? new Set(readFileSync(gitignorePath, 'utf8').split(/\r?\n/).map((l) => l.trim()))
    : new Set<string>();
  const missingIgnores = REQUIRED_GITIGNORE.filter((entry) => !gitignoreLines.has(entry));
  if (missingIgnores.length === 0) {
    checks.push({
      id: 'gitignore',
      status: 'ok',
      message: 'Stamped hanzio-ota.json paths are gitignored',
    });
  } else {
    checks.push({
      id: 'gitignore',
      status: 'warn',
      message: `Missing .gitignore entries: ${missingIgnores.join(', ')}`,
      hint: 'Add these paths to .gitignore so stamped CI configs are never committed.',
    });
  }

  // 4. iOS version injection
  const iosInfoPlist = join(root, 'ios/NitroUI/Info.plist');
  const iosPbxproj = join(root, 'ios/NitroUI.xcodeproj/project.pbxproj');
  if (existsSync(iosInfoPlist) || existsSync(iosPbxproj)) {
    const plistText = existsSync(iosInfoPlist) ? readFileSync(iosInfoPlist, 'utf8') : '';
    const shortVersionMatch = plistText.match(
      /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]*)<\/string>/,
    );
    if (shortVersionMatch && shortVersionMatch[1] !== '$(MARKETING_VERSION)') {
      checks.push({
        id: 'ios-version',
        status: 'warn',
        message: `ios/NitroUI/Info.plist hardcodes CFBundleShortVersionString="${shortVersionMatch[1]}"`,
        hint: 'Set CFBundleShortVersionString to $(MARKETING_VERSION) (or rely on GENERATE_INFOPLIST_FILE = YES) so MARKETING_VERSION=<major>.0 overrides take effect.',
      });
    } else {
      checks.push({
        id: 'ios-version',
        status: 'ok',
        message: 'iOS version config supports MARKETING_VERSION override',
      });
    }
  }

  // 5. Android version injection
  const androidGradleKts = join(root, 'android/app/build.gradle.kts');
  const androidGradle = join(root, 'android/app/build.gradle');
  const gradlePath = existsSync(androidGradleKts)
    ? androidGradleKts
    : existsSync(androidGradle)
      ? androidGradle
      : null;
  if (gradlePath) {
    const text = readFileSync(gradlePath, 'utf8');
    const readsVersionName = /findProperty\(\s*["']versionName["']\s*\)|hasProperty\(\s*["']versionName["']\s*\)/.test(
      text,
    );
    const readsVersionCode = /findProperty\(\s*["']versionCode["']\s*\)|hasProperty\(\s*["']versionCode["']\s*\)/.test(
      text,
    );
    if (readsVersionName && readsVersionCode) {
      checks.push({
        id: 'android-version',
        status: 'ok',
        message: 'Android Gradle reads -PversionName and -PversionCode overrides',
      });
    } else {
      checks.push({
        id: 'android-version',
        status: 'warn',
        message: 'Android build.gradle does not read -PversionName / -PversionCode',
        hint: 'Use `(project.findProperty("versionName") as String?) ?: "1.0"` and `(project.findProperty("versionCode") as String?)?.toIntOrNull() ?: 1` so CI Major injection takes effect.',
      });
    }
  }

  // 6. Optional HTTPS reachability check on baseUrl
  if (config && !options.offline) {
    const fetchImpl = options.fetchFn ?? fetch;
    const probeUrl = `${config.baseUrl}/${config.app}/ios/majors.json`;
    try {
      const res = await fetchImpl(probeUrl, { method: 'HEAD' });
      if (res.status === 200 || res.status === 404) {
        checks.push({
          id: 'base-url',
          status: 'ok',
          message: `baseUrl reachable over HTTPS (${probeUrl} -> HTTP ${res.status})`,
        });
      } else {
        checks.push({
          id: 'base-url',
          status: 'warn',
          message: `baseUrl returned unexpected HTTP ${res.status} for ${probeUrl}`,
        });
      }
    } catch (err) {
      checks.push({
        id: 'base-url',
        status: 'warn',
        message: `Could not reach ${config.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
        hint: 'Verify DNS and HTTPS custom domain configuration on your R2/S3 bucket.',
      });
    }
  }

  return {
    ok: checks.every((c) => c.status !== 'error'),
    checks,
  };
}

export function formatDoctorReport(result: DoctorResult): string {
  const icon = (status: DoctorCheckStatus) =>
    status === 'ok' ? '✓' : status === 'warn' ? '!' : '✗';
  const lines = result.checks.map((c) => {
    const head = `${icon(c.status)} [${c.id}] ${c.message}`;
    return c.hint ? `${head}\n    ${c.hint}` : head;
  });
  return lines.join('\n');
}
