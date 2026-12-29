// Consumer entry point. Copy this file to scripts/ in a NitroUI app.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const cached = resolve(root, '.hanzio-local/link.ts');

// NitroUI loads this file as a bundler plugin, including on clean CI installs.
export default async function hanzio() {
  if (!existsSync(cached)) return [];
  return (await import(cached)).peers(root);
}

if (import.meta.main) {
  const [command, checkout] = process.argv.slice(2);
  if (command === 'link') {
    if (!checkout) throw new Error('Usage: bun run hanzio:link <path-to-hanzio-nitro>');
    const source = resolve(checkout, 'scripts/link.ts');
    if (!existsSync(source)) throw new Error(`Missing Hanzio tooling at ${source}`);
    await (await import(source)).link(root);
  } else if (command === 'status' || command === 'unlink') {
    if (existsSync(cached)) await (await import(cached))[command](root);
    else console.log('Hanzio uses installed packages. No local links.');
  } else {
    throw new Error('Expected link, status or unlink.');
  }
}
