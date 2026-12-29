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

function srgbChannelToLinear(channel: number): number {
  const normalized = channel / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : Math.pow((normalized + 0.055) / 1.055, 2.4);
}

function linearChannelToSrgb(channel: number): number {
  const clamped = Math.max(0, Math.min(1, channel));
  const encoded =
    clamped <= 0.0031308
      ? clamped * 12.92
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return encoded * 255;
}

function parseOklchScaled(raw: string, percentScale: number): number | null {
  const s = raw.trim();
  const isPercent = s.endsWith('%');
  const num = Number(isPercent ? s.slice(0, -1) : s);
  if (!Number.isFinite(num)) return null;
  return isPercent ? num * percentScale : num;
}

function parseOklchToRgba(inner: string): number | null {
  const parts = inner.split(/[\s/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const lightness = parseOklchScaled(parts[0]!, 0.01);
  const chroma = parseOklchScaled(parts[1]!, 0.004);
  const hueRaw = parts[2]!.replace(/deg$/, '');
  const hueDeg = Number(hueRaw);
  const alpha = parts.length === 4 ? parseAlpha(parts[3]!) : 255;
  if (lightness === null || chroma === null || !Number.isFinite(hueDeg) || alpha === null) {
    return null;
  }

  const hueRad = (hueDeg * Math.PI) / 180;
  const labA = chroma * Math.cos(hueRad);
  const labB = chroma * Math.sin(hueRad);

  const lPrime = lightness + 0.3963377774 * labA + 0.2158037573 * labB;
  const mPrime = lightness - 0.1055613458 * labA - 0.0638541728 * labB;
  const sPrime = lightness - 0.0894841775 * labA - 1.291485548 * labB;

  const l = lPrime ** 3;
  const m = mPrime ** 3;
  const s = sPrime ** 3;

  const linearR = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const linearG = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const linearB = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return packRgba(
    linearChannelToSrgb(linearR),
    linearChannelToSrgb(linearG),
    linearChannelToSrgb(linearB),
    alpha,
  );
}

/**
 * Alpha-composites a translucent foreground color over an opaque background in linear-light sRGB
 * space and returns an opaque `0xRRGGBBFF` integer (or `null` if either color cannot be parsed).
 * Blending in linear light avoids darkened/muddy fallbacks when light tints sit over dark surfaces.
 */
export function flattenColorOverBackground(
  foreground: ColorValue,
  background: ColorValue,
): number | null {
  const fg = parseColorToRgba(foreground);
  const bg = parseColorToRgba(background);
  if (fg === null || bg === null) return null;

  const fgR = (fg >>> 24) & 0xff;
  const fgG = (fg >>> 16) & 0xff;
  const fgB = (fg >>> 8) & 0xff;
  const alpha = (fg & 0xff) / 255;

  const bgR = (bg >>> 24) & 0xff;
  const bgG = (bg >>> 16) & 0xff;
  const bgB = (bg >>> 8) & 0xff;

  const composite = (f: number, b: number) =>
    linearChannelToSrgb(alpha * srgbChannelToLinear(f) + (1 - alpha) * srgbChannelToLinear(b));

  return packRgba(composite(fgR, bgR), composite(fgG, bgG), composite(fgB, bgB), 255);
}

export interface EasedGradientStop {
  readonly color: number;
  readonly location: number;
}

/**
 * Generates cubic-eased (`easeInOutCubic`) multi-stop RGBA colors between `fromColor` and
 * `toColor` in linear-light sRGB, eliminating the hard "Mach band" edge of 2-stop linear fades.
 */
export function easeGradientStops(
  fromColor: ColorValue,
  toColor: ColorValue,
  steps = 8,
): EasedGradientStop[] {
  const from = parseColorToRgba(fromColor);
  const to = parseColorToRgba(toColor);
  if (from === null || to === null) return [];

  const count = Math.max(2, Math.min(32, Math.round(Number.isFinite(steps) ? steps : 8)));
  const fr = srgbChannelToLinear((from >>> 24) & 0xff);
  const fg = srgbChannelToLinear((from >>> 16) & 0xff);
  const fb = srgbChannelToLinear((from >>> 8) & 0xff);
  const fa = (from & 0xff) / 255;

  const tr = srgbChannelToLinear((to >>> 24) & 0xff);
  const tg = srgbChannelToLinear((to >>> 16) & 0xff);
  const tb = srgbChannelToLinear((to >>> 8) & 0xff);
  const ta = (to & 0xff) / 255;

  const stops: EasedGradientStop[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const r = linearChannelToSrgb(fr + (tr - fr) * eased);
    const g = linearChannelToSrgb(fg + (tg - fg) * eased);
    const b = linearChannelToSrgb(fb + (tb - fb) * eased);
    const a = (fa + (ta - fa) * eased) * 255;
    stops.push({ color: packRgba(r, g, b, a), location: t });
  }
  return stops;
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

  const oklchMatch = /^oklch\(([^)]+)\)$/.exec(trimmed);
  if (oklchMatch) {
    return parseOklchToRgba(oklchMatch[1]!);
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
