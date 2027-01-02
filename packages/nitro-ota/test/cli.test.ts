import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash, createHmac } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  decideCommand,
  fingerprintCommand,
  inspectCommand,
  prReportCommand,
  pruneCommand,
  publishCommand,
  reserveMajorCommand,
  rollbackCommand,
  stampCommand,
  syncPolicyCommand,
  type CommandRuntime,
} from '../src/cli/commands';
import { bundleKey, devIndexKey, majorsKey, policyKey, readOtaConfig, trackKey } from '../src/cli/config';
import { normalizeNativeFileContent, type BundleRunner } from '../src/cli/fingerprint';
import { SigV4S3Client } from '../src/cli/r2';
import { generateKeyPair, sha256Hex, verifyEnvelope } from '../src/core/crypto';
import { selectOtaAction } from '../src/core/selection';
import type { OtaDevIndexPayload, OtaPolicyPayload, OtaSignedEnvelope, OtaTrackPayload } from '../src/core/types';

interface FakeS3Object {
  body: Uint8Array;
  etag: string;
  contentType: string;
  contentEncoding?: string;
  cacheControl: string;
}

function verifySigV4Request(
  req: Request,
  url: URL,
  bodyBytes: Uint8Array,
  expectedAccessKey: string,
  secretAccessKey: string,
): boolean {
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('AWS4-HMAC-SHA256 ')) return false;
  const match = auth.match(
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/,
  );
  if (!match) return false;
  const [, accessKey, dateStamp, region, signedHeadersRaw, providedSig] = match;
  if (accessKey !== expectedAccessKey) return false;
  const amzDate = req.headers.get('x-amz-date') ?? '';
  const payloadHash = createHash('sha256').update(bodyBytes).digest('hex');
  if (req.headers.get('x-amz-content-sha256') !== payloadHash) return false;

  const signedHeaderList = signedHeadersRaw!.split(';');
  const canonicalHeaders = signedHeaderList
    .map((h) => {
      const val = h === 'host' ? url.host : (req.headers.get(h) ?? '');
      return `${h}:${val.trim()}\n`;
    })
    .join('');

  const canonicalQuery = url.search.startsWith('?') ? url.search.slice(1) : '';
  const canonicalRequest = [
    req.method,
    url.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeadersRaw!,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');

  const hmac = (key: string | Uint8Array, data: string) =>
    new Uint8Array(createHmac('sha256', key).update(data).digest());
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp!);
  const kRegion = hmac(kDate, region!);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const expectedSig = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  return expectedSig === providedSig;
}

function startFakeS3Server(accessKey = 'test-access', secretKey = 'test-secret') {
  const store = new Map<string, FakeS3Object>();
  let failNextPutWith412Key: string | null = null;
  let on412Injected: (() => void) | null = null;
  let listPageSize = 1000;

  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const parts = url.pathname.replace(/^\/+/, '').split('/');
      const _bucket = parts[0];
      const key = parts.slice(1).map(decodeURIComponent).join('/');
      const bodyBytes = req.method === 'PUT' ? new Uint8Array(await req.arrayBuffer()) : new Uint8Array(0);

      // Cryptographically verify SigV4 HMAC-SHA256 signature on every request.
      if (!verifySigV4Request(req, url, bodyBytes, accessKey, secretKey)) {
        return new Response('Invalid SigV4 signature', { status: 403 });
      }

      // ListObjectsV2 with optional pagination
      if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
        const prefix = url.searchParams.get('prefix') ?? '';
        const token = Number.parseInt(url.searchParams.get('continuation-token') ?? '0', 10) || 0;
        const matching = Array.from(store.keys())
          .filter((k) => k.startsWith(prefix))
          .sort();
        const slice = matching.slice(token, token + listPageSize);
        const nextIndex = token + slice.length;
        const truncated = nextIndex < matching.length;
        const contents = slice.map((k) => `<Contents><Key>${k}</Key><LastModified>2025-01-02T03:04:05.000Z</LastModified></Contents>`).join('');
        const nextXml = truncated ? `<NextContinuationToken>${nextIndex}</NextContinuationToken>` : '';
        const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>${truncated}</IsTruncated>${nextXml}${contents}</ListBucketResult>`;
        return new Response(xml, { headers: { 'content-type': 'application/xml' } });
      }

      if (req.method === 'HEAD') {
        const obj = store.get(key);
        if (!obj) return new Response(null, { status: 404 });
        return new Response(null, {
          status: 200,
          headers: {
            etag: obj.etag,
            'content-length': String(obj.body.byteLength),
            'last-modified': 'Thu, 02 Jan 2025 03:04:05 GMT',
          },
        });
      }

      if (req.method === 'GET') {
        const obj = store.get(key);
        if (!obj) return new Response('Not Found', { status: 404 });
        return new Response(obj.body, {
          status: 200,
          headers: {
            etag: obj.etag,
            'content-type': obj.contentType,
            'cache-control': obj.cacheControl,
          },
        });
      }

      if (req.method === 'PUT') {
        const existing = store.get(key);
        const ifMatch = req.headers.get('if-match');
        const ifNoneMatch = req.headers.get('if-none-match');
        if (failNextPutWith412Key === key) {
          failNextPutWith412Key = null;
          const hook = on412Injected;
          on412Injected = null;
          hook?.();
          return new Response('Injected 412', { status: 412 });
        }
        if (ifMatch && (!existing || existing.etag !== ifMatch)) {
          return new Response('Precondition Failed', { status: 412 });
        }
        if (ifNoneMatch === '*' && existing) {
          return new Response('Precondition Failed', { status: 412 });
        }
        const etag = `"${createHash('md5').update(bodyBytes).digest('hex')}"`;
        store.set(key, {
          body: bodyBytes,
          etag,
          contentType: req.headers.get('content-type') ?? 'application/octet-stream',
          contentEncoding: req.headers.get('content-encoding') ?? undefined,
          cacheControl: req.headers.get('cache-control') ?? '',
        });
        return new Response(null, { status: 200, headers: { etag } });
      }

      if (req.method === 'DELETE') {
        store.delete(key);
        return new Response(null, { status: 204 });
      }

      return new Response('Unsupported', { status: 405 });
    },
  });

  return {
    server,
    store,
    endpoint: `http://127.0.0.1:${server.port}`,
    inject412Once(key: string, sideEffect?: () => void) {
      failNextPutWith412Key = key;
      on412Injected = sideEffect ?? null;
    },
    setListPageSize(size: number) {
      listPageSize = size;
    },
    close() {
      server.stop(true);
    },
  };
}

function git(cwd: string, args: string[]): string {
  const proc = Bun.spawnSync(['git', ...args], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${proc.stderr.toString()}`);
  }
  return proc.stdout.toString('utf8').trim();
}

describe('nitro-ota CLI & SigV4 R2 integration lifecycle', () => {
  const fakeS3 = startFakeS3Server();
  const workDir = mkdtempSync(join(tmpdir(), 'nitro-ota-cli-test-'));
  const prodKey1 = generateKeyPair('k1');
  const prodKey2 = generateKeyPair('k2');
  const previewKey = generateKeyPair('preview-1');
  let clockSec = 1_760_000_000;

  const storage = new SigV4S3Client({
    endpoint: fakeS3.endpoint,
    bucket: 'ota-test',
    accessKeyId: 'test-access',
    secretAccessKey: 'test-secret',
    region: 'auto',
  });

  const stubBundleRunner: BundleRunner = async ({ root, outputFile, assetsDir }) => {
    const jsSrc = readFileSync(join(root, 'src/index.ts'), 'utf8');
    const assetSrc = readFileSync(join(root, 'assets/logo.txt'), 'utf8');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, 'logo.txt'), assetSrc);
    writeFileSync(outputFile, `HBC:${jsSrc}`);
    return { frameworkId: 'framework' };
  };

  function makeRuntime(extraEnv: Record<string, string> = {}): CommandRuntime {
    return {
      storage,
      bundleRunner: stubBundleRunner,
      patchMaker: (_from, to) => to,
      now: () => new Date(++clockSec * 1000),
      env: {
        OTA_SIGNING_PRIVATE_KEY_K1: prodKey1.privateKeyPem,
        OTA_SIGNING_PRIVATE_KEY_K2: prodKey2.privateKeyPem,
        OTA_PREVIEW_SIGNING_PRIVATE_KEY: previewKey.privateKeyPem,
        ...extraEnv,
      },
    };
  }

  function writeOtaJson(overrides: Record<string, unknown> = {}) {
    const config = {
      app: 'lasauna',
      baseUrl: 'https://ota.example.com',
      productionChannel: 'production',
      channel: 'production',
      initialMajor: 2,
      nativeEpoch: 1,
      publicKeys: {
        [prodKey1.keyId]: prodKey1.publicKeyBase64,
        [prodKey2.keyId]: prodKey2.publicKeyBase64,
      },
      signingKeyIds: [prodKey1.keyId],
      previewPublicKeys: {
        [previewKey.keyId]: previewKey.publicKeyBase64,
      },
      previewSigningKeyIds: [previewKey.keyId],
      policy: {
        ios: { minMajor: 2, storeUrl: 'https://apps.apple.com/app/id111' },
        android: { minMajor: 2, storeUrl: 'https://play.google.com/store/apps/details?id=dk.lasauna' },
      },
      ...overrides,
    };
    writeFileSync(join(workDir, 'ota.json'), `${JSON.stringify(config, null, 2)}\n`);
  }

  beforeAll(() => {
    mkdirSync(join(workDir, 'src'), { recursive: true });
    mkdirSync(join(workDir, 'assets'), { recursive: true });
    mkdirSync(join(workDir, 'ios/NitroUI'), { recursive: true });
    mkdirSync(join(workDir, 'ios/NitroUI.xcodeproj'), { recursive: true });
    mkdirSync(join(workDir, 'android/app/src/main/assets'), { recursive: true });

    writeFileSync(join(workDir, 'package.json'), JSON.stringify({ name: 'mini-app', version: '0.1.0' }, null, 2));
    writeFileSync(join(workDir, 'app.json'), JSON.stringify({ name: 'MiniApp' }, null, 2));
    writeFileSync(join(workDir, 'src/index.ts'), 'export const version = "2.0-initial";\n');
    writeFileSync(join(workDir, 'assets/logo.txt'), 'logo-v1\n');
    writeFileSync(join(workDir, 'ios/NitroUI/AppDelegate.swift'), 'class AppDelegate {}\n');
    writeFileSync(
      join(workDir, 'ios/NitroUI.xcodeproj/project.pbxproj'),
      'MARKETING_VERSION = 2.0;\nCURRENT_PROJECT_VERSION = 1;\n',
    );
    writeFileSync(
      join(workDir, 'android/app/build.gradle.kts'),
      'versionCode = 1\nversionName = "2.0"\n',
    );
    writeOtaJson();

    git(workDir, ['init', '-b', 'main']);
    git(workDir, ['add', '-A']);
    git(workDir, ['commit', '-m', 'chore: initial 2.0 native build']);
  });

  afterAll(() => {
    fakeS3.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  test('full Major/Minor lifecycle, stamp idempotency, hotfix fast-forward, PR preview key isolation, rotation & prune', async () => {
    const rt = makeRuntime();

    // 1. Fingerprint is idempotent across stamp and build-number / version-string edits.
    const fpBefore = await fingerprintCommand({ root: workDir, platform: 'ios' }, rt);
    const reserve1 = await reserveMajorCommand({ root: workDir, platform: 'ios' }, rt);
    expect(reserve1.major).toBe(2);
    expect(reserve1.storeVersion).toBe('2.0');
    expect(reserve1.created).toBe(true);

    // Idempotent second call returns the same major without incrementing.
    const reserve1Again = await reserveMajorCommand({ root: workDir, platform: 'ios' }, rt);
    expect(reserve1Again.major).toBe(2);
    expect(reserve1Again.created).toBe(false);

    // Stamp refuses --allow-dev-menu on productionChannel.
    await expect(
      stampCommand({ root: workDir, platform: 'ios', major: 2, channel: 'production', allowDevMenu: true }, rt),
    ).rejects.toThrow(/productionChannel/i);

    // Stamp staging with --allow-dev-menu embeds previewPublicKeys; prod omits previewPublicKeys.
    const prodStamp = await stampCommand({ root: workDir, platform: 'ios', major: 2, channel: 'production' }, rt);
    expect(prodStamp.stamped.allowDevMenu).toBe(false);
    expect(prodStamp.stamped.previewPublicKeys).toBeUndefined();
    expect(prodStamp.stamped.includedRelease).toBeUndefined();

    const stagingStamp = await stampCommand(
      { root: workDir, platform: 'ios', major: 2, channel: 'staging', allowDevMenu: true },
      rt,
    );
    expect(stagingStamp.stamped.allowDevMenu).toBe(true);
    expect(stagingStamp.stamped.previewPublicKeys?.[previewKey.keyId]).toBe(previewKey.publicKeyBase64);

    // Bumping CURRENT_PROJECT_VERSION & MARKETING_VERSION + stamped hanzio-ota.json keeps fingerprint identical.
    writeFileSync(
      join(workDir, 'ios/NitroUI.xcodeproj/project.pbxproj'),
      'MARKETING_VERSION = 99.0;\nCURRENT_PROJECT_VERSION = 42;\n',
    );
    const fpAfter = await fingerprintCommand({ root: workDir, platform: 'ios' }, rt);
    expect(fpAfter.fingerprint).toBe(fpBefore.fingerprint);

    // 2. Sync policy (minMajor: 2) and publish 2.1 + deduplication + 2.2 (with injected 412 retry).
    const policy = await syncPolicyCommand({ root: workDir, platform: 'ios' }, rt);
    expect(policy.minMajor).toBe(2);

    writeFileSync(join(workDir, 'src/index.ts'), 'export const version = "2.1-fix";\n');
    git(workDir, ['add', 'src/index.ts']);
    git(workDir, ['commit', '-m', 'fix: 2.1']);
    const sha21 = git(workDir, ['rev-parse', 'HEAD']);

    const pub21 = await publishCommand({ root: workDir, platform: 'ios', message: '2.1 fix' }, rt);
    expect(pub21.release.version).toBe('2.1');
    expect(pub21.deduplicated).toBe(false);

    // The bundle is stored compressed. Its size and sha256 describe what a phone unpacks.
    const stored = fakeS3.store.get(bundleKey('lasauna', 'ios', 'production', pub21.release.sha256))!;
    expect(stored.contentEncoding).toBe('gzip');
    const unpacked = gunzipSync(stored.body);
    expect(sha256Hex(unpacked)).toBe(pub21.release.sha256);
    expect(unpacked.byteLength).toBe(pub21.release.size);

    // Re-running publish on identical commit & bundle deduplicates cleanly.
    const pub21Dup = await publishCommand({ root: workDir, platform: 'ios' }, rt);
    expect(pub21Dup.deduplicated).toBe(true);
    expect(pub21Dup.release.version).toBe('2.1');

    // Inject a 412 conflict on track write and verify optimistic retry succeeds.
    writeFileSync(join(workDir, 'src/index.ts'), 'export const version = "2.2-fix";\n');
    git(workDir, ['add', 'src/index.ts']);
    git(workDir, ['commit', '-m', 'fix: 2.2']);
    fakeS3.inject412Once(trackKey('lasauna', 'ios', 'production', fpBefore.fingerprint));
    const pub22 = await publishCommand({ root: workDir, platform: 'ios', message: '2.2 fix' }, rt);
    expect(pub22.release.version).toBe('2.2');

    // 3. Branch off stale 2.1 while 2.2 is live -> pr-report blocks with behind-live-ota & publish refuses.
    git(workDir, ['checkout', '-b', 'hotfix/stale-2.1', sha21]);
    writeFileSync(join(workDir, 'src/index.ts'), 'export const version = "stale-branch";\n');
    git(workDir, ['add', 'src/index.ts']);
    git(workDir, ['commit', '-m', 'fix: stale hotfix']);

    const staleReport = await prReportCommand({ root: workDir, platforms: ['ios'], otaOnly: true }, rt);
    expect(staleReport.outcome).toBe('fail');
    expect(staleReport.platforms[0]?.status).toBe('blocked');
    expect(staleReport.platforms[0]?.blockReason).toBe('behind-live-ota');
    expect(staleReport.markdown).toContain('<!-- nitro-ota-status -->');

    await expect(publishCommand({ root: workDir, platform: 'ios', otaOnly: true }, rt)).rejects.toThrow(
      /does not contain live OTA 2\.2/i,
    );

    // 4. Rollback 2.2 -> 2.1; now stale branch off 2.1 IS allowed and gets monotonic 2.3 (never reuses 2.2).
    const rolled = await rollbackCommand({ root: workDir, platform: 'ios' }, rt);
    expect(rolled.activeVersion).toBe('2.1');
    const pub23 = await publishCommand({ root: workDir, platform: 'ios', otaOnly: true }, rt);
    expect(pub23.release.version).toBe('2.3');

    // 5. PR preview on isolated pr-102 channel uses preview signing key and names 2.pr-102.1.
    const prPub = await publishCommand(
      {
        root: workDir,
        platform: 'ios',
        channel: 'pr-102',
        preview: true,
        allowDiverged: true,
        message: 'PR #102',
      },
      rt,
    );
    expect(prPub.release.version).toBe('2.pr-102.1');

    const rawPrTrack = fakeS3.store.get(trackKey('lasauna', 'ios', 'pr-102', fpBefore.fingerprint));
    expect(rawPrTrack).toBeDefined();
    const prEnv = JSON.parse(new TextDecoder().decode(rawPrTrack!.body)) as OtaSignedEnvelope;
    // Production public keys MUST reject the preview-signed track!
    expect(() =>
      verifyEnvelope<OtaTrackPayload>(prEnv, {
        expectedKind: 'track',
        trustedPublicKeys: { [prodKey1.keyId]: prodKey1.publicKeyBase64 },
      }),
    ).toThrow(/signature verification failed/i);
    // Preview public keys MUST accept it!
    const verifiedPr = verifyEnvelope<OtaTrackPayload>(prEnv, {
      expectedKind: 'track',
      trustedPublicKeys: { [previewKey.keyId]: previewKey.publicKeyBase64 },
      expectedChannel: 'pr-102',
      expectedMajor: 2,
    });
    expect(verifiedPr.releases[0]?.version).toBe('2.pr-102.1');

    // dev-index.json lists both production and pr-102 tracks.
    const devIdxRaw = fakeS3.store.get(devIndexKey('lasauna', 'ios'));
    expect(devIdxRaw).toBeDefined();
    const devIdx = verifyEnvelope<OtaDevIndexPayload>(
      JSON.parse(new TextDecoder().decode(devIdxRaw!.body)),
      {
        expectedKind: 'dev-index',
        trustedPublicKeys: {
          [prodKey1.keyId]: prodKey1.publicKeyBase64,
          [previewKey.keyId]: previewKey.publicKeyBase64,
        },
      },
    );
    expect(devIdx.tracks.some((t) => t.channel === 'pr-102')).toBe(true);

    // Prune deletes pr-102 channel cleanly.
    const prunedPr = await pruneCommand(
      { root: workDir, platform: 'ios', channel: 'pr-102', deleteChannel: true, preview: true },
      rt,
    );
    expect(prunedPr.deletedKeys.length).toBeGreaterThanOrEqual(2);
    expect(fakeS3.store.has(trackKey('lasauna', 'ios', 'pr-102', fpBefore.fingerprint))).toBe(false);

    // 6. Native change on main -> pr-report identifies exact changed native input, reserve-major allocates 3.0.
    git(workDir, ['checkout', 'main']);
    writeFileSync(join(workDir, 'ios/NitroUI/AppDelegate.swift'), 'class AppDelegate { let v = 3 }\n');
    git(workDir, ['add', 'ios/NitroUI/AppDelegate.swift']);
    git(workDir, ['commit', '-m', 'feat(ios): native module v3']);

    // On --ota-only, native change is blocked.
    const hotfixNativeBlock = await decideCommand({ root: workDir, platform: 'ios', otaOnly: true }, rt);
    expect(hotfixNativeBlock.status).toBe('blocked');
    expect(hotfixNativeBlock.blockReason).toBe('native-on-ota-only');
    expect(hotfixNativeBlock.changedNativeInputs).toContain('native-project:ios');

    // On main, pr-report reports Major 3.0 with exact changed inputs.
    const majorReport = await prReportCommand({ root: workDir, platforms: ['ios'] }, rt);
    expect(majorReport.outcome).toBe('pass');
    expect(majorReport.platforms[0]?.status).toBe('major');
    expect(majorReport.platforms[0]?.nextVersion).toBe('3.0');
    expect(majorReport.platforms[0]?.changedNativeInputs).toContain('native-project:ios');

    const reserve3 = await reserveMajorCommand({ root: workDir, platform: 'ios' }, rt);
    expect(reserve3.major).toBe(3);

    // 7. Reverting native change on main (back to Major 2's fp while Major 3 is latest) is blocked outside --ota-only.
    writeFileSync(join(workDir, 'ios/NitroUI/AppDelegate.swift'), 'class AppDelegate {}\n');
    git(workDir, ['add', 'ios/NitroUI/AppDelegate.swift']);
    git(workDir, ['commit', '-m', 'revert: native v3']);
    const reverted = await decideCommand({ root: workDir, platform: 'ios' }, rt);
    expect(reverted.status).toBe('blocked');
    expect(reverted.blockReason).toBe('reverted-to-older-major');

    // 8. Bumping nativeEpoch: 2 cleanly cuts Major 4.0 + test key rotation [k1, k2] + minMajor: 3 sunset + prune!
    writeOtaJson({
      nativeEpoch: 2,
      signingKeyIds: [prodKey1.keyId, prodKey2.keyId],
      policy: {
        ios: { minMajor: 3, storeUrl: 'https://apps.apple.com/app/id111' },
        android: { minMajor: 3 },
      },
    });
    git(workDir, ['add', 'ota.json']);
    git(workDir, ['commit', '-m', 'chore: bump nativeEpoch and rotate keys']);

    const epochDecision = await decideCommand({ root: workDir, platform: 'ios' }, rt);
    expect(epochDecision.status).toBe('major');
    expect(epochDecision.nextVersion).toBe('4.0');

    // Dual-signed policy verifies against BOTH old-only and new-only keys.
    await syncPolicyCommand({ root: workDir, platform: 'ios' }, rt);
    const rawPol = fakeS3.store.get(policyKey('lasauna', 'ios', 'production'))!;
    const polEnv = JSON.parse(new TextDecoder().decode(rawPol.body)) as OtaSignedEnvelope;
    expect(
      verifyEnvelope<OtaPolicyPayload>(polEnv, {
        expectedKind: 'policy',
        trustedPublicKeys: { [prodKey1.keyId]: prodKey1.publicKeyBase64 },
      }).minMajor,
    ).toBe(3);
    expect(
      verifyEnvelope<OtaPolicyPayload>(polEnv, {
        expectedKind: 'policy',
        trustedPublicKeys: { [prodKey2.keyId]: prodKey2.publicKeyBase64 },
      }).minMajor,
    ).toBe(3);

    // Prune deletes retired Major 2 track & unreferenced bundles.
    const prunedProd = await pruneCommand({ root: workDir, platform: 'ios', channel: 'production' }, rt);
    expect(prunedProd.deletedKeys).toContain(trackKey('lasauna', 'ios', 'production', fpBefore.fingerprint));

    // Inspect returns verified majors & policy.
    const inspected = await inspectCommand({ root: workDir, platform: 'ios' }, rt);
    expect(inspected.majors?.latestMajor).toBe(3);
    expect(inspected.policy?.minMajor).toBe(3);
    expect(existsSync(join(workDir, 'ios/NitroUI/hanzio-ota.json'))).toBe(true);
    expect(fakeS3.store.has(majorsKey('lasauna', 'ios'))).toBe(true);
  });

  test('in-place rollout ramp, concurrent 412 ancestry re-check, mandatory embedded rollback, diverged preview, prune safety, pagination, and fingerprint edges', async () => {
    const rt = makeRuntime();
    const tDir = mkdtempSync(join(tmpdir(), 'nitro-ota-edge-'));
    try {
      // 1. readOtaConfig rejects http:// baseUrl
      writeFileSync(
        join(tDir, 'ota.json'),
        JSON.stringify({
          app: 'edge',
          baseUrl: 'http://insecure.example.com',
          productionChannel: 'production',
          channel: 'production',
          publicKeys: { [prodKey1.keyId]: prodKey1.publicKeyBase64 },
          signingKeyIds: [prodKey1.keyId],
          policy: { ios: {}, android: {} },
        }),
      );
      expect(() => readOtaConfig(tDir)).toThrow(/https:\/\//);

      // 2. normalizeNativeFileContent preserves versionNameSuffix while normalizing versionCode/versionName
      const gradle = 'versionCode = 7\nversionName = "2.0"\nversionNameSuffix = "-beta"\n';
      const normalized = normalizeNativeFileContent('build.gradle.kts', Buffer.from(gradle)).toString('utf8');
      expect(normalized).toContain('versionCode = <normalized>');
      expect(normalized).toContain('versionName = <normalized>');
      expect(normalized).toContain('versionNameSuffix = "-beta"');

      // 3. ListObjectsV2 pagination with small page size returns all keys
      fakeS3.setListPageSize(2);
      const paginated = await storage.listObjects('lasauna/ios/');
      expect(paginated.length).toBeGreaterThan(2);
      expect(paginated[0]?.lastModified).toEqual(new Date('2025-01-02T03:04:05Z'));
      expect((await storage.headObject(paginated[0]!.key))?.lastModified).toEqual(new Date('2025-01-02T03:04:05Z'));
      fakeS3.setListPageSize(1000);

      // 4. Set up isolated repo for rollout ramp, 412 ancestry race, mandatory embedded rollback, diverged preview, prune safety, and Modules/*
      const repo = mkdtempSync(join(tmpdir(), 'nitro-ota-edge-repo-'));
      try {
        git(repo, ['init', '-b', 'main']);
        mkdirSync(join(repo, 'ios/NitroUI'), { recursive: true });
        mkdirSync(join(repo, 'android/app'), { recursive: true });
        mkdirSync(join(repo, 'Modules/LocalFoo'), { recursive: true });
        mkdirSync(join(repo, 'src'), { recursive: true });
        mkdirSync(join(repo, 'assets'), { recursive: true });
        writeFileSync(join(repo, 'assets/logo.txt'), 'logo-v1');
        writeFileSync(join(repo, 'app.json'), JSON.stringify({ name: 'Edge' }));
        writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'edge' }));
        writeFileSync(join(repo, 'ios/NitroUI/PrivacyInfo.xcprivacy'), '<plist>v1</plist>\n');
        writeFileSync(join(repo, 'android/gradle.properties'), 'org.gradle.jvmargs=-Xmx2g\n');
        writeFileSync(join(repo, 'Modules/LocalFoo/nitro.json'), JSON.stringify({ cxxNamespace: ['foo'] }));
        writeFileSync(join(repo, 'Modules/LocalFoo/Foo.swift'), 'struct Foo { let v = 1 }\n');
        writeFileSync(join(repo, 'src/index.ts'), 'export const v = 1;\n');
        writeFileSync(
          join(repo, 'ota.json'),
          JSON.stringify({
            app: 'edgeapp',
            baseUrl: 'https://ota.example.com',
            productionChannel: 'production',
            channel: 'production',
            publicKeys: { [prodKey1.keyId]: prodKey1.publicKeyBase64 },
            signingKeyIds: [prodKey1.keyId],
            previewPublicKeys: { [previewKey.keyId]: previewKey.publicKeyBase64 },
            previewSigningKeyIds: [previewKey.keyId],
            policy: { ios: {}, android: {} },
          }),
        );
        git(repo, ['add', '.']);
        git(repo, ['commit', '-m', 'init']);

        // Default Modules/* and .xcprivacy/.properties affect fingerprint!
        const fpIos1 = await fingerprintCommand({ root: repo, platform: 'ios' }, rt);
        expect(Object.keys(fpIos1.sources)).toContain('module:Modules/LocalFoo');
        const fpAnd1 = await fingerprintCommand({ root: repo, platform: 'android' }, rt);
        writeFileSync(join(repo, 'android/gradle.properties'), 'org.gradle.jvmargs=-Xmx4g\n');
        const fpAnd2 = await fingerprintCommand({ root: repo, platform: 'android' }, rt);
        expect(fpAnd2.fingerprint).not.toBe(fpAnd1.fingerprint);
        writeFileSync(join(repo, 'android/gradle.properties'), 'org.gradle.jvmargs=-Xmx2g\n');

        await reserveMajorCommand({ root: repo, platform: 'ios' }, rt);

        // Publish 1.1 at rollout=10, then ramp rollout=100 + mandatory=true on SAME commit -> updates in place (stays 1.1)!
        const p10 = await publishCommand({ root: repo, platform: 'ios', rollout: 10 }, rt);
        expect(p10.release.version).toBe('1.1');
        expect(p10.release.rollout).toBe(10);
        expect(p10.release.mandatory).toBe(false);

        const p100 = await publishCommand({ root: repo, platform: 'ios', rollout: 100, mandatory: true }, rt);
        expect(p100.deduplicated).toBe(false);
        expect(p100.release.version).toBe('1.1');
        expect(p100.release.rollout).toBe(100);
        expect(p100.release.mandatory).toBe(true);

        // Second diverged publish on pr-200 preview channel succeeds!
        git(repo, ['checkout', '-b', 'pr-a']);
        writeFileSync(join(repo, 'src/index.ts'), 'export const v = "pr-a";\n');
        git(repo, ['add', 'src/index.ts']);
        git(repo, ['commit', '-m', 'pr a']);
        const pr1 = await publishCommand({ root: repo, platform: 'ios', channel: 'pr-200', preview: true }, rt);
        expect(pr1.release.version).toBe('1.pr-200.1');

        git(repo, ['checkout', 'main']);
        git(repo, ['checkout', '-b', 'pr-b']);
        writeFileSync(join(repo, 'src/index.ts'), 'export const v = "pr-b";\n');
        git(repo, ['add', 'src/index.ts']);
        git(repo, ['commit', '-m', 'pr b']);
        const pr2 = await publishCommand({ root: repo, platform: 'ios', channel: 'pr-200', preview: true }, rt);
        expect(pr2.release.version).toBe('1.pr-200.2');

        // Concurrent 412 race: commit A passes pre-check, then commit B (diverged) lands on track before A's PUT -> A's retry MUST reject!
        const shaA = git(repo, ['rev-parse', 'pr-a']);
        const shaB = git(repo, ['rev-parse', 'pr-b']);
        const prodTrackKey = trackKey('edgeapp', 'ios', 'production', fpIos1.fingerprint);
        // Simulate B already landing during A's PUT conflict by overwriting the track on the injected 412.
        const bPubPromise = async () => {
          await publishCommand(
            { root: repo, platform: 'ios', channel: 'production', gitSha: shaB, allowDiverged: true },
            rt,
          );
        };
        await bPubPromise();
        // Now make another commit C on pr-a (ancestor of nothing relative to shaB) and test direct 412 re-check by injecting B on retry.
        // Roll track back to 1.1 first so shaA passes pre-check, then swap in shaB's track when 412 fires!
        const trackWithB = fakeS3.store.get(prodTrackKey)!;
        await rollbackCommand({ root: repo, platform: 'ios', to: '1.1' }, rt);
        fakeS3.inject412Once(prodTrackKey, () => {
          fakeS3.store.set(prodTrackKey, trackWithB);
        });
        await expect(
          publishCommand({ root: repo, platform: 'ios', channel: 'production', gitSha: shaA }, rt),
        ).rejects.toThrow(/does not contain live OTA/i);

        // Mandatory rollback to embedded propagates revertMandatory: true into selectOtaAction!
        const rbEmb = await rollbackCommand(
          { root: repo, platform: 'ios', to: 'embedded', mandatory: true },
          rt,
        );
        expect(rbEmb.track.releases).toEqual([]);
        expect(rbEmb.track.revertMandatory).toBe(true);
        const sel = selectOtaAction({
          disabled: false,
          major: 1,
          activeSha256: p100.release.sha256,
          stagedTargetSha256: null,
          pinnedSha256: null,
          allowDevMenu: false,
          installId: 'dev-1',
          blacklistedSha256s: [],
          policy: null,
          cachedMinMajor: 0,
          cachedStoreUrl: null,
          includedRelease: null,
          track: rbEmb.track,
          offline: false,
          sha256Hex,
        });
        expect(sel).toEqual({ status: 'revert-to-embedded', mandatory: true });

        // Prune rejects --keep-tracks 0 and skips bundle deletion when an unverified track is present.
        await expect(
          pruneCommand({ root: repo, platform: 'ios', channel: 'production', keepTracks: 0 }, rt),
        ).rejects.toThrow(/--keep-tracks/);

        fakeS3.store.set(trackKey('edgeapp', 'ios', 'production', 'deadbeef'.repeat(8)), {
          body: new TextEncoder().encode('{"payload":"e30=","signatures":[]}'),
          etag: '"corrupt"',
          contentType: 'application/json',
          cacheControl: '',
        });
        const bundleCountBefore = Array.from(fakeS3.store.keys()).filter((k) =>
          k.startsWith('edgeapp/ios/production/bundles/'),
        ).length;
        expect(bundleCountBefore).toBeGreaterThan(0);
        await pruneCommand({ root: repo, platform: 'ios', channel: 'production' }, rt);
        const bundleCountAfter = Array.from(fakeS3.store.keys()).filter((k) =>
          k.startsWith('edgeapp/ios/production/bundles/'),
        ).length;
        expect(bundleCountAfter).toBe(bundleCountBefore);
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    } finally {
      rmSync(tDir, { recursive: true, force: true });
    }
  });
});
