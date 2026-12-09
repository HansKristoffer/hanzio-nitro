import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPair, sha256Hex, signEnvelope } from '../src/core/crypto';
import { computeRolloutBucketFromSha256Hex } from '../src/core/selection';
import type {
  OtaDevIndexPayload,
  OtaMajorsPayload,
  OtaPolicyPayload,
  OtaTrackPayload,
} from '../src/core/types';

// Run once to regenerate packages/nitro-ota/test/vectors.json for TS, Swift, and Kotlin parity tests.
const prodKey1 = generateKeyPair('k1');
const prodKey2 = generateKeyPair('k2');
const previewKey1 = generateKeyPair('preview-1');
const untrustedKey = generateKeyPair('rogue');

const fp1 = sha256Hex('fixture-native-fp-1');
const bundleSha1 = sha256Hex('bundle-bytes-1.1');
const bundleSha2 = sha256Hex('bundle-bytes-1.2');
const previewSha1 = sha256Hex('bundle-bytes-1.pr-102.1');

const policyPayload: OtaPolicyPayload = {
  schema: 1,
  kind: 'policy',
  app: 'demo',
  channel: 'production',
  platform: 'ios',
  revision: 1700000100,
  minMajor: 2,
  storeUrl: 'https://apps.apple.com/app/id123456',
};

const trackPayload: OtaTrackPayload = {
  schema: 1,
  kind: 'track',
  app: 'demo',
  channel: 'production',
  platform: 'ios',
  fingerprint: fp1,
  major: 1,
  lastMinor: 2,
  revision: 1700000200,
  releases: [
    {
      version: '1.2',
      major: 1,
      minor: 2,
      gitSha: '2222222222222222222222222222222222222222',
      sha256: bundleSha2,
      size: 2048,
      url: `https://ota.example.com/demo/ios/production/bundles/${bundleSha2}.hbc`,
      rollout: 100,
      mandatory: false,
      message: 'fix checkout banner',
      publishedAt: '2026-12-09T00:00:00Z',
    },
    {
      version: '1.1',
      major: 1,
      minor: 1,
      gitSha: '1111111111111111111111111111111111111111',
      sha256: bundleSha1,
      size: 1024,
      url: `https://ota.example.com/demo/ios/production/bundles/${bundleSha1}.hbc`,
      rollout: 100,
      mandatory: false,
      publishedAt: '2026-12-08T00:00:00Z',
    },
  ],
};

const previewTrackPayload: OtaTrackPayload = {
  schema: 1,
  kind: 'track',
  app: 'demo',
  channel: 'pr-102',
  platform: 'ios',
  fingerprint: fp1,
  major: 1,
  lastMinor: 1,
  revision: 1700000300,
  releases: [
    {
      version: '1.pr-102.1',
      major: 1,
      minor: 1,
      gitSha: '3333333333333333333333333333333333333333',
      sha256: previewSha1,
      size: 1536,
      url: `https://ota.example.com/demo/ios/pr-102/bundles/${previewSha1}.hbc`,
      rollout: 100,
      mandatory: false,
      message: 'PR #102 preview',
      publishedAt: '2026-12-09T01:00:00Z',
    },
  ],
};

const majorsPayload: OtaMajorsPayload = {
  schema: 1,
  kind: 'majors',
  app: 'demo',
  platform: 'ios',
  revision: 1700000050,
  latestMajor: 2,
  byFingerprint: {
    [fp1]: {
      major: 1,
      fingerprint: fp1,
      nativeGitSha: '0000000000000000000000000000000000000001',
      reservedAt: '2026-12-01T00:00:00Z',
      fingerprintSources: { 'pkg:nitro-ui-runtime': 'aaa', 'ios:AppDelegate.swift': 'bbb' },
    },
  },
};

const devIndexPayload: OtaDevIndexPayload = {
  schema: 1,
  kind: 'dev-index',
  app: 'demo',
  platform: 'ios',
  revision: 1700000400,
  tracks: [
    {
      channel: 'production',
      fingerprint: fp1,
      major: 1,
      releases: [{ version: '1.2', sha256: bundleSha2, minor: 2, publishedAt: '2026-12-09T00:00:00Z' }],
    },
    {
      channel: 'pr-102',
      fingerprint: fp1,
      major: 1,
      releases: [{ version: '1.pr-102.1', sha256: previewSha1, minor: 1, publishedAt: '2026-12-09T01:00:00Z' }],
    },
  ],
};

const validPolicySingle = signEnvelope(policyPayload, [
  { keyId: prodKey1.keyId, privateKey: prodKey1.privateKeyPem },
]);

const validTrackRotated = signEnvelope(trackPayload, [
  { keyId: prodKey1.keyId, privateKey: prodKey1.privateKeyPem },
  { keyId: prodKey2.keyId, privateKey: prodKey2.privateKeyPem },
]);

const validPreviewTrack = signEnvelope(previewTrackPayload, [
  { keyId: previewKey1.keyId, privateKey: previewKey1.privateKeyPem },
]);

const validMajors = signEnvelope(majorsPayload, [
  { keyId: prodKey1.keyId, privateKey: prodKey1.privateKeyPem },
]);

const validDevIndex = signEnvelope(devIndexPayload, [
  { keyId: prodKey1.keyId, privateKey: prodKey1.privateKeyPem },
]);

const tamperedBytes = Buffer.from(
  JSON.stringify({ ...policyPayload, minMajor: 99 }),
  'utf8',
).toString('base64');
const tamperedPolicy = {
  payload: tamperedBytes,
  signatures: validPolicySingle.signatures,
};

const unknownKeyPolicy = signEnvelope(policyPayload, [
  { keyId: untrustedKey.keyId, privateKey: untrustedKey.privateKeyPem },
]);

const rolloutInputs = [
  { installId: 'device-001', sha256: bundleSha1 },
  { installId: 'device-002', sha256: bundleSha1 },
  { installId: 'device-003', sha256: bundleSha2 },
  { installId: '00000000-0000-4000-8000-000000000001', sha256: bundleSha2 },
].map((entry) => {
  const digest = sha256Hex(`${entry.installId}:${entry.sha256}`);
  return {
    ...entry,
    sha256Hex: digest,
    bucket: computeRolloutBucketFromSha256Hex(digest),
  };
});

const vectors = {
  schema: 1,
  app: 'demo',
  platform: 'ios',
  fingerprint: fp1,
  publicKeys: {
    [prodKey1.keyId]: prodKey1.publicKeyBase64,
    [prodKey2.keyId]: prodKey2.publicKeyBase64,
  },
  publicKeysOldOnly: {
    [prodKey1.keyId]: prodKey1.publicKeyBase64,
  },
  publicKeysNewOnly: {
    [prodKey2.keyId]: prodKey2.publicKeyBase64,
  },
  previewPublicKeys: {
    [previewKey1.keyId]: previewKey1.publicKeyBase64,
  },
  envelopes: {
    validPolicySingle,
    validTrackRotated,
    validPreviewTrack,
    validMajors,
    validDevIndex,
    tamperedPolicy,
    unknownKeyPolicy,
  },
  expected: {
    policyRevision: policyPayload.revision,
    policyMinMajor: policyPayload.minMajor,
    trackRevision: trackPayload.revision,
    trackMajor: trackPayload.major,
    previewRevision: previewTrackPayload.revision,
    bundleSha1,
    bundleSha2,
    previewSha1,
  },
  rolloutVectors: rolloutInputs,
};

const outPath = join(import.meta.dir, 'vectors.json');
writeFileSync(outPath, `${JSON.stringify(vectors, null, 2)}\n`, 'utf8');
console.log(`Wrote ${outPath}`);
