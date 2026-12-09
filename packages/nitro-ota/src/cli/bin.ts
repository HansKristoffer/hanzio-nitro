#!/usr/bin/env bun
import { resolve } from 'node:path';
import type { OtaPlatform } from '../core/types';
import {
  decideCommand,
  fingerprintCommand,
  initPatchCommand,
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

interface ParsedArgs {
  command: string;
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const [command = 'help', ...rest] = argv;
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      continue;
    }
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }

  return { command, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === 'string' ? val : undefined;
}

function boolFlag(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true || flags[key] === 'true';
}

function intFlag(flags: Record<string, string | boolean>, key: string): number | undefined {
  const raw = strFlag(flags, key);
  if (raw === undefined) return undefined;
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`--${key} must be an integer (got "${raw}")`);
  }
  return Number.parseInt(raw, 10);
}

function requirePlatform(flags: Record<string, string | boolean>): OtaPlatform {
  const value = strFlag(flags, 'platform');
  if (value !== 'ios' && value !== 'android') {
    throw new Error('Specify --platform ios or --platform android');
  }
  return value;
}

function printHelp(): void {
  console.log(`nitro-ota — Self-hosted OTA CLI for NitroUI

Commands:
  keygen         [--key-id k1] [--out-dir dir]
  init-patch     [--root dir]
  fingerprint    --platform ios|android [--root dir] [--json]
  decide         --platform ios|android [--channel ch] [--base sha] [--head sha] [--impact-paths a,b] [--ota-only] [--root dir] [--json]
  pr-report      --platforms ios,android [--channel ch] [--base sha] [--head sha] [--impact-paths a,b] [--ota-only] [--preview-channel ch] [--preview-scheme s] [--markdown] [--json] [--root dir]
  reserve-major  --platform ios|android [--git-sha sha] [--root dir] [--json]
  stamp          --platform ios|android --major n [--channel ch] [--allow-dev-menu] [--git-sha sha] [--root dir]
  publish        --platform ios|android [--channel ch] [--preview] [--rollout 0-100] [--mandatory] [--message msg] [--ota-only] [--allow-diverged] [--force] [--dry-run] [--root dir]
  rollback       --platform ios|android [--channel ch] [--fingerprint fp] [--to sha256|version|embedded] [--mandatory] [--root dir]
  sync-policy    --platform ios|android [--channel ch] [--root dir]
  prune          --platform ios|android [--channel ch] [--delete-channel] [--keep-tracks n] [--preview] [--dry-run] [--root dir]
  inspect        --platform ios|android [--channel ch] [--fingerprint fp] [--root dir]
`);
}

async function main(): Promise<void> {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const root = resolve(strFlag(flags, 'root') ?? process.cwd());

  switch (command) {
    case 'help':
    case '--help':
    case '-h':
      printHelp();
      return;

    case 'keygen': {
      const pair = keygenCommand({
        keyId: strFlag(flags, 'key-id'),
        outDir: strFlag(flags, 'out-dir'),
      });
      console.log(JSON.stringify(pair, null, 2));
      return;
    }

    case 'init-patch': {
      const res = initPatchCommand({ root });
      console.log(`Copied runtime patch to ${res.patchPath}`);
      console.log(`Updated patchedDependencies in ${res.packageJsonPath}`);
      console.log('Run "bun install" to apply the patch.');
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
      const impactRaw = strFlag(flags, 'impact-paths');
      const res = await decideCommand({
        root,
        platform,
        channel: strFlag(flags, 'channel'),
        base: strFlag(flags, 'base'),
        head: strFlag(flags, 'head'),
        impactPaths: impactRaw ? impactRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        otaOnly: boolFlag(flags, 'ota-only'),
      });
      console.log(JSON.stringify(res, null, 2));
      if (res.status === 'blocked' || res.status === 'failed') {
        process.exit(1);
      }
      return;
    }

    case 'pr-report': {
      const platformsRaw = strFlag(flags, 'platforms') ?? 'ios,android';
      const platforms = platformsRaw
        .split(',')
        .map((p) => p.trim())
        .filter((p): p is OtaPlatform => p === 'ios' || p === 'android');
      if (platforms.length === 0) {
        throw new Error('Specify --platforms ios,android (at least one valid platform)');
      }
      const impactRaw = strFlag(flags, 'impact-paths');
      const report = await prReportCommand({
        root,
        platforms,
        channel: strFlag(flags, 'channel'),
        base: strFlag(flags, 'base'),
        head: strFlag(flags, 'head'),
        impactPaths: impactRaw ? impactRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        otaOnly: boolFlag(flags, 'ota-only'),
        previewChannel: strFlag(flags, 'preview-channel'),
        previewScheme: strFlag(flags, 'preview-scheme'),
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

    default:
      throw new Error(`Unknown nitro-ota command "${command}". Run "nitro-ota help".`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
