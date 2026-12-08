import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'rolldown';

const TS_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'];

function isFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

function resolveWithExtension(basePath: string): string | null {
  if (isFile(basePath)) return basePath;
  for (const ext of TS_EXTENSIONS) {
    const candidate = basePath + ext;
    if (isFile(candidate)) return candidate;
  }
  return null;
}

/**
 * Rewrites `@orpc/client`'s rest-element array destructuring syntax
 * `async (...[input, options = {}]) =>` to standard positional parameters so
 * `hermesc` compiles `--release` NitroUI bundles cleanly.
 */
export function rewriteOrpcRestDestructuring(code: string): string {
  return code.replace(
    /async\s*\(\.\.\.\[([A-Za-z_$][\w$]*),\s*([A-Za-z_$][\w$]*\s*=\s*\{\})\]\)\s*=>/g,
    'async ($1, $2) =>',
  );
}

/** Rolldown plugin that patches `@orpc/client` for Hermes bytecode compilation (`hermesc`). */
export function orpcHermesPlugin(): Plugin {
  return {
    name: 'hanzio-orpc-hermes',
    transform(code, id) {
      if (id.includes('@orpc/client') && code.includes('...[')) {
        return rewriteOrpcRestDestructuring(code);
      }
      return null;
    },
  };
}

export interface WorkspaceAliasEntry {
  /** Exact package name or prefix ending with `'/'` (e.g. `'~/'`, `'@myapp/shared'`, `'@myapp/shared/'`). */
  prefix: string;
  /** Absolute directory (or file when exact) to map onto. */
  target: string;
}

/**
 * Rolldown plugin that resolves workspace source aliases (like `~/` or monorepo
 * `@org/shared`) directly to TypeScript files when NitroUI runs in an isolated app workspace.
 */
export function workspaceAliasesPlugin(entries: WorkspaceAliasEntry[]): Plugin {
  return {
    name: 'hanzio-workspace-aliases',
    resolveId(source) {
      for (const entry of entries) {
        if (entry.prefix.endsWith('/')) {
          if (source.startsWith(entry.prefix)) {
            return resolveWithExtension(resolve(entry.target, source.slice(entry.prefix.length)));
          }
        } else if (source === entry.prefix) {
          return resolveWithExtension(resolve(entry.target, 'index')) ?? resolveWithExtension(entry.target);
        }
      }
      return null;
    },
  };
}

export interface HanzioBundlerPluginOptions {
  name?: string;
  aliases?: WorkspaceAliasEntry[];
  /** Rewrite `@orpc/client` syntax incompatible with `hermesc` (default true). */
  orpcHermes?: boolean;
}

/**
 * Single combined Rolldown plugin for NitroUI's `app.json` combining workspace
 * source aliases with the `@orpc/client` Hermes bytecode transform.
 */
export function hanzioNitroBundlerPlugin(options: HanzioBundlerPluginOptions = {}): Plugin {
  const aliases = options.aliases ?? [];
  const enableOrpc = options.orpcHermes ?? true;
  const aliasPlugin = workspaceAliasesPlugin(aliases);

  return {
    name: options.name ?? 'hanzio-nitro-bundler',
    resolveId: aliases.length > 0 ? aliasPlugin.resolveId : undefined,
    transform: enableOrpc
      ? (code, id) => {
          if (id.includes('@orpc/client') && code.includes('...[')) {
            return rewriteOrpcRestDestructuring(code);
          }
          return null;
        }
      : undefined,
  };
}
