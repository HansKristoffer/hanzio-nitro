import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const templates = readdirSync(join(root, 'templates')).map((name) => join(root, 'templates', name));

interface Workflow {
  jobs: Record<string, { steps: Array<{ run?: string; uses?: string; with?: { ref?: string } }> }>;
}

const readTemplate = (name: string) => readFileSync(join(root, 'templates', name), 'utf8');

describe('workflow templates', () => {
  test('never let bunx download the CLI that holds the signing keys', () => {
    for (const file of [...templates, join(root, 'README.md')]) {
      const unpinned = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /bunx (?!--no-install)\S*nitro-ota/.test(line));
      expect(unpinned).toEqual([]);
    }
  });

  test('run the CLI from the app folder, the only place a monorepo installs it', () => {
    let checked = 0;
    for (const file of templates) {
      const workflow = Bun.YAML.parse(readFileSync(file, 'utf8')) as Workflow;
      for (const job of Object.values(workflow.jobs)) {
        for (const step of job.steps) {
          if (!step.run?.includes('bunx')) continue;
          expect(step).toMatchObject({ 'working-directory': '${{ env.APP_DIR }}' });
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  test('keep pull request code away from every secret', () => {
    // This one builds the pull request.
    const check = readTemplate('nitro-pr-check.yml');
    expect(check).not.toContain('secrets.');
    expect(Bun.YAML.parse(check)).toMatchObject({ permissions: { contents: 'read' } });

    // This one has the secrets, so it may only check out merged code, which is the default.
    const preview = Bun.YAML.parse(readTemplate('nitro-pr-preview.yml')) as Workflow;
    const checkouts = Object.values(preview.jobs)
      .flatMap((job) => job.steps)
      .filter((step) => step.uses?.startsWith('actions/checkout'));
    expect(checkouts).toHaveLength(2);
    for (const step of checkouts) expect(step.with?.ref).toBeUndefined();
  });
});
