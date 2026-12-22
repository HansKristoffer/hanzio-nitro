import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  prReportCommand,
  publishCommand,
  renderPrReportMarkdown,
  reserveMajorCommand,
} from '../src/cli/commands';
import type { OtaStorage } from '../src/cli/r2';
import { generateKeyPair } from '../src/core/crypto';

const baseUrl = 'https://ota.example.com';
const production = generateKeyPair('k1');
const preview = generateKeyPair('preview-1');

function memoryBucket(): OtaStorage & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    getObject: async (key) => {
      const body = objects.get(key);
      return body ? { body, etag: null, contentType: null } : null;
    },
    headObject: async (key) => (objects.has(key) ? { etag: null, contentLength: 0 } : null),
    putObject: async (key, body) => {
      objects.set(key, typeof body === 'string' ? new TextEncoder().encode(body) : body);
      return { etag: null };
    },
    deleteObject: async (key) => void objects.delete(key),
    listObjects: async (prefix) => [...objects.keys()].filter((key) => key.startsWith(prefix)),
  };
}

describe('a pull request preview', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitro-ota-preview-'));
  const app = join(dir, 'app');
  const resultDir = join(dir, 'result');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const git = (...args: string[]) => {
    const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
    const proc = Bun.spawnSync(['git', ...identity, ...args], { cwd: app });
    expect(proc.exitCode).toBe(0);
    return proc.stdout.toString().trim();
  };
  const commit = (source: string) => {
    writeFileSync(join(app, 'index.ts'), source);
    git('add', '-A');
    git('commit', '-m', source);
    return git('rev-parse', 'HEAD');
  };
  const bundleRunner = async ({ root, outputFile }: { root: string; outputFile: string }) => {
    writeFileSync(outputFile, `HBC:${readFileSync(join(root, 'index.ts'), 'utf8')}`);
  };

  test('is built without any secret and signed without running its code', async () => {
    mkdirSync(app, { recursive: true });
    writeFileSync(
      join(app, 'ota.json'),
      JSON.stringify({
        app: 'demo',
        baseUrl,
        publicKeys: { k1: production.publicKeyBase64 },
        previewPublicKeys: { 'preview-1': preview.publicKeyBase64 },
      }),
    );
    git('init', '-b', 'main');
    commit('released');

    const bucket = memoryBucket();
    const releaseEnv = { OTA_SIGNING_PRIVATE_KEY: production.privateKeyPem };
    await reserveMajorCommand({ root: app, platform: 'ios' }, { storage: bucket, bundleRunner, env: releaseEnv });

    // The check job: pull request code, no credentials, only the public files.
    const gitSha = commit('from the pull request');
    const publicFiles = spyOn(globalThis, 'fetch').mockImplementation((async (url: string) => {
      const body = bucket.objects.get(url.slice(baseUrl.length + 1));
      return body ? new Response(Buffer.from(body)) : new Response('', { status: 404 });
    }) as unknown as typeof fetch);
    try {
      const report = await prReportCommand(
        { root: app, platforms: ['ios'], previewChannel: 'pr-7', outDir: resultDir },
        { bundleRunner, env: {} },
      );
      expect(report.platforms[0]).toMatchObject({ status: 'minor', previewChannel: 'pr-7' });
    } finally {
      publicFiles.mockRestore();
    }

    // The preview job: secrets, but nothing from the pull request is built or run.
    const trusted = {
      storage: bucket,
      env: { OTA_PREVIEW_SIGNING_PRIVATE_KEY: preview.privateKeyPem },
      bundleRunner: async () => {
        throw new Error('the preview job must not build');
      },
    };
    const options = { root: app, platform: 'ios', channel: 'pr-7', prebuilt: resultDir, gitSha } as const;
    const { release } = await publishCommand({ ...options, preview: true }, trusted);

    const bundle = 'HBC:from the pull request';
    expect(release).toMatchObject({
      version: '1.pr-7.1',
      gitSha,
      sha256: createHash('sha256').update(bundle).digest('hex'),
    });
    expect([...bucket.objects.values()].map((body) => Buffer.from(body).toString())).toContain(bundle);

    await expect(publishCommand(options, trusted)).rejects.toThrow(/--prebuilt needs --preview/);
    writeFileSync(join(resultDir, 'ios.json'), JSON.stringify({ fingerprint: '../../majors' }));
    await expect(publishCommand({ ...options, preview: true }, trusted)).rejects.toThrow(/Invalid fingerprint/);
  }, 60_000);

  test('a command that writes still needs credentials', async () => {
    const env = { OTA_SIGNING_PRIVATE_KEY: production.privateKeyPem };
    await expect(publishCommand({ root: app, platform: 'ios' }, { bundleRunner, env })).rejects.toThrow(
      /Missing S3\/R2 credentials/,
    );
  });
});

test('a multi-line build error stays inside its row of the PR report', () => {
  const explanation = 'Failed to bundle:\n  error: "a" | "b"\n';
  const markdown = renderPrReportMarkdown([{ platform: 'ios', status: 'failed', explanation }], 'fail');
  expect(markdown.split('\n').at(-1)).toBe(
    '| ios | 🔴 Failed | — | Failed to bundle:<br>error: "a" \\| "b" |',
  );
});
