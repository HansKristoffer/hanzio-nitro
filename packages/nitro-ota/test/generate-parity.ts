import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetKey, bundleKey, patchKey } from '../src/cli/config';
import { sha256Hex } from '../src/core/crypto';
import { OTA_EMBEDDED_TARGET, type OtaCheckResult } from '../src/core/types';
import { releaseId, selectOtaAction, type SelectionInput } from '../src/core/selection';

// Writes test/parity.json: what TypeScript decides and NitroUI's patches make, which the Swift and
// Kotlin tests repeat. Run `bun install` in native-check first, then `bun test/generate-parity.ts`.

const sha = (version: string) => sha256Hex(`bundle-${version}`);
const release = (minor: number, rollout?: number) => ({
  version: `1.${minor}`,
  major: 1,
  minor,
  gitSha: String(minor).repeat(40),
  sha256: sha(`1.${minor}`),
  size: 100,
  mandatory: false,
  publishedAt: '2027-01-01T00:00:00Z',
  ...(rollout === undefined ? {} : { rollout }),
});
const track = (...releases: ReturnType<typeof release>[]) => ({
  major: 1,
  lastMinor: releases[0]?.minor ?? 3,
  releases,
});
const all = track(release(3), release(2), release(1));

type Case = Pick<SelectionInput, 'activeSha256' | 'pinnedSha256' | 'allowDevMenu' | 'includedRelease' | 'track'> & {
  blocked: string[];
  minMajor: number;
  installId: string;
};
const base: Case = {
  activeSha256: null,
  pinnedSha256: null,
  allowDevMenu: false,
  includedRelease: null,
  track: all,
  blocked: [],
  minMajor: 0,
  installId: 'device-001',
};
const cases: Record<string, Partial<Case>> = {
  'installs the newest': {},
  'stays on the newest': { activeSha256: sha('1.3') },
  'skips a blocked one': { blocked: [sha('1.3')] },
  'stays when the newer one is blocked': { activeSha256: sha('1.2'), blocked: [sha('1.3')] },
  'goes back after a rollback': { activeSha256: sha('1.3'), track: { ...track(release(2), release(1)), lastMinor: 3 } },
  'goes back to the store build': { activeSha256: sha('1.3'), track: track() },
  'has nothing to go back from': { track: track() },
  'waits for a store update': { minMajor: 2 },
  'ignores a met minMajor': { minMajor: 1 },
  'ignores another major': { track: { ...all, major: 2 } },
  'has no track': { track: null },
  'is not in a 0% rollout': { track: track(release(3, 0), release(2)) },
  'keeps an update after its rollout is lowered': { activeSha256: sha('1.3'), track: track(release(3, 0), release(2)) },
  'store build contains the newest': { includedRelease: releaseId(release(3)) },
  'store build contains an older one': { includedRelease: releaseId(release(2)) },
  'store build beats the update it contains': { activeSha256: sha('1.1'), includedRelease: releaseId(release(3)) },
  'store build stops counting after a rollback': {
    includedRelease: releaseId(release(2)),
    track: { ...track(release(2), release(1)), lastMinor: 3 },
  },
  'pinned': { allowDevMenu: true, pinnedSha256: sha('1.1') },
  'pinned and running': { allowDevMenu: true, pinnedSha256: sha('1.1'), activeSha256: sha('1.1') },
  'pinned to the store build': { allowDevMenu: true, pinnedSha256: OTA_EMBEDDED_TARGET, activeSha256: sha('1.1') },
  'pin that is gone': { allowDevMenu: true, pinnedSha256: sha('9.9') },
  'pin without the developer menu': { pinnedSha256: sha('1.1') },
};
// Both sides of a 50% rollout.
for (let i = 0; i < 12; i += 1) {
  cases[`half rollout on device ${i}`] = { installId: `device-${i}`, track: track(release(3, 50), release(2)) };
}

function toNative(result: OtaCheckResult): string {
  if (result.status === 'ota-available') return result.release.sha256;
  return result.status === 'revert-to-embedded' ? 'revert' : 'none';
}

export const selection = Object.entries(cases).map(([name, overrides]) => {
  const input = { ...base, ...overrides };
  const expected = toNative(
    selectOtaAction({
      disabled: false,
      major: 1,
      stagedTargetSha256: null,
      blacklistedSha256s: input.blocked,
      policy: { minMajor: input.minMajor },
      cachedMinMajor: 0,
      cachedStoreUrl: null,
      offline: false,
      sha256Hex,
      ...input,
    }),
  );
  return { name, major: 1, ...input, expected };
});

const hash = (digit: string) => digit.repeat(64);
const url = (key: string) => `https://ota.example.com/${key}`;
/** A signed list as phones get it, and the files they have to find from it. */
export const files = {
  baseUrl: 'https://ota.example.com/',
  embeddedAssets: ['icon'],
  track: {
    app: 'demo',
    platform: 'ios',
    channel: 'pr-7',
    assets: [
      { kind: 'image', name: 'logo', scale: 2, sha256: hash('a'), size: 10 },
      { kind: 'font', name: 'inter', sha256: hash('b'), size: 20 },
      { kind: 'image', name: 'icon', scale: 1, sha256: hash('e'), size: 5 },
    ],
    releases: [
      {
        version: '1.2',
        sha256: hash('2'),
        size: 200,
        assets: [1, 2, 0],
        patches: [{ fromSha256: hash('1'), sha256: hash('c'), size: 3, data: 'AQID' }, { fromSha256: hash('0'), sha256: hash('d'), size: 30 }],
      },
      { version: '1.1', sha256: hash('1'), size: 100, assets: [0] },
      { version: '1.0', sha256: hash('0'), size: 50 },
    ],
  },
  expected: [
    {
      version: '1.2',
      url: url(bundleKey('demo', 'ios', 'pr-7', hash('2'))),
      assets: [url(assetKey('demo', 'ios', 'pr-7', hash('b'))), url(assetKey('demo', 'ios', 'pr-7', hash('a')))],
      patches: [
        { url: url(patchKey('demo', 'ios', 'pr-7', hash('c'))), data: 'AQID' },
        { url: url(patchKey('demo', 'ios', 'pr-7', hash('d'))) },
      ],
    },
    {
      version: '1.1',
      url: url(bundleKey('demo', 'ios', 'pr-7', hash('1'))),
      assets: [url(assetKey('demo', 'ios', 'pr-7', hash('a')))],
      patches: [],
    },
    { version: '1.0', url: url(bundleKey('demo', 'ios', 'pr-7', hash('0'))), assets: [], patches: [] },
  ],
};

// Repeatable bytes that don't compress to nothing.
const noise = (length: number, seed: number) =>
  Uint8Array.from({ length }, (_, i) => (Math.imul(i + seed, 2654435761) >>> 13) & 0xff);

async function patches() {
  const { createBsdiffPatch } = await import('../../../native-check/node_modules/nitro-ui-bundler/src/bsdiff' as string);
  const old = noise(3000, 1);
  const changed = old.slice();
  for (const at of [0, 7, 1500, 2999]) changed[at] = changed[at]! ^ 0xff;
  const targets = {
    'changed bytes': changed,
    'inserted and removed': Buffer.concat([old.slice(100, 1200), noise(300, 9_999), old.slice(900)]),
    'moved around': Buffer.concat([old.slice(2000), old.slice(0, 1000)]),
    'nothing in common': noise(500, 77_777),
    'the same': old,
  };
  return Object.entries(targets).map(([name, target]) => ({
    name,
    old: Buffer.from(old).toString('base64'),
    target: Buffer.from(target).toString('base64'),
    patch: Buffer.from(createBsdiffPatch(old, target)).toString('base64'),
  }));
}

if (import.meta.main) {
  writeFileSync(join(import.meta.dir, 'parity.json'), `${JSON.stringify({ selection, files, patches: await patches() }, null, 1)}\n`);
}
