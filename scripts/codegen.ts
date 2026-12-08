import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const packagesDir = join(root, 'packages');
const nitrogenBin = join(root, 'node_modules', '.bin', 'nitrogen');

const nativePackages = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join(packagesDir, entry.name))
  .filter((pkgDir) => existsSync(join(pkgDir, 'nitro.json')))
  .sort();

if (nativePackages.length === 0) {
  console.log('No Nitro native packages found.');
  process.exit(0);
}

for (const pkgDir of nativePackages) {
  const rel = pkgDir.slice(root.length + 1);
  console.log(`\n==> nitrogen (${rel})`);
  const proc = Bun.spawn([nitrogenBin], {
    cwd: pkgDir,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    console.error(`nitrogen failed in ${rel} (exit ${exitCode})`);
    process.exit(exitCode);
  }
}

console.log(`\nGenerated Nitrogen bindings for ${nativePackages.length} native packages.`);
