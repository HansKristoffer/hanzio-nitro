import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

/**
 * Bundles an app the way NitroUI's own store builds do when `app.json` has `ota.enabled`: React and
 * NitroUI are compiled into the app, and the bundle has only the app's code. Runs in the app's folder,
 * as `bun bundle-split.ts <ios|android> <bundle.hbc> <assets dir> <work dir>`.
 */
const [platform, outputFile, assetsDir, workDir] = process.argv.slice(2);
if (!platform || !outputFile || !assetsDir || !workDir) {
  throw new Error('bundle-split.ts <ios|android> <bundle.hbc> <assets dir> <work dir>');
}

const root = process.cwd();
const cliPackage = createRequire(join(root, 'package.json')).resolve('nitro-ui-cli/package.json');
const { readAppConfig } = await import(join(dirname(cliPackage), 'src/appConfig.ts'));
const { bundleStaticFramework } = await import(createRequire(cliPackage).resolve('nitro-ui-bundler/release'));

const config = await readAppConfig(root);
// NitroUI itself calls this for a store build, so both get the same framework.
const result = await bundleStaticFramework(
  resolve(root, config.entry),
  outputFile,
  join(workDir, 'framework.c'),
  assetsDir,
  platform,
  config.reactCompiler,
  { root, entries: config.bundler.plugins },
  `${outputFile}.map`,
  undefined,
  join(workDir, 'ota'),
);
await Bun.write(join(workDir, 'framework-id'), result.frameworkId);
