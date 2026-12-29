import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '../playground');
const cli = resolve(root, 'node_modules/nitro-ui-cli/src');
const [command = 'start', ...args] = process.argv.slice(2);
const id = 'com.hanzio.playground';

const setup = command === 'prepare' || command === 'start';
if ((setup || command === 'android') && !existsSync(resolve(root, 'android'))) {
  const { initializeAndroid } = await import(resolve(cli, 'initializeAndroid.ts'));
  await initializeAndroid({ root, applicationId: id, name: 'HanzioPlayground' });
}
if ((setup || command === 'ios') && !existsSync(resolve(root, 'ios'))) {
  const { initializeIOS } = await import(resolve(cli, 'initializeIOS.ts'));
  await initializeIOS({ root, bundleIdentifier: id, displayName: 'Hanzio Playground' });
}

// Let developers choose a connected phone or running simulator on interactive builds.
const targetFlags = ['--device', '--list-devices', '--build-only', '--help'];
if (
  (command === 'ios' || command === 'android') &&
  !args.some((arg) => targetFlags.includes(arg.split('=')[0]))
) {
  args.push('--list-devices');
}

const child = Bun.spawn([process.execPath, resolve(cli, 'cli.ts'), command, ...args], {
  cwd: root,
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => child.kill(signal));
}
process.exit(await child.exited);
