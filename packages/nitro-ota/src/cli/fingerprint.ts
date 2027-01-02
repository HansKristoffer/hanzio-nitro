import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import type { OtaAppConfig, OtaPlatform } from '../core/types';
import { OTA_DEFAULT_WATCHDOG_MS } from '../core/selection';
import { partitionBundleAssets, type ExtractedOtaAsset } from './assets';
import { findLockfileRoot } from './config';

/**
 * Explicit NitroUI core native packages matching `nitro-ui-cli/src/nativePackages.ts`
 * plus build/codegen packages that shape the native binary (`NitroUIAppPlugin.kt:72-74`).
 */
export const NITRO_CORE_NATIVE_PACKAGES = [
  'nitro-hermes',
  'nitro-ui-layout',
  'nitro-ui-core',
  'nitro-ui-dev',
  'nitro-networking',
  'nitro-ui-renderer',
  'nitro-ui-navigation',
  'nitro-ui-runtime',
  'nitro-core',
  'nitrogen',
  'nitro-ui-cli',
  'nitro-ui-bundler',
] as const;

const SKIP_DIRS = new Set([
  '.git',
  '.nitro',
  '.build',
  '.swiftpm',
  '.gradle',
  'build',
  'DerivedData',
  'xcuserdata',
  'node_modules',
  'swift-tests',
  'android-tests',
]);

const NATIVE_EXT_RE = /\.(?:swift|h|hpp|hh|c|cc|cpp|cxx|m|mm|kt|java|gradle|kts|cmake|plist|xml|pbxproj|xcconfig|entitlements|pro|properties|storyboard|xib|xcprivacy|xcscheme|strings|xcstrings|modulemap|json|lock|ttf|otf|png|jpg|jpeg|webp|svg|xcassets)$/i;
const BUILD_FILES = new Set(['CMakeLists.txt', 'Package.swift', 'nitro.json', 'Podfile', 'Podfile.lock']);

export interface BundleRunnerOptions {
  root: string;
  platform: OtaPlatform;
  outputFile: string;
  assetsDir: string;
}

export interface BundleRunnerResult {
  /** Identifies the React and NitroUI inside the app that this bundle needs. */
  frameworkId: string;
  sourceMapFile: string;
}

/** Without a result, the bundle brings its own React and NitroUI. */
export type BundleRunner = (options: BundleRunnerOptions) => Promise<BundleRunnerResult | void>;

export interface FingerprintOptions {
  root: string;
  platform: OtaPlatform;
  config: OtaAppConfig;
  /** Keep the compiled standalone `.hbc` bytes in the result (used by `publish` to bundle once). */
  keepBundle?: boolean;
  /** Optional override for tests that stub `nitro-ui bundle`. */
  bundleRunner?: BundleRunner;
}

export interface FingerprintResult {
  fingerprint: string;
  sources: Record<string, string>;
  assetsHash: string;
  bundleBytes?: Uint8Array;
  /** Only for apps with `ota.enabled` in `app.json`. */
  sourceMap?: Uint8Array;
  /** Bitmap images & fonts extracted when `keepBundle` is true, delivered over OTA via OTAAssetRegistry. */
  otaAssets?: ExtractedOtaAsset[];
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function toPosix(p: string): string {
  return sep === '\\' ? p.split(sep).join('/') : p;
}

/**
 * Normalize store version and build-number lines inside native project files so
 * CLI-owned Major bumps (`MARKETING_VERSION`, `versionName`) and CI build numbers
 * (`CURRENT_PROJECT_VERSION`, `CFBundleVersion`, `versionCode`) never perturb the fingerprint.
 */
export function normalizeNativeFileContent(filename: string, raw: Buffer): Buffer {
  const base = basename(filename);
  if (base === 'project.pbxproj') {
    const text = raw
      .toString('utf8')
      .replace(/^\s*(MARKETING_VERSION|CURRENT_PROJECT_VERSION)\s*=\s*[^;]*;\s*$/gm, '$1 = <normalized>;');
    return Buffer.from(text, 'utf8');
  }
  if (base === 'Info.plist') {
    const text = raw
      .toString('utf8')
      .replace(
        /<key>(CFBundleShortVersionString|CFBundleVersion)<\/key>\s*<string>[^<]*<\/string>/g,
        '<key>$1</key><string><normalized></string>',
      );
    return Buffer.from(text, 'utf8');
  }
  if (base === 'build.gradle.kts' || base === 'build.gradle') {
    const text = raw
      .toString('utf8')
      .replace(/^\s*(versionCode|versionName)\b\s*(?:=\s*|\s+).*$/gm, '$1 = <normalized>');
    return Buffer.from(text, 'utf8');
  }
  return raw;
}

function matchesAnyGlob(relPath: string, patterns: readonly string[] | undefined): boolean {
  if (!patterns || patterns.length === 0) return false;
  for (const pattern of patterns) {
    const glob = new Bun.Glob(pattern);
    if (glob.match(relPath)) return true;
  }
  return false;
}

function listGitTrackedFiles(cwd: string, relDir: string): string[] | null {
  const proc = Bun.spawnSync(['git', 'ls-files', '-z', '--', relDir], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (proc.exitCode !== 0) return null;
  const raw = proc.stdout.toString('utf8');
  if (!raw) return [];
  return raw
    .split('\0')
    .filter((entry) => entry.length > 0)
    .sort();
}

function walkFilesSync(rootDir: string, platform: OtaPlatform): string[] {
  const otherPlatformRe = platform === 'ios' ? /^android$/i : /^(?:ios|apple|macos)$/i;
  const results: string[] = [];
  const visited = new Set<string>();

  function visit(rel: string) {
    const abs = rel ? join(rootDir, rel) : rootDir;
    let real: string;
    try {
      real = realpathSync(abs);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);

    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name) || otherPlatformRe.test(entry.name)) continue;
      const nextRel = rel ? posix.join(rel, entry.name) : entry.name;
      const fullPath = join(rootDir, nextRel);
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const st = statSync(fullPath);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }
      if (isDir) {
        visit(nextRel);
      } else if (isFile) {
        results.push(nextRel);
      }
    }
  }

  visit('');
  return results;
}

function hashNativeAppTree(
  appRoot: string,
  relPlatformDir: string,
  platform: OtaPlatform,
  ignorePatterns: readonly string[] | undefined,
): string {
  const absPlatformDir = join(appRoot, relPlatformDir);
  if (!existsSync(absPlatformDir)) return sha256('missing');

  const tracked = listGitTrackedFiles(appRoot, relPlatformDir);
  const files =
    tracked !== null
      ? tracked
          .map((p) => toPosix(relative(absPlatformDir, resolve(appRoot, p))))
          .filter((rel) => !rel.startsWith('..') && rel.length > 0)
      : walkFilesSync(absPlatformDir, platform);

  const otherPlatformRe = platform === 'ios' ? /(?:^|\/)android(?:\/|$)/i : /(?:^|\/)(?:ios|apple|macos)(?:\/|$)/i;
  const digest = createHash('sha256');

  for (const rel of files.sort()) {
    const base = basename(rel);
    if (base === 'hanzio-ota.json' || base === 'local.properties') continue;
    if (otherPlatformRe.test(rel)) continue;
    if (rel.split('/').some((seg) => SKIP_DIRS.has(seg))) continue;

    const appRel = posix.join(toPosix(relPlatformDir), rel);
    if (matchesAnyGlob(appRel, ignorePatterns)) continue;
    if (!NATIVE_EXT_RE.test(rel) && !BUILD_FILES.has(base) && !rel.endsWith('.nitro.ts')) continue;

    const fullPath = join(absPlatformDir, rel);
    if (!existsSync(fullPath)) continue;
    const raw = readFileSync(fullPath);
    const normalized = normalizeNativeFileContent(base, raw);
    digest.update(rel).update('\0').update(sha256(normalized)).update('\0');
  }

  return digest.digest('hex');
}

function hashPackageNativeTree(pkgDir: string, platform: OtaPlatform): string {
  const pkgJsonPath = join(pkgDir, 'package.json');
  const digest = createHash('sha256');
  if (existsSync(pkgJsonPath)) {
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as { name?: string; version?: string };
    digest.update(`pkg:${pkg.name ?? ''}@${pkg.version ?? ''}\0`);
  }

  for (const rel of walkFilesSync(pkgDir, platform)) {
    const base = basename(rel);
    if (base === 'local.properties' || base === 'hanzio-ota.json') continue;
    if (!NATIVE_EXT_RE.test(rel) && !BUILD_FILES.has(base) && !rel.endsWith('.nitro.ts')) continue;
    const fullPath = join(pkgDir, rel);
    if (!existsSync(fullPath)) continue;
    digest.update(rel).update('\0').update(sha256(readFileSync(fullPath))).update('\0');
  }

  return digest.digest('hex');
}

function packageRootName(specifier: string): string {
  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/');
    return scope && name ? `${scope}/${name}` : specifier;
  }
  return specifier.split('/')[0] ?? specifier;
}

function resolvePackageDir(pkgName: string, fromFile: string): string | null {
  const req = createRequire(fromFile);
  try {
    const resolved = req.resolve(`${pkgName}/package.json`);
    return realpathSync(dirname(resolved));
  } catch {
    const rootName = packageRootName(pkgName);
    if (rootName !== pkgName) {
      try {
        const resolved = req.resolve(`${rootName}/package.json`);
        return realpathSync(dirname(resolved));
      } catch {
        return null;
      }
    }
    return null;
  }
}

interface AppJsonShape {
  layoutEngine?: string;
  modules?: string[];
  ios?: { project?: string };
  android?: { project?: string };
  ota?: { enabled?: boolean };
}

/** Whether store builds keep React and NitroUI in the app, so updates can leave them out. */
export function splitsFramework(root: string): boolean {
  return readAppJson(root).ota?.enabled === true;
}

function readAppJson(root: string): AppJsonShape {
  const appJsonPath = join(root, 'app.json');
  if (!existsSync(appJsonPath)) return {};
  return JSON.parse(readFileSync(appJsonPath, 'utf8')) as AppJsonShape;
}

function discoverNativePackages(root: string, appJson: AppJsonShape): Map<string, string> {
  const found = new Map<string, string>();
  const appPkgPath = join(root, 'package.json');
  const cliDir = existsSync(appPkgPath) ? resolvePackageDir('nitro-ui-cli', appPkgPath) : null;
  const cliPkgPath = cliDir ? join(cliDir, 'package.json') : null;

  const coreNames = new Set<string>(NITRO_CORE_NATIVE_PACKAGES);
  coreNames.add(appJson.layoutEngine ?? 'nitro-ui-layout-starlight');

  for (const name of coreNames) {
    const fromApp = existsSync(appPkgPath) ? resolvePackageDir(name, appPkgPath) : null;
    const fromCli = !fromApp && cliPkgPath ? resolvePackageDir(name, cliPkgPath) : null;
    const dir = fromApp ?? fromCli;
    if (dir) {
      found.set(`pkg:${name}`, dir);
    } else if (cliDir) {
      console.warn(
        `[nitro-ota] Warning: core NitroUI native package "${name}" could not be resolved from ${root}`,
      );
    }
  }

  // Discover bare Nitro modules in package.json dependencies & optionalDependencies.
  if (existsSync(appPkgPath)) {
    const appPkg = JSON.parse(readFileSync(appPkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    const depNames = Object.keys({
      ...appPkg.dependencies,
      ...appPkg.optionalDependencies,
    });
    for (const depName of depNames) {
      if (coreNames.has(depName)) continue;
      const dir = resolvePackageDir(depName, appPkgPath);
      if (dir && existsSync(join(dir, 'nitro.json'))) {
        found.set(`module:${depName}`, dir);
      }
    }
  }

  // Discover bare Nitro modules referenced via `app.json` `modules` globs (defaults to ['Modules/*'] per nitro-ui-cli/src/appConfig.ts:13).
  for (const pattern of appJson.modules ?? ['Modules/*']) {
    const glob = new Bun.Glob(posix.join(pattern, 'nitro.json'));
    for (const match of glob.scanSync({ cwd: root, absolute: true })) {
      const dir = realpathSync(dirname(match));
      let label = toPosix(relative(root, dir));
      const pkgPath = join(dir, 'package.json');
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string };
        if (pkg.name) label = pkg.name;
      }
      found.set(`module:${label}`, dir);
    }
  }

  return found;
}

function hashDirectoryFiles(dir: string): string {
  if (!existsSync(dir)) return sha256('empty');
  const digest = createHash('sha256');
  const walk = (rel: string) => {
    const abs = rel ? join(dir, rel) : dir;
    const entries = readdirSync(abs, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      const nextRel = rel ? posix.join(rel, entry.name) : entry.name;
      const fullPath = join(dir, nextRel);
      if (entry.isDirectory()) {
        walk(nextRel);
      } else if (entry.isFile()) {
        digest.update(nextRel).update('\0').update(sha256(readFileSync(fullPath))).update('\0');
      }
    }
  };
  walk('');
  return digest.digest('hex');
}

export async function defaultBundleRunner(options: BundleRunnerOptions): Promise<BundleRunnerResult | void> {
  const assetFlag = options.platform === 'ios' ? '--asset-catalog' : '--android-assets-dir';
  mkdirSync(dirname(options.outputFile), { recursive: true });
  mkdirSync(options.assetsDir, { recursive: true });

  if (splitsFramework(options.root)) {
    const workDir = mkdtempSync(join(dirname(options.outputFile), 'split-'));
    const script = join(import.meta.dir, 'bundle-split.ts');
    await runBundler(['bun', script, options.platform, options.outputFile, options.assetsDir, workDir], options.root);
    return {
      frameworkId: readFileSync(join(workDir, 'framework-id'), 'utf8'),
      sourceMapFile: `${options.outputFile}.map`,
    };
  }

  await runBundler(
    [
      'bun',
      'run',
      'nitro-ui',
      'bundle',
      '--release',
      '--platform',
      options.platform,
      '--output',
      options.outputFile,
      assetFlag,
      options.assetsDir,
    ],
    options.root,
  );
}

async function runBundler(command: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn(command, { cwd, stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(
      `nitro-ui bundle failed (exit ${exitCode}):\n${stderr || stdout}`.trim(),
    );
  }
}

/**
 * Compute a deterministic cross-OS native fingerprint and per-source hash map.
 * Excludes `channel`, `previewPublicKeys`, `policy`, `hanzio-ota.json`, and version/build numbers.
 */
export async function computeFingerprint(options: FingerprintOptions): Promise<FingerprintResult> {
  const root = resolve(options.root);
  const { platform, config } = options;
  const appJson = readAppJson(root);
  const sources: Record<string, string> = {};

  sources['platform'] = sha256(platform);
  sources['ota-trust-config'] = sha256(
    JSON.stringify({
      app: config.app,
      baseUrl: config.baseUrl,
      nativeEpoch: config.nativeEpoch ?? 1,
      bootWatchdogMs: config.bootWatchdogMs ?? OTA_DEFAULT_WATCHDOG_MS,
      publicKeys: Object.keys(config.publicKeys)
        .sort()
        .map((k) => [k, config.publicKeys[k]]),
    }),
  );

  // Native app project directory (git-tracked files only, version/build numbers normalized).
  const nativeRelDir =
    platform === 'ios'
      ? appJson.ios?.project
        ? dirname(appJson.ios.project)
        : 'ios'
      : appJson.android?.project ?? 'android';
  sources[`native-project:${platform}`] = hashNativeAppTree(
    root,
    nativeRelDir,
    platform,
    config.ignoreFingerprintPaths,
  );

  // Patches directory beside bun.lock, because a patch can change native code.
  const lockRoot = findLockfileRoot(root);
  const patchesDir = join(lockRoot, 'patches');
  sources['patches'] = hashDirectoryFiles(patchesDir);

  // NitroUI core native packages + discovered bare Nitro modules.
  const nativePkgs = discoverNativePackages(root, appJson);
  for (const key of Array.from(nativePkgs.keys()).sort()) {
    sources[key] = hashPackageNativeTree(nativePkgs.get(key)!, platform);
  }

  // Optional user extraFingerprintPaths.
  if (config.extraFingerprintPaths && config.extraFingerprintPaths.length > 0) {
    const extraFiles = new Set<string>();
    for (const pattern of config.extraFingerprintPaths) {
      const glob = new Bun.Glob(pattern);
      for (const match of glob.scanSync({ cwd: root })) {
        if (!matchesAnyGlob(match, config.ignoreFingerprintPaths)) {
          extraFiles.add(toPosix(match));
        }
      }
    }
    const extraDigest = createHash('sha256');
    for (const rel of Array.from(extraFiles).sort()) {
      const abs = join(root, rel);
      if (existsSync(abs) && statSync(abs).isFile()) {
        extraDigest.update(rel).update('\0').update(sha256(readFileSync(abs))).update('\0');
      }
    }
    sources['extra-sources'] = extraDigest.digest('hex');
  }

  // Single standalone release bundle yields embedded vector assets (hashed into fingerprint)
  // AND OTA-deliverable bitmap images & fonts (uploaded alongside the `.hbc` when `keepBundle` is true).
  const scratchDir = mkdtempSync(join(tmpdir(), 'nitro-ota-fp-'));
  let assetsHash: string;
  let bundleBytes: Uint8Array | undefined;
  let otaAssets: ExtractedOtaAsset[] | undefined;
  let sourceMap: Uint8Array | undefined;
  try {
    const outputFile = join(scratchDir, 'main.hbc');
    const assetsDir = join(scratchDir, 'assets');
    const runner = options.bundleRunner ?? defaultBundleRunner;
    const split = await runner({ root, platform, outputFile, assetsDir });
    // An update can't run on a store build with another React or NitroUI inside.
    if (split) sources['static-framework'] = split.frameworkId;
    const partitioned = partitionBundleAssets(assetsDir, platform);
    assetsHash = partitioned.embeddedAssetsHash;
    if (options.keepBundle) {
      if (!existsSync(outputFile)) {
        throw new Error(`Bundler did not produce output bundle at ${outputFile}`);
      }
      bundleBytes = new Uint8Array(readFileSync(outputFile));
      otaAssets = partitioned.otaAssets;
      if (split) sourceMap = new Uint8Array(readFileSync(split.sourceMapFile));
    }
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }

  sources['embedded-assets'] = assetsHash;

  const finalDigest = createHash('sha256');
  finalDigest.update('hanzio-nitro-ota-fp-v1\0');
  for (const key of Object.keys(sources).sort()) {
    finalDigest.update(key).update('\0').update(sources[key]!).update('\0');
  }

  return {
    fingerprint: finalDigest.digest('hex'),
    sources,
    assetsHash,
    ...(bundleBytes ? { bundleBytes } : {}),
    ...(sourceMap ? { sourceMap } : {}),
    ...(otaAssets && otaAssets.length > 0 ? { otaAssets } : {}),
  };
}

interface PrebuiltAssetMeta {
  kind: 'image' | 'font';
  name: string;
  scale?: number;
  sha256: string;
  size: number;
  contentType: string;
}

/**
 * Save a compiled bundle, its OTA bitmap/font assets, and its fingerprint for `publish --prebuilt`.
 * Building runs the code of a pull request, so it happens in a job without secrets, and the job
 * that signs only reads files.
 */
export function writePrebuilt(dir: string, platform: OtaPlatform, built: FingerprintResult): void {
  if (!built.bundleBytes) throw new Error('writePrebuilt: compute the fingerprint with keepBundle');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${platform}.hbc`), built.bundleBytes);
  const assetsMeta: PrebuiltAssetMeta[] = [];
  if (built.otaAssets && built.otaAssets.length > 0) {
    const assetsOutDir = join(dir, 'assets');
    mkdirSync(assetsOutDir, { recursive: true });
    for (const asset of built.otaAssets) {
      writeFileSync(join(assetsOutDir, asset.sha256), asset.bytes);
      assetsMeta.push({
        kind: asset.kind,
        name: asset.name,
        ...(asset.scale !== undefined ? { scale: asset.scale } : {}),
        sha256: asset.sha256,
        size: asset.size,
        contentType: asset.contentType,
      });
    }
  }
  writeFileSync(
    join(dir, `${platform}.json`),
    `${JSON.stringify({ fingerprint: built.fingerprint, ...(assetsMeta.length > 0 ? { assets: assetsMeta } : {}) })}\n`,
  );
}

export function readPrebuilt(
  dir: string,
  platform: OtaPlatform,
): { fingerprint: string; bundleBytes: Uint8Array; otaAssets: ExtractedOtaAsset[] } {
  const file = join(dir, `${platform}.json`);
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
    fingerprint?: unknown;
    assets?: unknown;
  };
  const { fingerprint } = parsed;
  // It becomes part of a storage key, and pull request code wrote this file.
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint)) {
    throw new Error(`Invalid fingerprint in ${file}`);
  }
  const otaAssets: ExtractedOtaAsset[] = [];
  if (Array.isArray(parsed.assets)) {
    for (const raw of parsed.assets) {
      if (!raw || typeof raw !== 'object') {
        throw new Error(`Invalid prebuilt asset entry in ${file}`);
      }
      const entry = raw as Partial<PrebuiltAssetMeta>;
      if (
        (entry.kind !== 'image' && entry.kind !== 'font') ||
        typeof entry.name !== 'string' ||
        entry.name.length === 0 ||
        typeof entry.sha256 !== 'string' ||
        !/^[0-9a-f]{64}$/.test(entry.sha256) ||
        typeof entry.contentType !== 'string'
      ) {
        throw new Error(`Invalid prebuilt asset metadata in ${file}`);
      }
      const assetPath = join(dir, 'assets', entry.sha256);
      const bytes = new Uint8Array(readFileSync(assetPath));
      if (sha256(bytes) !== entry.sha256) {
        throw new Error(`Prebuilt asset SHA-256 mismatch for ${entry.name} (${entry.sha256})`);
      }
      otaAssets.push({
        kind: entry.kind,
        name: entry.name,
        ...(entry.scale !== undefined ? { scale: entry.scale } : {}),
        sha256: entry.sha256,
        size: bytes.byteLength,
        contentType: entry.contentType,
        bytes,
      });
    }
  }
  return {
    fingerprint,
    bundleBytes: new Uint8Array(readFileSync(join(dir, `${platform}.hbc`))),
    otaAssets,
  };
}

/** Return sorted list of source IDs whose hashes differ between `baseSources` and `headSources`. */
export function diffFingerprintSources(
  baseSources: Record<string, string>,
  headSources: Record<string, string>,
): string[] {
  const allKeys = new Set([...Object.keys(baseSources), ...Object.keys(headSources)]);
  const changed: string[] = [];
  for (const key of Array.from(allKeys).sort()) {
    if (baseSources[key] !== headSources[key]) {
      changed.push(key);
    }
  }
  return changed;
}
