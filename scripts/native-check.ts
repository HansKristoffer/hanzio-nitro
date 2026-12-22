/**
 * Compiles every native package inside a real NitroUI app, the way a consumer builds them.
 *
 *   bun scripts/native-check.ts android   needs JDK 17 and the Android SDK
 *   bun scripts/native-check.ts ios       needs a Mac with Xcode 27
 *
 * The native projects are generated from the NitroUI CLI pinned in native-check/package.json
 * and thrown away, so only the app's own few files are committed.
 */
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const app = resolve(import.meta.dir, '../native-check');
const cli = join(app, 'node_modules/nitro-ui-cli/src');
const platform = process.argv[2];

async function run(command: string[], cwd = app): Promise<void> {
  console.log(`\n==> ${command.join(' ')}`);
  const exitCode = await Bun.spawn(command, { cwd, stdout: 'inherit', stderr: 'inherit' }).exited;
  if (exitCode !== 0) process.exit(exitCode);
}

if (platform !== 'android' && platform !== 'ios') {
  console.error('Usage: bun scripts/native-check.ts android|ios');
  process.exit(1);
}

await run([process.execPath, 'install', '--frozen-lockfile']);
rmSync(join(app, 'android'), { recursive: true, force: true });
rmSync(join(app, 'ios'), { recursive: true, force: true });

if (platform === 'android') {
  const { initializeAndroid } = await import(join(cli, 'initializeAndroid.ts'));
  await initializeAndroid({ root: app, applicationId: 'com.hanzio.nativecheck', name: 'HanzioNativeCheck' });
  await run([process.execPath, join(cli, 'cli.ts'), 'prepare']);
  await run(['./gradlew', ':runtime:compileDebugKotlin', '--console=plain'], join(app, 'android'));
} else {
  const { initializeIOS } = await import(join(cli, 'initializeIOS.ts'));
  await initializeIOS({ root: app, bundleIdentifier: 'com.hanzio.nativecheck', displayName: 'HanzioNativeCheck' });
  await run([process.execPath, join(cli, 'cli.ts'), 'prepare']);
  await run([
    'xcodebuild',
    '-project', 'ios/NitroUI.xcodeproj',
    '-scheme', 'NitroUI',
    '-configuration', 'Debug',
    '-destination', 'generic/platform=iOS Simulator',
    '-IDEBuildingContinueBuildingAfterErrors=YES',
    '-quiet',
    'ARCHS=arm64',
    'CODE_SIGNING_ALLOWED=NO',
    'build',
  ]);
}
