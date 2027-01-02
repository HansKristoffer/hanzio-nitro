#!/usr/bin/env bun
import { resolve } from 'node:path';
import {
  boolFlag,
  intFlag,
  listFlag,
  parseCommandLine,
  pathFlag,
  requirePlatform,
  requirePlatforms,
  strFlag,
} from './args';
import {
  decideCommand,
  doctorCommand,
  fingerprintCommand,
  formatDoctorReport,
  initCommand,
  inspectCommand,
  keygenCommand,
  prReportCommand,
  pruneCommand,
  publishCommand,
  reserveMajorCommand,
  rollbackCommand,
  stampCommand,
  syncPolicyCommand,
} from './commands';

function printHelp(): void {
  console.log(`nitro-ota — Self-hosted OTA CLI for NitroUI

Commands:
  init           --app slug --base-url https://... --keys-dir dir [--initial-major n] [--channel ch] [--ios-store-url url] [--android-store-url url] [--no-preview-key] [--root dir]
  doctor         [--offline] [--json] [--root dir]
  keygen         --out-dir dir [--key-id k1]
  fingerprint    --platform ios|android [--root dir] [--json]
  decide         --platform ios|android [--channel ch] [--base sha] [--head sha] [--impact-paths a,b] [--ota-only] [--root dir] [--json]
  pr-report      --platforms ios,android [--channel ch] [--base sha] [--head sha] [--impact-paths a,b] [--ota-only] [--preview-channel ch] [--preview-scheme s] [--out-dir dir] [--markdown] [--json] [--root dir]
  reserve-major  --platform ios|android [--git-sha sha] [--root dir] [--json]
  stamp          --platform ios|android --major n [--channel ch] [--allow-dev-menu] [--git-sha sha] [--root dir]
  publish        --platform ios|android [--channel ch] [--preview] [--rollout 0-100] [--mandatory] [--message msg] [--ota-only] [--allow-diverged] [--force] [--dry-run] [--git-sha sha] [--prebuilt dir] [--source-map-dir dir] [--root dir]
  rollback       --platform ios|android [--channel ch] [--fingerprint fp] [--to sha256|version|embedded] [--mandatory] [--root dir]
  sync-policy    --platform ios|android [--channel ch] [--root dir]
  prune          --platform ios|android [--channel ch] [--delete-channel] [--keep-tracks n] [--min-age-hours 24] [--preview] [--dry-run] [--root dir]
  inspect        --platform ios|android [--channel ch] [--fingerprint fp] [--root dir]
`);
}

async function main(): Promise<void> {
  const { command, flags } = parseCommandLine(process.argv.slice(2));
  const root = resolve(strFlag(flags, 'root') ?? process.cwd());

  switch (command) {
    case 'help':
      printHelp();
      return;

    case 'init': {
      const app = strFlag(flags, 'app');
      const baseUrl = strFlag(flags, 'base-url');
      const keysDir = strFlag(flags, 'keys-dir');
      if (!app) throw new Error('init: specify --app <slug>');
      if (!baseUrl) throw new Error('init: specify --base-url <https://...>');
      if (!keysDir) throw new Error('init: specify --keys-dir <dir> (outside the repo)');
      const res = initCommand({
        root,
        app,
        baseUrl,
        keysDir,
        channel: strFlag(flags, 'channel'),
        productionChannel: strFlag(flags, 'production-channel'),
        initialMajor: intFlag(flags, 'initial-major'),
        iosStoreUrl: strFlag(flags, 'ios-store-url'),
        androidStoreUrl: strFlag(flags, 'android-store-url'),
        keyId: strFlag(flags, 'key-id'),
        previewKeyId: strFlag(flags, 'preview-key-id'),
        withPreviewKey: !boolFlag(flags, 'no-preview-key'),
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'doctor': {
      const res = await doctorCommand({
        root,
        offline: boolFlag(flags, 'offline'),
      });
      if (boolFlag(flags, 'json')) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(formatDoctorReport(res));
      }
      if (!res.ok) process.exit(1);
      return;
    }

    case 'keygen': {
      const outDir = strFlag(flags, 'out-dir');
      if (!outDir) throw new Error('keygen: specify --out-dir, where the private key file is written');
      const res = keygenCommand({ keyId: strFlag(flags, 'key-id'), outDir });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'fingerprint': {
      const platform = requirePlatform(flags);
      const res = await fingerprintCommand({ root, platform });
      if (boolFlag(flags, 'json')) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(res.fingerprint);
      }
      return;
    }

    case 'reserve-major': {
      const platform = requirePlatform(flags);
      const res = await reserveMajorCommand({
        root,
        platform,
        gitSha: strFlag(flags, 'git-sha'),
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'stamp': {
      const platform = requirePlatform(flags);
      const major = intFlag(flags, 'major') ?? Number.NaN;
      const res = await stampCommand({
        root,
        platform,
        major,
        channel: strFlag(flags, 'channel'),
        allowDevMenu: boolFlag(flags, 'allow-dev-menu'),
        gitSha: strFlag(flags, 'git-sha'),
      });
      console.log(`Stamped ${res.path} (major ${res.stamped.major}, channel ${res.stamped.channel})`);
      return;
    }

    case 'decide': {
      const platform = requirePlatform(flags);
      const res = await decideCommand({
        root,
        platform,
        channel: strFlag(flags, 'channel'),
        base: strFlag(flags, 'base'),
        head: strFlag(flags, 'head'),
        impactPaths: listFlag(flags, 'impact-paths'),
        otaOnly: boolFlag(flags, 'ota-only'),
      });
      console.log(JSON.stringify(res, null, 2));
      if (res.status === 'blocked' || res.status === 'failed') {
        process.exit(1);
      }
      return;
    }

    case 'pr-report': {
      const report = await prReportCommand({
        root,
        platforms: requirePlatforms(flags),
        channel: strFlag(flags, 'channel'),
        base: strFlag(flags, 'base'),
        head: strFlag(flags, 'head'),
        impactPaths: listFlag(flags, 'impact-paths'),
        otaOnly: boolFlag(flags, 'ota-only'),
        previewChannel: strFlag(flags, 'preview-channel'),
        previewScheme: strFlag(flags, 'preview-scheme'),
        outDir: pathFlag(flags, 'out-dir'),
      });
      if (boolFlag(flags, 'markdown')) {
        console.log(report.markdown);
      } else {
        console.log(JSON.stringify(report, null, 2));
      }
      if (report.outcome === 'fail') {
        process.exit(1);
      }
      return;
    }

    case 'publish': {
      const platform = requirePlatform(flags);
      const res = await publishCommand({
        root,
        platform,
        channel: strFlag(flags, 'channel'),
        preview: boolFlag(flags, 'preview'),
        rollout: intFlag(flags, 'rollout'),
        mandatory: boolFlag(flags, 'mandatory'),
        message: strFlag(flags, 'message'),
        otaOnly: boolFlag(flags, 'ota-only'),
        allowDiverged: boolFlag(flags, 'allow-diverged'),
        force: boolFlag(flags, 'force'),
        dryRun: boolFlag(flags, 'dry-run'),
        gitSha: strFlag(flags, 'git-sha'),
        prebuilt: pathFlag(flags, 'prebuilt'),
        sourceMapDir: pathFlag(flags, 'source-map-dir'),
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'rollback': {
      const platform = requirePlatform(flags);
      const res = await rollbackCommand({
        root,
        platform,
        channel: strFlag(flags, 'channel'),
        fingerprint: strFlag(flags, 'fingerprint'),
        to: strFlag(flags, 'to'),
        mandatory: boolFlag(flags, 'mandatory'),
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'sync-policy': {
      const platform = requirePlatform(flags);
      const res = await syncPolicyCommand({
        root,
        platform,
        channel: strFlag(flags, 'channel'),
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'prune': {
      const platform = requirePlatform(flags);
      const res = await pruneCommand({
        root,
        platform,
        channel: strFlag(flags, 'channel'),
        deleteChannel: boolFlag(flags, 'delete-channel'),
        keepTracks: intFlag(flags, 'keep-tracks'),
        minAgeHours: intFlag(flags, 'min-age-hours'),
        preview: boolFlag(flags, 'preview'),
        dryRun: boolFlag(flags, 'dry-run'),
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'inspect': {
      const platform = requirePlatform(flags);
      const res = await inspectCommand({
        root,
        platform,
        channel: strFlag(flags, 'channel'),
        fingerprint: strFlag(flags, 'fingerprint'),
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
