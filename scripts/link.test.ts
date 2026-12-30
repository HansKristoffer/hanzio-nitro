import { afterEach, expect, test } from 'bun:test';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rolldown } from 'rolldown';
import { peers } from './link';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'hanzio test-'));
  roots.push(root);
  const checkout = join(root, 'shared');
  const app = join(root, 'consumer');
  const installed = join(app, 'node_modules/@hanskristoffer');
  const local = join(checkout, 'packages');
  for (const dir of [app, checkout]) mkdirSync(join(dir, 'scripts'), { recursive: true });
  copyFileSync(join(import.meta.dir, 'hanzio.ts'), join(app, 'scripts/hanzio.ts'));
  copyFileSync(join(import.meta.dir, 'link.ts'), join(checkout, 'scripts/link.ts'));
  for (const name of ['nitro-kit', 'nitro-ui']) {
    for (const dir of [installed, local]) {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(
        join(dir, name, 'package.json'),
        JSON.stringify({ name: '@hanskristoffer/' + name }),
      );
    }
  }
  // Bun's isolated linker uses relative links that must survive a round trip.
  renameSync(join(installed, 'nitro-kit'), join(installed, 'original'));
  symlinkSync('original', join(installed, 'nitro-kit'));
  const manifest = JSON.stringify({
    dependencies: {
      '@hanskristoffer/nitro-kit': '1',
      '@hanskristoffer/nitro-ui': '1',
      react: '19',
    },
    scripts: { 'nitro-ui': 'bun prepare.ts' },
  });
  writeFileSync(join(app, 'package.json'), manifest);
  writeFileSync(join(app, 'bun.lock'), 'locked');
  writeFileSync(
    join(app, 'prepare.ts'),
    `
    if (process.argv[2] !== 'prepare') process.exit(2);
    if (process.env.FAIL_LINK && (await Bun.file('.hanzio-local/state.json').exists())) process.exit(1);
    await Bun.write('prepared', 'yes');
  `,
  );
  function run(action: string, fail = false) {
    const { exitCode, stdout, stderr } = Bun.spawnSync(
      [process.execPath, 'scripts/hanzio.ts', action, checkout],
      { cwd: app, env: { ...process.env, FAIL_LINK: fail ? '1' : '' } },
    );
    return { exitCode, output: stdout.toString() + stderr.toString() };
  }
  function restored() {
    expect(readlinkSync(join(installed, 'nitro-kit'))).toBe('original');
    expect(existsSync(join(installed, 'nitro-ui/package.json'))).toBe(true);
    expect(existsSync(join(app, '.hanzio-local'))).toBe(false);
    expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(manifest);
    expect(readFileSync(join(app, 'bun.lock'), 'utf8')).toBe('locked');
  }
  return { app, checkout, installed, local, run, restored };
}

test('link is repeatable and unlink works even after the checkout moves', () => {
  const { app, checkout, installed, local, run, restored } = fixture();
  expect(run('status').exitCode).toBe(0);
  expect(run('link').exitCode).toBe(0);
  expect(run('link').exitCode).toBe(0);
  expect(readlinkSync(join(installed, 'nitro-ui'))).toBe(join(local, 'nitro-ui'));
  expect(run('status').output).toContain('linked @hanskristoffer/nitro-kit');
  unlinkSync(join(app, 'prepared'));
  renameSync(checkout, checkout + '-moved');
  expect(run('status').exitCode).toBe(1);
  expect(run('unlink').exitCode).toBe(0);
  expect(existsSync(join(app, 'prepared'))).toBe(true);
  expect(run('unlink').exitCode).toBe(0);
  restored();
});

test('missing packages are detected before making any changes', () => {
  const { local, run, restored } = fixture();
  renameSync(join(local, 'nitro-ui'), join(local, 'other'));
  expect(run('link').exitCode).toBe(1);
  restored();
});

test('a failed native prepare restores installed packages and prepares them again', () => {
  const { app, run, restored } = fixture();
  expect(run('link', true).exitCode).toBe(1);
  expect(existsSync(join(app, 'prepared'))).toBe(true);
  restored();
});

test('unlink never overwrites a replacement package', () => {
  const { installed, run, restored } = fixture();
  expect(run('link').exitCode).toBe(0);
  const path = join(installed, 'nitro-ui');
  unlinkSync(path);
  mkdirSync(path);
  expect(run('unlink').output).toContain('Refusing to overwrite');
  expect(existsSync(path)).toBe(true);
  renameSync(path, path + '-saved');
  expect(run('unlink').exitCode).toBe(0);
  restored();
});

test('linked sources share the app React runtime and renderer subpaths', async () => {
  const { app, local, run } = fixture();
  for (const root of [app, join(local, '..')]) {
    for (const id of ['react/index', 'react/jsx-runtime', 'nitro-ui-renderer/hybrids']) {
      const file = join(root, 'node_modules', id + '.js');
      await Bun.write(file, 'export default {}');
    }
  }
  const imports = `
    import react from 'react';
    import jsx from 'react/jsx-runtime';
    import hybrids from 'nitro-ui-renderer/hybrids';
  `;
  await Bun.write(
    join(local, 'nitro-kit/index.js'),
    imports + 'export default [react, jsx, hybrids]',
  );
  const input = join(app, 'app.js');
  await Bun.write(
    input,
    imports + "import kit from '@hanskristoffer/nitro-kit'; console.log(kit, react, jsx, hybrids)",
  );
  expect(run('link').exitCode).toBe(0);
  const bundle = await rolldown({ input, plugins: [peers(app)] });
  try {
    const { output } = await bundle.generate({});
    const ids = output[0].moduleIds;
    expect(ids).toContain(join(local, 'nitro-kit/index.js'));
    expect(ids.filter((id) => id.includes('/node_modules/'))).toHaveLength(3);
    expect(ids.some((id) => id.startsWith(join(local, '../node_modules')))).toBe(false);
  } finally {
    await bundle.close();
  }
});

test('Bun isolated installs share the renderer’s nested nitro-core across linked packages', async () => {
  const { app, local, run } = fixture();
  const isolated = join(app, 'node_modules/.bun/renderer/node_modules');
  const renderer = join(isolated, 'nitro-ui-renderer');
  await Bun.write(join(renderer, 'package.json'), '{}');
  await Bun.write(join(renderer, 'index.js'), "export { default } from 'nitro-core'");
  await Bun.write(join(isolated, 'nitro-core/index.js'), 'export default {}');
  symlinkSync(renderer, join(app, 'node_modules/nitro-ui-renderer'));
  await Bun.write(join(local, 'nitro-kit/index.js'), "export { default } from 'nitro-core'");
  const input = join(app, 'app.js');
  await Bun.write(input, `
    import core from 'nitro-ui-renderer';
    import kit from '@hanskristoffer/nitro-kit';
    console.log(core === kit);
  `);
  expect(run('link').exitCode).toBe(0);
  const cached = join(app, '.hanzio-local/link.ts');
  await Bun.write(cached, '// old plugin');
  expect(run('link').exitCode).toBe(0);
  expect(readFileSync(cached, 'utf8')).toBe(readFileSync(join(import.meta.dir, 'link.ts'), 'utf8'));
  const bundle = await rolldown({ input, plugins: [peers(app)] });
  try {
    const { output } = await bundle.generate({});
    expect(output[0].moduleIds.filter((id) => id.includes('/nitro-core/'))).toEqual([
      join(isolated, 'nitro-core/index.js'),
    ]);
  } finally {
    await bundle.close();
  }
});
