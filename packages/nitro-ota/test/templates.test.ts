import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const repoRoot = resolve(root, '../..');
const templates = readdirSync(join(root, 'templates')).map((name) => join(root, 'templates', name));
const reusableWorkflows = readdirSync(join(repoRoot, '.github/workflows'))
  .filter((name) => name.startsWith('ota-') && name.endsWith('.yml'))
  .map((name) => join(repoRoot, '.github/workflows', name));
const allOtaWorkflows = [...templates, ...reusableWorkflows];

interface Workflow {
  jobs: Record<string, { steps: Array<{ run?: string; uses?: string; with?: { ref?: string } }> }>;
}

const readTemplate = (name: string) => readFileSync(join(root, 'templates', name), 'utf8');

describe('workflow templates', () => {
  test('never let bunx download the CLI that holds the signing keys', () => {
    for (const file of [...allOtaWorkflows, join(root, 'README.md')]) {
      const unpinned = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /bunx (?!--no-install)\S*nitro-ota/.test(line));
      expect(unpinned).toEqual([]);
    }
  });

  test('run the CLI from the app folder, the only place a monorepo installs it', () => {
    let checked = 0;
    for (const file of allOtaWorkflows) {
      const workflow = Bun.YAML.parse(readFileSync(file, 'utf8')) as Workflow;
      for (const job of Object.values(workflow.jobs)) {
        for (const step of job.steps) {
          if (!step.run?.includes('bunx')) continue;
          expect(step).toMatchObject({ 'working-directory': '${{ env.APP_DIR }}' });
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  test('keep pull request code away from every secret', () => {
    for (const checkFile of [
      join(root, 'templates/nitro-pr-check.yml'),
      join(repoRoot, '.github/workflows/ota-pr-check.yml'),
    ]) {
      const check = readFileSync(checkFile, 'utf8');
      expect(check).not.toContain('secrets.');
      expect(Bun.YAML.parse(check)).toMatchObject({ permissions: { contents: 'read' } });
    }

    for (const previewFile of [
      join(root, 'templates/nitro-pr-preview.yml'),
      join(repoRoot, '.github/workflows/ota-pr-preview.yml'),
    ]) {
      const preview = Bun.YAML.parse(readFileSync(previewFile, 'utf8')) as Workflow;
      const checkouts = Object.values(preview.jobs)
        .flatMap((job) => job.steps)
        .filter((step) => step.uses?.startsWith('actions/checkout'));
      expect(checkouts).toHaveLength(2);
      for (const step of checkouts) expect(step.with?.ref).toBeUndefined();
    }
  });
});
