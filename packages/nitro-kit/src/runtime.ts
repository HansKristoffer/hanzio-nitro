export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** True when running inside the Nitro native runtime (iOS/Android), false in Bun/Node tests. */
export function isNitroRuntimeAvailable(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}
