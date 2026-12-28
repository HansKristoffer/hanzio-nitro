import { parseColorToRgba } from './colors';

export type BlurType =
  | 'xlight'
  | 'light'
  | 'dark'
  | 'extraDark'
  | 'regular'
  | 'prominent'
  | 'systemUltraThinMaterial'
  | 'systemThinMaterial'
  | 'systemMaterial'
  | 'systemThickMaterial'
  | 'systemChromeMaterial'
  | 'systemUltraThinMaterialLight'
  | 'systemThinMaterialLight'
  | 'systemMaterialLight'
  | 'systemThickMaterialLight'
  | 'systemChromeMaterialLight'
  | 'systemUltraThinMaterialDark'
  | 'systemThinMaterialDark'
  | 'systemMaterialDark'
  | 'systemThickMaterialDark'
  | 'systemChromeMaterialDark';

export type ProgressiveBlurDirection =
  | 'blurredTopClearBottom'
  | 'blurredBottomClearTop'
  | 'blurredCenterClearTopAndBottom'
  | 'blurredLeftToClearRight'
  | 'blurredRightToClearLeft'
  | 'blurredTopAndBottomClearCenter';

export type GlassType = 'clear' | 'regular' | 'none';

export type LiquidGlassColorScheme = 'light' | 'dark' | 'system';

export type MaterialScheme = 'light' | 'dark';

/** Full-strength blur material drawn at `blurAmount = 100`. */
export interface MaterialToken {
  /** Gaussian blur sigma in pt / dp. */
  readonly radius: number;
  /** Backdrop saturation multiplier (`1` leaves saturation unchanged). */
  readonly saturation: number;
  /** Tint overlay over the blurred backdrop as `#RRGGBBAA`. */
  readonly tint: string;
  /** Pre-packed unsigned `0xRRGGBBAA` representation of {@link tint}. */
  readonly tintRgba: number;
}

type MaterialStyle =
  | 'extraLight'
  | 'light'
  | 'dark'
  | `system${'UltraThin' | 'Thin' | '' | 'Thick' | 'Chrome'}Material${'Light' | 'Dark'}`;

function makeToken(radius: number, saturation: number, tint: string): MaterialToken {
  return {
    radius,
    saturation,
    tint,
    tintRgba: parseColorToRgba(tint) ?? 0x00000000,
  };
}

// Calibrated to match iOS UIBlurEffect materials at full strength.
const MATERIALS: Readonly<Record<MaterialStyle, MaterialToken>> = {
  extraLight: makeToken(19.1, 1.77, '#F7F7F7CC'),
  light: makeToken(29.4, 1.8, '#FFFFFF4D'),
  dark: makeToken(19.1, 1.79, '#1C1C1CBA'),
  systemUltraThinMaterialLight: makeToken(22.3, 0.88, '#EBEBEB62'),
  systemThinMaterialLight: makeToken(29.4, 1.77, '#EEEEEE99'),
  systemMaterialLight: makeToken(29.4, 1.66, '#F6F7F6CC'),
  systemThickMaterialLight: makeToken(47.9, 1.8, '#F8F8F8F2'),
  systemChromeMaterialLight: makeToken(22.3, 1.8, '#F4F5F4BA'),
  systemUltraThinMaterialDark: makeToken(22.3, 0.95, '#4141416D'),
  systemThinMaterialDark: makeToken(29.4, 1.53, '#30302FA3'),
  systemMaterialDark: makeToken(29.4, 1.63, '#272727CB'),
  systemThickMaterialDark: makeToken(47.9, 1.8, '#1F1F1FF9'),
  systemChromeMaterialDark: makeToken(22.3, 1.8, '#191A1ABA'),
};

type AdaptiveBlurType =
  | 'regular'
  | 'prominent'
  | `system${'UltraThin' | 'Thin' | '' | 'Thick' | 'Chrome'}Material`;

const ADAPTIVE: Readonly<Record<AdaptiveBlurType, Readonly<Record<MaterialScheme, MaterialStyle>>>> = {
  regular: { light: 'light', dark: 'dark' },
  prominent: { light: 'extraLight', dark: 'dark' },
  systemUltraThinMaterial: {
    light: 'systemUltraThinMaterialLight',
    dark: 'systemUltraThinMaterialDark',
  },
  systemThinMaterial: {
    light: 'systemThinMaterialLight',
    dark: 'systemThinMaterialDark',
  },
  systemMaterial: { light: 'systemMaterialLight', dark: 'systemMaterialDark' },
  systemThickMaterial: {
    light: 'systemThickMaterialLight',
    dark: 'systemThickMaterialDark',
  },
  systemChromeMaterial: {
    light: 'systemChromeMaterialLight',
    dark: 'systemChromeMaterialDark',
  },
};

/** Blur types whose material adapts to light/dark color scheme, matching iOS. */
export const ADAPTIVE_BLUR_TYPES = Object.keys(ADAPTIVE) as readonly BlurType[];

const PINNED: Readonly<Record<string, MaterialStyle>> = {
  xlight: 'extraLight',
  light: 'light',
  dark: 'dark',
  extraDark: 'systemThickMaterialDark',
};

const VALID_DIRECTIONS: ReadonlySet<string> = new Set<ProgressiveBlurDirection>([
  'blurredTopClearBottom',
  'blurredBottomClearTop',
  'blurredCenterClearTopAndBottom',
  'blurredLeftToClearRight',
  'blurredRightToClearLeft',
  'blurredTopAndBottomClearCenter',
]);

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Resolves the calibrated full-strength material token for a `blurType` and color scheme. */
export function materialFor(blurType: string, scheme: MaterialScheme = 'light'): MaterialToken {
  if (hasOwn(ADAPTIVE, blurType)) {
    return MATERIALS[ADAPTIVE[blurType as AdaptiveBlurType][scheme]];
  }
  if (hasOwn(PINNED, blurType)) {
    return MATERIALS[PINNED[blurType]!];
  }
  if (hasOwn(MATERIALS, blurType)) {
    return MATERIALS[blurType as MaterialStyle];
  }
  return MATERIALS.extraLight;
}

export function clampBlurAmount(amount: number | undefined, fallback: number): number {
  if (amount === undefined || !Number.isFinite(amount)) return fallback;
  return Math.max(0, Math.min(100, amount));
}

/** A usable dp radius, or `undefined` to keep the radius that `blurAmount` gives. */
export function normalizeBlurRadius(radius: number | undefined): number | undefined {
  return radius === undefined || !Number.isFinite(radius) ? undefined : Math.max(0, radius);
}

/** Half the button's height, so the ends stay round when `layout` changes the height. */
export function glassButtonCornerRadius(height: unknown, size: number): number {
  return (typeof height === 'number' ? height : size) / 2;
}

export function clampStartOffset(offset: number | undefined): number {
  if (offset === undefined || !Number.isFinite(offset)) return 0;
  return Math.max(0, Math.min(1, offset));
}

export function clampDownsampleFactor(factor: number | undefined, fallback = 4): number {
  if (factor === undefined || !Number.isFinite(factor)) return fallback;
  return Math.max(1, Math.min(16, Math.round(factor)));
}

export function clampGlassOpacity(opacity: number | undefined): number {
  if (opacity === undefined || !Number.isFinite(opacity)) return 1;
  return Math.max(0, Math.min(1, opacity));
}

export function normalizeDirection(direction: string | undefined): ProgressiveBlurDirection {
  if (direction && VALID_DIRECTIONS.has(direction)) {
    return direction as ProgressiveBlurDirection;
  }
  return 'blurredTopClearBottom';
}

export function defaultFallbackBlurForGlass(
  glassType: GlassType,
  scheme: MaterialScheme,
): { blurType: BlurType; blurAmount: number } {
  if (glassType === 'none') {
    return { blurType: scheme === 'dark' ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight', blurAmount: 0 };
  }
  if (glassType === 'regular') {
    return {
      blurType: scheme === 'dark' ? 'systemMaterialDark' : 'systemMaterialLight',
      blurAmount: 24,
    };
  }
  return {
    blurType: scheme === 'dark' ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight',
    blurAmount: 14,
  };
}
