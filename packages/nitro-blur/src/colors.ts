import type { ColorValue } from 'nitro-ui-renderer';

const NAMED_COLORS: Readonly<Record<string, number>> = {
  transparent: 0x00000000,
  black: 0x000000ff,
  white: 0xffffffff,
  red: 0xff0000ff,
  green: 0x008000ff,
  blue: 0x0000ffff,
  gray: 0x808080ff,
  grey: 0x808080ff,
  silver: 0xc0c0c0ff,
  yellow: 0xffff00ff,
  cyan: 0x00ffffff,
  magenta: 0xff00ffff,
  orange: 0xffa500ff,
  purple: 0x800080ff,
  clear: 0x00000000,
};

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function packRgba(r: number, g: number, b: number, a: number): number {
  return (
    (((clampByte(r) << 24) | (clampByte(g) << 16) | (clampByte(b) << 8) | clampByte(a)) >>> 0)
  );
}

function parseAlpha(raw: string): number | null {
  const s = raw.trim();
  if (s.endsWith('%')) {
    const pct = Number(s.slice(0, -1));
    if (!Number.isFinite(pct)) return null;
    return clampByte((pct / 100) * 255);
  }
  const num = Number(s);
  if (!Number.isFinite(num)) return null;
  return clampByte(num * 255);
}

function parseRgbChannel(raw: string): number | null {
  const s = raw.trim();
  if (s.endsWith('%')) {
    const pct = Number(s.slice(0, -1));
    if (!Number.isFinite(pct)) return null;
    return clampByte((pct / 100) * 255);
  }
  const num = Number(s);
  if (!Number.isFinite(num)) return null;
  return clampByte(num);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = Math.max(0, Math.min(1, s));
  const lig = Math.max(0, Math.min(1, l));
  if (sat === 0) {
    const v = Math.round(lig * 255);
    return [v, v, v];
  }
  const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat;
  const p = 2 * lig - q;
  const hueToChannel = (t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hueToChannel(hue + 1 / 3) * 255),
    Math.round(hueToChannel(hue) * 255),
    Math.round(hueToChannel(hue - 1 / 3) * 255),
  ];
}

/**
 * Pure-TS conversion of a CSS color string or `0xRRGGBBAA` number into an unsigned `0xRRGGBBAA`
 * integer. Returns `null` if the string cannot be parsed.
 */
export function parseColorToRgba(color: ColorValue): number | null {
  if (typeof color === 'number') {
    if (!Number.isInteger(color) || color < 0 || color > 0xffffffff) return null;
    return color >>> 0;
  }

  const trimmed = color.trim().toLowerCase();
  if (!trimmed) return null;

  if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, trimmed)) {
    return NAMED_COLORS[trimmed]!;
  }

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (!/^[0-9a-f]+$/.test(hex)) return null;
    if (hex.length === 3) {
      const r = parseInt(hex[0]! + hex[0]!, 16);
      const g = parseInt(hex[1]! + hex[1]!, 16);
      const b = parseInt(hex[2]! + hex[2]!, 16);
      return packRgba(r, g, b, 255);
    }
    if (hex.length === 4) {
      const r = parseInt(hex[0]! + hex[0]!, 16);
      const g = parseInt(hex[1]! + hex[1]!, 16);
      const b = parseInt(hex[2]! + hex[2]!, 16);
      const a = parseInt(hex[3]! + hex[3]!, 16);
      return packRgba(r, g, b, a);
    }
    if (hex.length === 6) {
      const rgb = parseInt(hex, 16);
      return (((rgb << 8) | 0xff) >>> 0);
    }
    if (hex.length === 8) {
      return parseInt(hex, 16) >>> 0;
    }
    return null;
  }

  const rgbMatch = /^rgba?\(([^)]+)\)$/.exec(trimmed);
  if (rgbMatch) {
    const parts = rgbMatch[1]!.split(/[,\s/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return null;
    const r = parseRgbChannel(parts[0]!);
    const g = parseRgbChannel(parts[1]!);
    const b = parseRgbChannel(parts[2]!);
    const a = parts.length === 4 ? parseAlpha(parts[3]!) : 255;
    if (r === null || g === null || b === null || a === null) return null;
    return packRgba(r, g, b, a);
  }

  const hslMatch = /^hsla?\(([^)]+)\)$/.exec(trimmed);
  if (hslMatch) {
    const parts = hslMatch[1]!.split(/[,\s/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return null;
    const h = Number(parts[0]!.replace(/deg$/, ''));
    const sRaw = parts[1]!;
    const lRaw = parts[2]!;
    if (!sRaw.endsWith('%') || !lRaw.endsWith('%')) return null;
    const s = Number(sRaw.slice(0, -1)) / 100;
    const l = Number(lRaw.slice(0, -1)) / 100;
    const a = parts.length === 4 ? parseAlpha(parts[3]!) : 255;
    if (!Number.isFinite(h) || !Number.isFinite(s) || !Number.isFinite(l) || a === null) {
      return null;
    }
    const [r, g, b] = hslToRgb(h, s, l);
    return packRgba(r, g, b, a);
  }

  return null;
}

/**
 * Resolves a {@link ColorValue} to an unsigned `0xRRGGBBAA` integer, falling back to `fallback`
 * when the input is `undefined` or unparseable.
 */
export function colorToRgba(color: ColorValue | undefined, fallback: number): number {
  if (color === undefined) return fallback >>> 0;
  const parsed = parseColorToRgba(color);
  if (parsed !== null) return parsed;
  if (typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis) {
    try {
      const { processColor } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
      return processColor(color) >>> 0;
    } catch {
      return fallback >>> 0;
    }
  }
  return fallback >>> 0;
}

/** Resolves an optional {@link ColorValue} to `0xRRGGBBAA`, or `undefined` when omitted/invalid. */
export function optionalColorToRgba(color: ColorValue | undefined): number | undefined {
  if (color === undefined) return undefined;
  const parsed = parseColorToRgba(color);
  if (parsed !== null) return parsed;
  if (typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis) {
    try {
      const { processColor } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
      return processColor(color) >>> 0;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
