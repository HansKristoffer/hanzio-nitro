import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { OtaAppConfig } from '../core/types';
import { keygenCommand, type KeygenResult } from './release';

const NITRO_OTA_MODULE_PATH = 'node_modules/@hanskristoffer/nitro-ota';
const STAMPED_GITIGNORE_ENTRIES = [
  'ios/NitroUI/hanzio-ota.json',
  'android/app/src/main/assets/hanzio-ota.json',
] as const;

export interface InitOptions {
  root: string;
  app: string;
  baseUrl: string;
  keysDir: string;
  channel?: string;
  productionChannel?: string;
  initialMajor?: number;
  iosStoreUrl?: string;
  androidStoreUrl?: string;
  keyId?: string;
  previewKeyId?: string;
  withPreviewKey?: boolean;
}

export interface InitResult {
  otaConfigPath: string;
  appJsonUpdated: boolean;
  gitignoreUpdated: boolean;
  productionKey: KeygenResult;
  previewKey?: KeygenResult;
}

function updateAppJson(root: string): boolean {
  const appJsonPath = join(root, 'app.json');
  if (!existsSync(appJsonPath)) return false;

  const raw = readFileSync(appJsonPath, 'utf8');
  const parsed = JSON.parse(raw) as { modules?: unknown; [key: string]: unknown };
  const modules = Array.isArray(parsed.modules)
    ? parsed.modules.filter((entry): entry is string => typeof entry === 'string')
    : [];

  const ota = parsed.ota as { enabled?: unknown } | undefined;
  if (modules.includes(NITRO_OTA_MODULE_PATH) && ota?.enabled !== undefined) return false;
  parsed.modules = [...new Set([...modules, NITRO_OTA_MODULE_PATH])];
  // Keeps React and NitroUI in the app, so an update only has the app's own code.
  parsed.ota = { enabled: true, ...ota };
  const indent = raw.includes('\t') ? '\t' : 2;
  writeFileSync(appJsonPath, `${JSON.stringify(parsed, null, indent)}\n`, 'utf8');
  return true;
}

function updateGitignore(root: string): boolean {
  const gitignorePath = join(root, '.gitignore');
  const existing = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf8') : '';
  const lines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
  const missing = STAMPED_GITIGNORE_ENTRIES.filter((entry) => !lines.has(entry));
  if (missing.length === 0) return false;

  const prefix = existing.length === 0 ? '' : existing.endsWith('\n') ? existing : `${existing}\n`;
  writeFileSync(gitignorePath, `${prefix}${missing.join('\n')}\n`, 'utf8');
  return true;
}

/**
 * Bootstraps `@hanskristoffer/nitro-ota` in an app folder: generates ECDSA P-256
 * keypair(s) into `keysDir`, writes `ota.json`, registers the native module and turns on small updates in
 * `app.json`, and gitignores the stamped `hanzio-ota.json` resources.
 */
export function initCommand(options: InitOptions): InitResult {
  const root = resolve(options.root);
  const app = options.app.trim();
  if (!app) {
    throw new Error('init: specify --app <slug>');
  }
  const baseUrl = options.baseUrl.trim().replace(/\/+$/, '');
  if (!/^https:\/\//.test(baseUrl)) {
    throw new Error('init: --base-url must be an https:// URL');
  }

  const initialMajor = options.initialMajor ?? 1;
  if (!Number.isInteger(initialMajor) || initialMajor < 1) {
    throw new Error(`init: --initial-major must be a positive integer (got ${String(options.initialMajor)})`);
  }

  const otaConfigPath = join(root, 'ota.json');
  if (existsSync(otaConfigPath)) {
    throw new Error(`init: ${otaConfigPath} already exists. Remove it first or edit it directly.`);
  }

  const productionChannel = options.productionChannel?.trim() || 'production';
  const channel = options.channel?.trim() || productionChannel;
  const keysDir = resolve(options.keysDir);
  const productionKey = keygenCommand({ keyId: options.keyId ?? 'k1', outDir: keysDir });
  const previewKey =
    options.withPreviewKey === false
      ? undefined
      : keygenCommand({ keyId: options.previewKeyId ?? 'preview-1', outDir: keysDir });

  const config: OtaAppConfig = {
    app,
    baseUrl,
    productionChannel,
    channel,
    initialMajor,
    nativeEpoch: 1,
    publicKeys: {
      [productionKey.keyId]: productionKey.publicKeyBase64,
    },
    signingKeyIds: [productionKey.keyId],
    ...(previewKey
      ? {
          previewPublicKeys: {
            [previewKey.keyId]: previewKey.publicKeyBase64,
          },
          previewSigningKeyIds: [previewKey.keyId],
        }
      : {}),
    bootWatchdogMs: 10000,
    policy: {
      ios: {
        minMajor: initialMajor,
        ...(options.iosStoreUrl ? { storeUrl: options.iosStoreUrl } : {}),
      },
      android: {
        minMajor: initialMajor,
        ...(options.androidStoreUrl ? { storeUrl: options.androidStoreUrl } : {}),
      },
    },
  };

  writeFileSync(otaConfigPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  const appJsonUpdated = updateAppJson(root);
  const gitignoreUpdated = updateGitignore(root);

  return {
    otaConfigPath,
    appJsonUpdated,
    gitignoreUpdated,
    productionKey,
    ...(previewKey ? { previewKey } : {}),
  };
}
