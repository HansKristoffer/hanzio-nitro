import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPair, sha256Hex, signEnvelope, verifyEnvelope } from '../src/core/crypto';
import {
  computeRolloutBucketFromSha256Hex,
  formatReleaseVersion,
  isReleaseEligibleForRollout,
  nextRevision,
  releaseId,
  selectOtaAction,
  type SelectionInput,
} from '../src/core/selection';
import {
  OTA_EMBEDDED_TARGET,
  type OtaDevIndexPayload,
  type OtaMajorsPayload,
  type OtaPolicyPayload,
  type OtaRelease,
  type OtaTrackPayload,
} from '../src/core/types';

const vectors = JSON.parse(readFileSync(join(import.meta.dir, 'vectors.json'), 'utf8'));

describe('ECDSA P-256 multi-signature envelope verification', () => {
  test('verifies single-key policy envelope', () => {
    const payload = verifyEnvelope<OtaPolicyPayload>(vectors.envelopes.validPolicySingle, {
      expectedKind: 'policy',
      trustedPublicKeys: vectors.publicKeysOldOnly,
      expectedApp: 'demo',
      expectedPlatform: 'ios',
      expectedChannel: 'production',
      minRevision: 1,
    });
    expect(payload.revision).toBe(vectors.expected.policyRevision);
    expect(payload.minMajor).toBe(2);
  });

  test('verifies rotated dual-key track envelope against BOTH old-only and new-only embedded key sets', () => {
    const oldClient = verifyEnvelope<OtaTrackPayload>(vectors.envelopes.validTrackRotated, {
      expectedKind: 'track',
      trustedPublicKeys: vectors.publicKeysOldOnly,
      expectedApp: 'demo',
      expectedPlatform: 'ios',
      expectedChannel: 'production',
      expectedFingerprint: vectors.fingerprint,
      expectedMajor: 1,
    });
    const newClient = verifyEnvelope<OtaTrackPayload>(vectors.envelopes.validTrackRotated, {
      expectedKind: 'track',
      trustedPublicKeys: vectors.publicKeysNewOnly,
      expectedApp: 'demo',
      expectedPlatform: 'ios',
      expectedChannel: 'production',
      expectedFingerprint: vectors.fingerprint,
      expectedMajor: 1,
    });
    expect(oldClient.releases[0]?.version).toBe('1.2');
    expect(newClient.releases[0]?.sha256).toBe(vectors.expected.bundleSha2);
  });

  test('enforces preview-key separation: preview track fails against prod keys, succeeds against preview keys', () => {
    expect(() =>
      verifyEnvelope<OtaTrackPayload>(vectors.envelopes.validPreviewTrack, {
        expectedKind: 'track',
        trustedPublicKeys: vectors.publicKeys,
        expectedChannel: 'pr-102',
      }),
    ).toThrow(/signature verification failed/i);

    const verified = verifyEnvelope<OtaTrackPayload>(vectors.envelopes.validPreviewTrack, {
      expectedKind: 'track',
      trustedPublicKeys: vectors.previewPublicKeys,
      expectedApp: 'demo',
      expectedPlatform: 'ios',
      expectedChannel: 'pr-102',
      expectedFingerprint: vectors.fingerprint,
      expectedMajor: 1,
    });
    expect(verified.releases[0]?.version).toBe('1.pr-102.1');
  });

  test('verifies majors and dev-index kinds and rejects cross-kind substitution', () => {
    const majors = verifyEnvelope<OtaMajorsPayload>(vectors.envelopes.validMajors, {
      expectedKind: 'majors',
      trustedPublicKeys: vectors.publicKeys,
      expectedApp: 'demo',
      expectedPlatform: 'ios',
    });
    expect(majors.latestMajor).toBe(2);

    const devIndex = verifyEnvelope<OtaDevIndexPayload>(vectors.envelopes.validDevIndex, {
      expectedKind: 'dev-index',
      trustedPublicKeys: vectors.publicKeys,
      expectedApp: 'demo',
      expectedPlatform: 'ios',
    });
    expect(devIndex.tracks).toHaveLength(2);

    // Substituting a validly signed track envelope where policy.json is expected MUST fail.
    expect(() =>
      verifyEnvelope<OtaPolicyPayload>(vectors.envelopes.validTrackRotated, {
        expectedKind: 'policy',
        trustedPublicKeys: vectors.publicKeys,
      }),
    ).toThrow(/kind mismatch/i);
  });

  test('rejects tampered payload, unknown keyId, stale revision, and major/channel/fingerprint mismatch', () => {
    expect(() =>
      verifyEnvelope(vectors.envelopes.tamperedPolicy, {
        expectedKind: 'policy',
        trustedPublicKeys: vectors.publicKeys,
      }),
    ).toThrow(/signature verification failed/i);

    expect(() =>
      verifyEnvelope(vectors.envelopes.unknownKeyPolicy, {
        expectedKind: 'policy',
        trustedPublicKeys: vectors.publicKeys,
      }),
    ).toThrow(/signature verification failed/i);

    expect(() =>
      verifyEnvelope(vectors.envelopes.validPolicySingle, {
        expectedKind: 'policy',
        trustedPublicKeys: vectors.publicKeys,
        minRevision: vectors.expected.policyRevision + 1,
      }),
    ).toThrow(/revision regression/i);

    expect(() =>
      verifyEnvelope(vectors.envelopes.validTrackRotated, {
        expectedKind: 'track',
        trustedPublicKeys: vectors.publicKeys,
        expectedMajor: 2,
      }),
    ).toThrow(/major mismatch/i);

    expect(() =>
      verifyEnvelope(vectors.envelopes.validTrackRotated, {
        expectedKind: 'track',
        trustedPublicKeys: vectors.publicKeys,
        expectedChannel: 'staging',
      }),
    ).toThrow(/channel mismatch/i);
  });

  test('supports round-trip fresh key generation and base64 PKCS8 private keys', () => {
    const kp = generateKeyPair('fresh-1');
    const payload: OtaPolicyPayload = {
      schema: 1,
      kind: 'policy',
      app: 'lasauna',
      channel: 'production',
      platform: 'android',
      revision: nextRevision(undefined, 1_750_000_000),
      minMajor: 1,
    };
    const env = signEnvelope(payload, [{ keyId: kp.keyId, privateKey: kp.privateKeyPem }]);
    const decoded = verifyEnvelope<OtaPolicyPayload>(env, {
      expectedKind: 'policy',
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyBase64 },
      expectedApp: 'lasauna',
      expectedPlatform: 'android',
      expectedChannel: 'production',
    });
    expect(decoded).toEqual(payload);
  });
});

describe('revision, version formatting, rollout bucketing & selection', () => {
  test('nextRevision is strictly monotonic and recovers after recreation via epoch', () => {
    expect(nextRevision(undefined, 1_700_000_000)).toBe(1_700_000_000);
    expect(nextRevision(1_700_000_000, 1_700_000_000)).toBe(1_700_000_001);
    expect(nextRevision(1_800_000_000, 1_700_000_000)).toBe(1_800_000_001);
  });

  test('formatReleaseVersion handles release and PR preview naming', () => {
    expect(formatReleaseVersion(1, 2, 'production', false)).toBe('1.2');
    expect(formatReleaseVersion(2, 1, 'staging', false)).toBe('2.1');
    expect(formatReleaseVersion(1, 1, 'pr-102', true)).toBe('1.pr-102.1');
    expect(formatReleaseVersion(1, 3, 'pr-102', true)).toBe('1.pr-102.3');
  });

  test('rollout bucketing matches vectors and ramps monotonically 0 -> 10 -> 50 -> 100', () => {
    for (const v of vectors.rolloutVectors) {
      const digest = sha256Hex(`${v.installId}:${v.sha256}`);
      expect(digest).toBe(v.sha256Hex);
      expect(computeRolloutBucketFromSha256Hex(digest)).toBe(v.bucket);
    }

    const sampleRelease = { sha256: vectors.expected.bundleSha2 };
    for (let i = 0; i < 200; i++) {
      const id = `install-${i}`;
      const r0 = isReleaseEligibleForRollout(id, { ...sampleRelease, rollout: 0 }, sha256Hex);
      const r10 = isReleaseEligibleForRollout(id, { ...sampleRelease, rollout: 10 }, sha256Hex);
      const r50 = isReleaseEligibleForRollout(id, { ...sampleRelease, rollout: 50 }, sha256Hex);
      const r100 = isReleaseEligibleForRollout(id, { ...sampleRelease, rollout: 100 }, sha256Hex);
      expect(r0).toBe(false);
      expect(r100).toBe(true);
      if (r10) expect(r50).toBe(true);
    }
  });

  test('selectOtaAction handles disabled, minMajor (online & offline), ota-available, blacklist fallback, dev pin, and revert-to-embedded', () => {
    const track = verifyEnvelope<OtaTrackPayload>(vectors.envelopes.validTrackRotated, {
      expectedKind: 'track',
      trustedPublicKeys: vectors.publicKeys,
    });

    const base = {
      disabled: false,
      major: 1,
      activeSha256: null as string | null,
      stagedTargetSha256: null as string | typeof OTA_EMBEDDED_TARGET | null,
      pinnedSha256: null as string | typeof OTA_EMBEDDED_TARGET | null,
      allowDevMenu: false,
      installId: 'device-001',
      blacklistedSha256s: [] as string[],
      policy: { minMajor: 1, storeUrl: 'https://apps.apple.com/app/id123456' },
      cachedMinMajor: 0,
      cachedStoreUrl: null as string | null,
      includedRelease: null,
      track,
      offline: false,
      sha256Hex,
    };

    // Disabled
    expect(selectOtaAction({ ...base, disabled: true })).toEqual({ status: 'disabled' });

    // Store update required (online)
    expect(
      selectOtaAction({
        ...base,
        policy: { minMajor: 2, storeUrl: 'https://apps.apple.com/app/id123456' },
      }),
    ).toEqual({
      status: 'store-update-required',
      minMajor: 2,
      storeUrl: 'https://apps.apple.com/app/id123456',
    });

    // Store update required (offline via cachedMinMajor)
    expect(
      selectOtaAction({
        ...base,
        policy: null,
        track: null,
        offline: true,
        cachedMinMajor: 2,
        cachedStoreUrl: 'https://apps.apple.com/app/id123456',
      }),
    ).toEqual({
      status: 'store-update-required',
      minMajor: 2,
      storeUrl: 'https://apps.apple.com/app/id123456',
    });

    // Normal OTA available
    const avail = selectOtaAction(base);
    expect(avail.status).toBe('ota-available');
    if (avail.status === 'ota-available') {
      expect(avail.release.version).toBe('1.2');
      expect(avail.release.sha256).toBe(vectors.expected.bundleSha2);
      expect(avail.release.alreadyStaged).toBe(false);
    }

    // Blacklisted latest falls back to previous release (1.1)
    const fallback = selectOtaAction({
      ...base,
      blacklistedSha256s: [vectors.expected.bundleSha2],
    });
    expect(fallback.status).toBe('ota-available');
    if (fallback.status === 'ota-available') {
      expect(fallback.release.version).toBe('1.1');
    }

    // Already on latest
    expect(
      selectOtaAction({ ...base, activeSha256: vectors.expected.bundleSha2 }),
    ).toEqual({ status: 'up-to-date' });

    // Revert to embedded when track releases emptied while OTA is active
    expect(
      selectOtaAction({
        ...base,
        activeSha256: vectors.expected.bundleSha2,
        track: { major: 1, releases: [], lastMinor: 2 },
      }),
    ).toEqual({ status: 'revert-to-embedded', mandatory: false });

    // Dev pin selects older 1.1 only when allowDevMenu === true
    const pinnedAllowed = selectOtaAction({
      ...base,
      allowDevMenu: true,
      activeSha256: vectors.expected.bundleSha2,
      pinnedSha256: vectors.expected.bundleSha1,
    });
    expect(pinnedAllowed.status).toBe('ota-available');
    if (pinnedAllowed.status === 'ota-available') {
      expect(pinnedAllowed.release.version).toBe('1.1');
    }

    // Dev pin ignored when allowDevMenu === false
    expect(
      selectOtaAction({
        ...base,
        allowDevMenu: false,
        activeSha256: vectors.expected.bundleSha2,
        pinnedSha256: vectors.expected.bundleSha1,
      }),
    ).toEqual({ status: 'up-to-date' });

    // Dev pin to embedded reverts active OTA
    expect(
      selectOtaAction({
        ...base,
        allowDevMenu: true,
        activeSha256: vectors.expected.bundleSha2,
        pinnedSha256: OTA_EMBEDDED_TARGET,
      }),
    ).toEqual({ status: 'revert-to-embedded', mandatory: false });
  });

  const release = (minor: number, options: Partial<OtaRelease> = {}): OtaRelease => ({
    version: `1.${minor}`,
    major: 1,
    minor,
    gitSha: `git${minor}`,
    sha256: `sha1${minor}`,
    size: 1,
    mandatory: false,
    publishedAt: '',
    ...options,
  });
  const phone: SelectionInput = {
    disabled: false,
    major: 1,
    activeSha256: null,
    includedRelease: null,
    stagedTargetSha256: null,
    pinnedSha256: null,
    allowDevMenu: false,
    installId: 'phone-1',
    blacklistedSha256s: [],
    policy: null,
    cachedMinMajor: 0,
    cachedStoreUrl: null,
    track: null,
    offline: false,
    sha256Hex,
  };
  /** What a phone is told, as "<status> <version>". */
  const tell = (state: Partial<SelectionInput>, releases: OtaRelease[]) => {
    const result = selectOtaAction({ ...phone, ...state, track: { major: 1, releases, lastMinor: 5 } });
    return result.status === 'ota-available' ? `${result.status} ${result.release.version}` : result.status;
  };

  test('lowering a rollout stops new phones, and a phone that has the release keeps it', () => {
    const paused = release(4, { rollout: 0 });
    expect(tell({ activeSha256: 'sha14' }, [paused, release(3)])).toBe('up-to-date');
    expect(tell({ activeSha256: 'sha13' }, [paused, release(3)])).toBe('up-to-date');
    expect(tell({}, [paused, release(3)])).toBe('ota-available 1.3');
    // It still gets the next release, and a rollback still takes it back.
    expect(tell({ activeSha256: 'sha14' }, [release(5), paused, release(3)])).toBe('ota-available 1.5');
    expect(tell({ activeSha256: 'sha14' }, [release(3)])).toBe('ota-available 1.3');
    expect(tell({ activeSha256: 'sha14' }, [])).toBe('revert-to-embedded');
  });

  test('a mandatory update stays mandatory for phones that skip it', () => {
    const fix = release(4, { mandatory: true });
    const reloads = (state: Partial<SelectionInput>, releases = [release(5), fix, release(3)]) => {
      const result = selectOtaAction({ ...phone, ...state, track: { major: 1, releases, lastMinor: 5 } });
      return result.status === 'ota-available' && result.release.mandatory;
    };
    expect(reloads({ activeSha256: 'sha13' })).toBe(true);
    expect(reloads({})).toBe(true);
    // These have it, or never get it.
    expect(reloads({ activeSha256: 'sha14' })).toBe(false);
    expect(reloads({ includedRelease: releaseId(fix) })).toBe(false);
    expect(reloads({ activeSha256: 'sha13', blacklistedSha256s: ['sha14'] })).toBe(false);
    expect(reloads({ activeSha256: 'sha13' }, [release(5), { ...fix, rollout: 0 }, release(3)])).toBe(false);
    // After a rollback, this phone had the older ones before.
    expect(reloads({ activeSha256: 'gone' }, [release(4), { ...release(3), mandatory: true }])).toBe(false);
  });
});
