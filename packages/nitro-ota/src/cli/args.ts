import { resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import type { OtaPlatform } from '../core/types';

const text = { type: 'string' } as const;
const toggle = { type: 'boolean' } as const;

/** Every command and the flags it takes. Anything else is an error. */
const COMMAND_FLAGS = {
  init: {
    app: text,
    'base-url': text,
    'keys-dir': text,
    channel: text,
    'production-channel': text,
    'initial-major': text,
    'ios-store-url': text,
    'android-store-url': text,
    'key-id': text,
    'preview-key-id': text,
    'no-preview-key': toggle,
    root: text,
  },
  doctor: { root: text, offline: toggle, json: toggle },
  keygen: { 'key-id': text, 'out-dir': text },
  fingerprint: { platform: text, root: text, json: toggle },
  decide: {
    platform: text,
    channel: text,
    base: text,
    head: text,
    'impact-paths': text,
    'ota-only': toggle,
    root: text,
    json: toggle,
  },
  'pr-report': {
    platforms: text,
    channel: text,
    base: text,
    head: text,
    'impact-paths': text,
    'ota-only': toggle,
    'preview-channel': text,
    'preview-scheme': text,
    'out-dir': text,
    markdown: toggle,
    root: text,
    json: toggle,
  },
  'reserve-major': { platform: text, 'git-sha': text, root: text, json: toggle },
  stamp: {
    platform: text,
    major: text,
    channel: text,
    'allow-dev-menu': toggle,
    'git-sha': text,
    root: text,
  },
  publish: {
    platform: text,
    channel: text,
    preview: toggle,
    rollout: text,
    mandatory: toggle,
    message: text,
    'ota-only': toggle,
    'allow-diverged': toggle,
    force: toggle,
    'dry-run': toggle,
    'git-sha': text,
    prebuilt: text,
    'source-map-dir': text,
    root: text,
  },
  rollback: { platform: text, channel: text, fingerprint: text, to: text, mandatory: toggle, root: text },
  'sync-policy': { platform: text, channel: text, root: text },
  prune: {
    platform: text,
    channel: text,
    'delete-channel': toggle,
    'keep-tracks': text,
    'min-age-hours': text,
    preview: toggle,
    'dry-run': toggle,
    root: text,
  },
  inspect: { platform: text, channel: text, fingerprint: text, root: text },
} as const;

export type CommandName = keyof typeof COMMAND_FLAGS;
export type Flags = Record<string, string | boolean | undefined>;

/**
 * Splits the command line into a command and its flags. It is strict on purpose:
 * a typo such as `--rolout 10` would otherwise publish to every user.
 */
export function parseCommandLine(argv: string[]): { command: CommandName | 'help'; flags: Flags } {
  const [command = 'help', ...args] = argv;
  if (command === 'help' || command === '--help' || command === '-h') return { command: 'help', flags: {} };
  if (!Object.hasOwn(COMMAND_FLAGS, command)) {
    throw new Error(`Unknown nitro-ota command "${command}". Run "nitro-ota help".`);
  }
  const name = command as CommandName;
  const options: ParseArgsConfig['options'] = {
    ...COMMAND_FLAGS[name],
    help: { type: 'boolean', short: 'h' },
  };

  try {
    const flags = parseArgs({ args, options, strict: true, allowPositionals: false }).values as Flags;
    return flags.help ? { command: 'help', flags: {} } : { command: name, flags };
  } catch (err) {
    throw new Error(`${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function strFlag(flags: Flags, key: string): string | undefined {
  const value = flags[key];
  return typeof value === 'string' ? value : undefined;
}

export function pathFlag(flags: Flags, key: string): string | undefined {
  const value = strFlag(flags, key);
  return value === undefined ? undefined : resolve(value);
}

export function boolFlag(flags: Flags, key: string): boolean {
  return flags[key] === true;
}

export function intFlag(flags: Flags, key: string): number | undefined {
  const raw = strFlag(flags, key);
  if (raw === undefined) return undefined;
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`--${key} must be an integer (got "${raw}")`);
  }
  return Number.parseInt(raw, 10);
}

export function listFlag(flags: Flags, key: string): string[] | undefined {
  const items = strFlag(flags, key)
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return items && items.length > 0 ? items : undefined;
}

export function requirePlatform(flags: Flags): OtaPlatform {
  const value = strFlag(flags, 'platform');
  if (value !== 'ios' && value !== 'android') {
    throw new Error('Specify --platform ios or --platform android');
  }
  return value;
}

export function requirePlatforms(flags: Flags): OtaPlatform[] {
  const names = strFlag(flags, 'platforms') === undefined ? ['ios', 'android'] : listFlag(flags, 'platforms');
  if (!names) throw new Error('Specify --platforms ios,android (at least one)');
  return names.map((name) => {
    if (name !== 'ios' && name !== 'android') {
      throw new Error(`--platforms: unknown platform "${name}" (use ios, android or both)`);
    }
    return name;
  });
}
