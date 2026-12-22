import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keygenCommand } from '../src/cli/commands';

test('keygen keeps the private key in its file and never replaces one', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'nitro-ota-keygen-'));
  try {
    const result = keygenCommand({ keyId: 'k1', outDir });
    const privateKey = readFileSync(result.privateKeyPath, 'utf8');
    expect(privateKey).toContain('PRIVATE KEY');
    expect(JSON.stringify(result)).not.toContain('PRIVATE KEY');
    expect(statSync(result.privateKeyPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(result.publicKeyPath, 'utf8').trim()).toBe(result.publicKeyBase64);

    expect(() => keygenCommand({ keyId: 'k1', outDir })).toThrow(/already exists/);
    expect(readFileSync(result.privateKeyPath, 'utf8')).toBe(privateKey);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
