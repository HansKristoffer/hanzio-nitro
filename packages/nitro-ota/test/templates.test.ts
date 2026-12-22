import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const templates = readdirSync(join(root, 'templates')).map((name) => join(root, 'templates', name));

interface Workflow {
  jobs: Record<string, { steps: Array<{ name?: string; run?: string; 'working-directory'?: string }> }>;
}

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
});
