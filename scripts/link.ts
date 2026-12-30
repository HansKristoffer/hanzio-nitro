// Self-contained so unlink still works if the source checkout moves or disappears.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, sep } from 'node:path';
import type { Plugin } from 'rolldown';

interface State {
  checkout: string;
  packages: string[];
}

const scope = '@hanskristoffer';
const valid = /^nitro-[a-z0-9-]+$/;
const local = (root: string) => join(root, '.hanzio-local');
const installed = (root: string, name: string) => join(root, 'node_modules', scope, name);
const backup = (root: string, name: string) => join(local(root), 'node_modules', name);
const source = (state: State, name: string) => join(state.checkout, 'packages', name);
const present = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

function load(root: string): State {
  const state: State = read(join(local(root), 'state.json'));
  if (!state.packages.every((name) => valid.test(name))) throw new Error('Invalid Hanzio state');
  return state;
}

function linked(root: string, state: State, name: string) {
  const path = installed(root, name);
  return present(path)?.isSymbolicLink() && readlinkSync(path) === source(state, name);
}

export function status(root: string) {
  const state = load(root);
  for (const name of state.packages) {
    const path = source(state, name);
    const ok = linked(root, state, name) && existsSync(join(path, 'package.json'));
    console.log(`${ok ? 'linked' : 'broken'} ${scope}/${name} → ${path}`);
    if (!ok) process.exitCode = 1;
  }
}

// Rolldown follows the symlinks for Fast Refresh. Resolve peer imports (including
// JSX runtimes and renderer subpaths) from the app so hooks share its runtime.
export function peers(root: string): Plugin {
  const state = load(root);
  const dirs = state.packages.map((name) => source(state, name) + sep);
  return {
    name: 'hanzio-local-peers',
    resolveId: {
      filter: { id: /^(react|nitro-core|nitro-mmkv|nitro-ui-[\w-]+|@nucss\/nitro-ui)(\/|$)/ },
      async handler(id, importer, options) {
        if (!importer || !dirs.some((dir) => importer.startsWith(dir))) return null;
        const resolveFrom = (manifest: string) =>
          this.resolve(id, manifest, { ...options, skipSelf: true });
        let match = await resolveFrom(join(root, 'package.json'));
        // Bun's isolated linker keeps nitro-core next to the app's renderer.
        // Follow that copy instead of loading a second runtime from Hanzio.
        if (!match && (id === 'nitro-core' || id.startsWith('nitro-core/'))) {
          const renderer = join(root, 'node_modules/nitro-ui-renderer/package.json');
          if (existsSync(renderer)) match = await resolveFrom(realpathSync(renderer));
        }
        if (!match) this.error(`Missing Hanzio peer ${id} in ${root}`);
        return match;
      },
    },
  };
}

async function prepare(root: string) {
  const child = Bun.spawn([process.execPath, 'run', 'nitro-ui', 'prepare'], {
    cwd: root,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if ((await child.exited) !== 0) throw new Error('nitro-ui prepare failed');
  console.log('Restart the dev server and rebuild the native app.');
}

export async function link(root: string) {
  const checkout = realpathSync(join(import.meta.dir, '..'));
  if (existsSync(local(root))) {
    const state = load(root);
    if (state.checkout !== checkout || !state.packages.every((name) => linked(root, state, name))) {
      throw new Error('Run hanzio:unlink before changing the local checkout or repairing links.');
    }
    copyFileSync(import.meta.path, join(local(root), 'link.ts'));
    status(root);
    return prepare(root);
  }
  const manifest = read(join(root, 'package.json'));
  const packages = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
    .filter((id) => id.startsWith(scope + '/') && valid.test(id.slice(scope.length + 1)))
    .map((id) => id.slice(scope.length + 1));
  if (!packages.length) throw new Error('No Hanzio packages found in the app.');
  const state = { checkout, packages };
  for (const name of packages) {
    for (const path of [installed(root, name), source(state, name)]) {
      if (read(join(path, 'package.json')).name !== `${scope}/${name}`) {
        throw new Error(`Unexpected package in ${path}`);
      }
    }
  }

  mkdirSync(local(root));
  mkdirSync(join(local(root), 'node_modules'));
  writeFileSync(join(local(root), 'state.json'), JSON.stringify(state));
  copyFileSync(import.meta.path, join(local(root), 'link.ts'));
  try {
    for (const name of packages) {
      renameSync(installed(root, name), backup(root, name));
      symlinkSync(source(state, name), installed(root, name), 'dir');
    }
    await prepare(root);
    status(root);
  } catch (error) {
    await unlink(root);
    throw error;
  }
}

export async function unlink(root: string) {
  const state = load(root);
  for (const name of state.packages) {
    const dest = installed(root, name);
    if (!present(backup(root, name))) {
      // A partial link may not have reached this package yet.
      if (linked(root, state, name)) throw new Error(`Missing backup for ${dest}`);
      continue;
    }
    if (present(dest) && !linked(root, state, name)) {
      throw new Error(`Refusing to overwrite ${dest}. Move it aside, then retry unlink.`);
    }
  }
  mkdirSync(join(root, 'node_modules', scope), { recursive: true });
  for (const name of state.packages) {
    if (!present(backup(root, name))) continue;
    const dest = installed(root, name);
    if (linked(root, state, name)) unlinkSync(dest);
    renameSync(backup(root, name), dest);
  }
  rmdirSync(join(local(root), 'node_modules'));
  unlinkSync(join(local(root), 'state.json'));
  unlinkSync(join(local(root), 'link.ts'));
  rmdirSync(local(root));
  console.log('Restored installed Hanzio packages.');
  await prepare(root);
}
