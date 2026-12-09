import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { assertValidPayloadShape } from './selection';
import type {
  OtaEnvelopeKind,
  OtaPayload,
  OtaPlatform,
  OtaSignature,
  OtaSignedEnvelope,
} from './types';

export interface GeneratedKeyPair {
  keyId: string;
  /** Base64-encoded SPKI DER ECDSA P-256 public key (embed in ota.json). */
  publicKeyBase64: string;
  /** PKCS#8 PEM ECDSA P-256 private key (store in CI secrets only). */
  privateKeyPem: string;
}

export interface SigningKeyEntry {
  keyId: string;
  /** PKCS#8 PEM or base64-encoded PKCS#8 DER ECDSA P-256 private key. */
  privateKey: string;
}

/** Generate an ECDSA P-256 (`prime256v1`) keypair compatible with iOS CryptoKit and Android API 26+ java.security. */
export function generateKeyPair(keyId = 'k1'): GeneratedKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });

  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const pkcs8Pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  return {
    keyId,
    publicKeyBase64: Buffer.from(spkiDer).toString('base64'),
    privateKeyPem: pkcs8Pem,
  };
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function loadPrivateKey(input: string): KeyObject {
  const trimmed = input.trim();
  if (trimmed.includes('-----BEGIN')) {
    return createPrivateKey({ key: trimmed, format: 'pem' });
  }
  const der = Buffer.from(trimmed, 'base64');
  return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

function loadPublicKeyFromSpkiBase64(base64SpkiDer: string): KeyObject {
  const der = Buffer.from(base64SpkiDer.trim(), 'base64');
  return createPublicKey({ key: der, format: 'der', type: 'spki' });
}

/**
 * Sign an OTA payload with one or more ECDSA P-256 keys.
 * Signatures are computed over the exact decoded raw UTF-8 JSON bytes of `payload`.
 */
export function signEnvelope<T extends OtaPayload>(
  payload: T,
  signingKeys: readonly SigningKeyEntry[],
): OtaSignedEnvelope {
  if (signingKeys.length === 0) {
    throw new Error('At least one signing key is required to sign an OTA envelope');
  }

  const rawBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const signatures: OtaSignature[] = signingKeys.map((entry) => {
    const keyObj = loadPrivateKey(entry.privateKey);
    const derSig = sign('sha256', rawBytes, { key: keyObj, dsaEncoding: 'der' });
    return {
      keyId: entry.keyId,
      signature: derSig.toString('base64'),
    };
  });

  return {
    payload: rawBytes.toString('base64'),
    signatures,
  };
}

export interface VerifyEnvelopeOptions {
  expectedKind: OtaEnvelopeKind;
  trustedPublicKeys: Record<string, string>;
  expectedApp?: string;
  expectedPlatform?: OtaPlatform;
  expectedChannel?: string;
  expectedFingerprint?: string;
  expectedMajor?: number;
  minRevision?: number;
}

/**
 * Cryptographically verify an `OtaSignedEnvelope` and return its decoded payload.
 * Rejects tampered payloads, unknown keyIds, wrong kind/app/platform/channel/fingerprint/major,
 * and anti-downgrade revision regressions.
 */
export function verifyEnvelope<T extends OtaPayload>(
  envelope: OtaSignedEnvelope,
  options: VerifyEnvelopeOptions,
): T {
  if (!envelope || typeof envelope.payload !== 'string' || !Array.isArray(envelope.signatures)) {
    throw new Error('Malformed OTA signed envelope');
  }
  if (envelope.signatures.length === 0) {
    throw new Error('OTA envelope has no signatures');
  }

  const rawBytes = Buffer.from(envelope.payload, 'base64');
  if (rawBytes.length === 0) {
    throw new Error('OTA envelope payload is empty');
  }

  let verified = false;
  for (const sig of envelope.signatures) {
    if (!sig || typeof sig.keyId !== 'string' || typeof sig.signature !== 'string') {
      continue;
    }
    const pubBase64 = options.trustedPublicKeys[sig.keyId];
    if (!pubBase64) continue;

    try {
      const pubKey = loadPublicKeyFromSpkiBase64(pubBase64);
      const derSig = Buffer.from(sig.signature, 'base64');
      if (verify('sha256', rawBytes, { key: pubKey, dsaEncoding: 'der' }, derSig)) {
        verified = true;
        break;
      }
    } catch {
      // Try remaining signatures during key rotation.
    }
  }

  if (!verified) {
    throw new Error('OTA envelope signature verification failed against trusted public keys');
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(rawBytes.toString('utf8'));
  } catch (err) {
    throw new Error(`OTA payload is not valid JSON: ${String(err)}`);
  }

  const obj = assertValidPayloadShape(decoded, options.expectedKind);

  if (options.expectedApp !== undefined && obj.app !== options.expectedApp) {
    throw new Error(`OTA payload app mismatch: expected "${options.expectedApp}", got "${String(obj.app)}"`);
  }
  if (options.expectedPlatform !== undefined && obj.platform !== options.expectedPlatform) {
    throw new Error(
      `OTA payload platform mismatch: expected "${options.expectedPlatform}", got "${String(obj.platform)}"`,
    );
  }
  if (options.expectedChannel !== undefined && obj.channel !== options.expectedChannel) {
    throw new Error(
      `OTA payload channel mismatch: expected "${options.expectedChannel}", got "${String(obj.channel)}"`,
    );
  }
  if (options.expectedFingerprint !== undefined && obj.fingerprint !== options.expectedFingerprint) {
    throw new Error(
      `OTA payload fingerprint mismatch: expected "${options.expectedFingerprint}", got "${String(obj.fingerprint)}"`,
    );
  }
  if (options.expectedMajor !== undefined && obj.major !== options.expectedMajor) {
    throw new Error(
      `OTA payload major mismatch: expected ${options.expectedMajor}, got ${String(obj.major)}`,
    );
  }
  if (options.minRevision !== undefined && (obj.revision as number) < options.minRevision) {
    throw new Error(
      `OTA payload revision regression: ${String(obj.revision)} < ${options.minRevision}`,
    );
  }

  return obj as unknown as T;
}
