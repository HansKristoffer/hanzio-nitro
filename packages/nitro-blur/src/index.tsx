import type { ColorValue, SharedViewProps } from 'nitro-ui-renderer';
import type { ComponentType, ReactNode } from 'react';
import {
  colorToRgba,
  easeGradientStops,
  flattenColorOverBackground,
  optionalColorToRgba,
  parseColorToRgba,
  type EasedGradientStop,
} from './colors';
import type {
  HanzioBlurTools,
  HanzioBlurView,
  HanzioLiquidGlassContainer,
  HanzioLiquidGlassView,
  HanzioProgressiveBlurView,
  HanzioVibrancyView,
} from './HanzioBlur.nitro';
import {
  ADAPTIVE_BLUR_TYPES,
  clampBlurAmount,
  clampDownsampleFactor,
  clampGlassOpacity,
  clampStartOffset,
  defaultFallbackBlurForGlass,
  glassButtonCornerRadius,
  materialFor,
  normalizeBlurRadius,
  normalizeDirection,
  type BlurType,
  type GlassType,
  type LiquidGlassColorScheme,
  type MaterialScheme,
  type MaterialToken,
  type ProgressiveBlurDirection,
} from './materials';

export {
  ADAPTIVE_BLUR_TYPES,
  clampBlurAmount,
  clampDownsampleFactor,
  clampGlassOpacity,
  clampStartOffset,
  colorToRgba,
  defaultFallbackBlurForGlass,
  easeGradientStops,
  flattenColorOverBackground,
  glassButtonCornerRadius,
  materialFor,
  normalizeBlurRadius,
  normalizeDirection,
  optionalColorToRgba,
  parseColorToRgba,
};

export type {
  BlurType,
  ColorValue,
  EasedGradientStop,
  GlassType,
  HanzioBlurTools,
  HanzioBlurView,
  HanzioLiquidGlassContainer,
  HanzioLiquidGlassView,
  HanzioProgressiveBlurView,
  HanzioVibrancyView,
  LiquidGlassColorScheme,
  MaterialScheme,
  MaterialToken,
  ProgressiveBlurDirection,
};

const WHITE_RGBA = 0xffffffff;

function isNitroRuntime(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

// MARK: - Capability Queries & Test Override

export interface BlurCapabilities {
  readonly liquidGlass: boolean;
  readonly reduceTransparency: boolean;
  readonly platform: 'ios' | 'android' | 'unknown';
}

let cachedTools: HanzioBlurTools | null | undefined;
let testCapabilitiesOverride: Partial<BlurCapabilities> | null = null;

function getTools(): HanzioBlurTools | null {
  if (cachedTools !== undefined) return cachedTools;
  if (!isNitroRuntime()) {
    cachedTools = null;
    return null;
  }
  try {
    const mod = require('#nitro/HanzioBlurTools') as {
      HanzioBlurTools: new () => HanzioBlurTools;
    };
    cachedTools = new mod.HanzioBlurTools();
    return cachedTools;
  } catch {
    cachedTools = null;
    return null;
  }
}

/**
 * Returns `true` when native Liquid Glass renders on this device:
 * - iOS 26+ (unless the app opted out via `UIDesignRequiresCompatibility` on iOS 26)
 * - Android 13+ (API 33+, powered by AGSL `RuntimeShader`)
 *
 * Returns `false` on older OS versions and outside the Nitro runtime (e.g. Bun unit tests).
 */
export function isLiquidGlassAvailable(): boolean {
  if (testCapabilitiesOverride?.liquidGlass !== undefined) {
    return testCapabilitiesOverride.liquidGlass;
  }
  return getTools()?.isLiquidGlassAvailable() ?? false;
}

/** Returns `true` when iOS Reduce Transparency accessibility mode is enabled. */
export function isReduceTransparencyEnabled(): boolean {
  if (testCapabilitiesOverride?.reduceTransparency !== undefined) {
    return testCapabilitiesOverride.reduceTransparency;
  }
  return getTools()?.isReduceTransparencyEnabled() ?? false;
}

/** Snapshot of native blur & glass capabilities on the current host. */
export function getBlurCapabilities(): BlurCapabilities {
  const tools = getTools();
  const rawPlatform = testCapabilitiesOverride?.platform ?? tools?.getPlatform();
  const platform: BlurCapabilities['platform'] =
    rawPlatform === 'ios' || rawPlatform === 'android' ? rawPlatform : 'unknown';

  return {
    liquidGlass: testCapabilitiesOverride?.liquidGlass ?? tools?.isLiquidGlassAvailable() ?? false,
    reduceTransparency:
      testCapabilitiesOverride?.reduceTransparency ?? tools?.isReduceTransparencyEnabled() ?? false,
    platform,
  };
}

/** Deterministic capability override for Bun unit tests. */
export function setBlurCapabilitiesForTesting(overrides: Partial<BlurCapabilities>): void {
  testCapabilitiesOverride = { ...overrides };
}

/** Clears any test capability override set via {@link setBlurCapabilitiesForTesting}. */
export function resetBlurCapabilitiesForTesting(): void {
  testCapabilitiesOverride = null;
}

function useResolvedScheme(override?: MaterialScheme): MaterialScheme {
  // Always call useColorScheme unconditionally in Nitro runtime to obey React's Rules of Hooks
  // when callers toggle `colorScheme` between explicit light/dark and undefined/'system'.
  let systemScheme: MaterialScheme = 'light';
  if (isNitroRuntime()) {
    try {
      const { useColorScheme } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
      systemScheme = useColorScheme() === 'dark' ? 'dark' : 'light';
    } catch {
      systemScheme = 'light';
    }
  }
  return override === 'light' || override === 'dark' ? override : systemScheme;
}

// MARK: - Public Component Props

export interface BlurViewProps extends SharedViewProps {
  /** iOS-calibrated blur material preset. Defaults to `'xlight'`. */
  blurType?: BlurType;
  /** Blur intensity from `0` (clear) to `100` (full material). Defaults to `10`. */
  blurAmount?: number;
  /** Android backdrop capture downsample factor (`1`–`16`). Defaults to `4`. */
  downsampleFactor?: number;
  /** Fallback fill shown when iOS Reduce Transparency is enabled. Defaults to `'#FFFFFF'`. */
  reducedTransparencyFallbackColor?: ColorValue;
  /** Optional tint overlay drawn above the blur and below children. */
  overlayColor?: ColorValue;
  /** When `true` (default), fills full bounds; when `false`, insets by safe area on iOS. */
  ignoreSafeArea?: boolean;
  /** Optional light/dark override for adaptive materials (`regular`, `system*Material`). */
  colorScheme?: MaterialScheme;
  children?: ReactNode;
}

export interface ProgressiveBlurViewProps extends SharedViewProps {
  /** Material tint applied along the blur gradient. Defaults to `'regular'`. */
  blurType?: BlurType;
  /** Peak blur intensity (`0`–`100`) at the most blurred edge. Defaults to `20`. */
  blurAmount?: number;
  /**
   * Android only: peak blur radius in dp, for a stronger or weaker blur than the material allows.
   * `blurAmount` then only sets the tint and saturation. iOS always uses `blurAmount`.
   */
  blurRadius?: number;
  /** Gradient direction. Defaults to `'blurredTopClearBottom'`. */
  direction?: ProgressiveBlurDirection;
  /** Plateau fraction (`0.0`–`1.0`) reserved before the fade begins. Defaults to `0.0`. */
  startOffset?: number;
  /** Android backdrop capture downsample factor (`1`–`16`). Defaults to `4`. */
  downsampleFactor?: number;
  /** Fallback fill shown when iOS Reduce Transparency is enabled. Defaults to `'#FFFFFF'`. */
  reducedTransparencyFallbackColor?: ColorValue;
  /** Optional tint overlay drawn above the progressive blur and below children. */
  overlayColor?: ColorValue;
  /** Fades `overlayColor` out together with the blur instead of filling the view. Defaults to `false`. */
  fadeOverlay?: boolean;
  /** Optional light/dark override for adaptive materials. */
  colorScheme?: MaterialScheme;
  children?: ReactNode;
}

export interface VibrancyViewProps extends SharedViewProps {
  /** Blur material backing the vibrancy effect. Defaults to `'xlight'`. */
  blurType?: BlurType;
  /** Intensity (`0`–`100`). Defaults to `10`. */
  blurAmount?: number;
  /** Fallback fill shown when iOS Reduce Transparency is enabled. Defaults to `'#FFFFFF'`. */
  reducedTransparencyFallbackColor?: ColorValue;
  /** Optional light/dark override for adaptive materials. */
  colorScheme?: MaterialScheme;
  children?: ReactNode;
}

export interface LiquidGlassViewProps extends SharedViewProps {
  /** Liquid glass style (`'clear'`, `'regular'`, or `'none'`). Defaults to `'clear'`. */
  glassType?: GlassType;
  /** Optional glass tint color (alpha modulates intensity along with `glassOpacity`). */
  glassTintColor?: ColorValue;
  /** Opacity multiplier (`0`–`1`) applied to `glassTintColor`. Defaults to `1.0`. */
  glassOpacity?: number;
  /** Enables interactive touch shimmer/scale on iOS 26+ and subtle press scale on Android 13+. Defaults to `true`. */
  isInteractive?: boolean;
  /** Fallback fill shown when iOS Reduce Transparency is enabled. Defaults to `'#FFFFFF'`. */
  reducedTransparencyFallbackColor?: ColorValue;
  /** When `true` (default), fills full bounds; when `false`, insets by safe area on iOS. */
  ignoreSafeArea?: boolean;
  /** Overrides light/dark glass appearance (`'light' | 'dark' | 'system'`). Defaults to `'system'`. */
  colorScheme?: LiquidGlassColorScheme;
  /** Animates glass effect transitions on iOS 26+. Defaults to `true`. */
  animated?: boolean;
  /** Transition duration in milliseconds on iOS 26+; omit for UIKit default. */
  animationDuration?: number;
  /** Optional blur material override used on iOS <26 and Android <13 fallback. */
  fallbackBlurType?: BlurType;
  /** Optional blur intensity override (`0`–`100`) used on iOS <26 and Android <13 fallback. */
  fallbackBlurAmount?: number;
  /** Makes the glass a native button, also for VoiceOver and TalkBack. */
  onPress?: () => void;
  /** Screen reader label, used together with `onPress`. */
  accessibilityLabel?: string;
  children?: ReactNode;
}

export interface LiquidGlassButtonProps extends LiquidGlassViewProps {
  onPress: () => void;
  /** Read by VoiceOver and TalkBack. Required because an icon has no text to read. */
  accessibilityLabel: string;
  /** Width and height of the round button, unless `layout` says otherwise. Defaults to `44`. */
  size?: number;
  /** Ignores presses and tells screen readers so. Draw the icon dimmed yourself. Defaults to `false`. */
  disabled?: boolean;
}

export interface LiquidGlassContainerProps extends SharedViewProps {
  /** Merge distance in points between sibling `LiquidGlassView` elements on iOS 26+. Defaults to `0`. */
  spacing?: number;
  children?: ReactNode;
}

// MARK: - Internal Native Host Prop Shapes

interface InternalBlurHostProps extends SharedViewProps {
  blurType: string;
  blurAmount: number;
  downsampleFactor: number;
  reducedTransparencyFallbackColor: number;
  overlayColor: number | undefined;
  materialTint: number;
  materialSaturation: number;
  materialRadius: number;
  ignoreSafeArea: boolean;
  colorScheme: string;
  children?: ReactNode;
}

interface InternalProgressiveBlurHostProps extends SharedViewProps {
  blurType: string;
  blurAmount: number;
  blurRadius: number | undefined;
  direction: string;
  startOffset: number;
  downsampleFactor: number;
  reducedTransparencyFallbackColor: number;
  overlayColor: number | undefined;
  fadeOverlay: boolean;
  materialTint: number;
  materialSaturation: number;
  materialRadius: number;
  colorScheme: string;
  children?: ReactNode;
}

interface InternalVibrancyHostProps extends SharedViewProps {
  blurType: string;
  blurAmount: number;
  reducedTransparencyFallbackColor: number;
  materialTint: number;
  materialSaturation: number;
  materialRadius: number;
  colorScheme: string;
  children?: ReactNode;
}

interface InternalLiquidGlassHostProps extends SharedViewProps {
  glassType: string;
  glassTintColor: number | undefined;
  glassOpacity: number;
  isInteractive: boolean;
  reducedTransparencyFallbackColor: number;
  ignoreSafeArea: boolean;
  colorScheme: string;
  animated: boolean;
  animationDuration: number | undefined;
  fallbackBlurType: string;
  fallbackBlurAmount: number;
  materialTint: number;
  materialSaturation: number;
  materialRadius: number;
  accessibilityTitle: string | undefined;
  onPress: (() => void) | undefined;
  children?: ReactNode;
}

interface InternalLiquidGlassContainerHostProps extends SharedViewProps {
  spacing: number;
  children?: ReactNode;
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    HanzioBlurView: { view: HanzioBlurView; props: InternalBlurHostProps };
    HanzioProgressiveBlurView: {
      view: HanzioProgressiveBlurView;
      props: InternalProgressiveBlurHostProps;
    };
    HanzioVibrancyView: { view: HanzioVibrancyView; props: InternalVibrancyHostProps };
    HanzioLiquidGlassView: { view: HanzioLiquidGlassView; props: InternalLiquidGlassHostProps };
    HanzioLiquidGlassContainer: {
      view: HanzioLiquidGlassContainer;
      props: InternalLiquidGlassContainerHostProps;
    };
  }
}

let hostsInitialized = false;
let BlurViewHost: ComponentType<InternalBlurHostProps> | null = null;
let ProgressiveBlurHost: ComponentType<InternalProgressiveBlurHostProps> | null = null;
let VibrancyHost: ComponentType<InternalVibrancyHostProps> | null = null;
let LiquidGlassHost: ComponentType<InternalLiquidGlassHostProps> | null = null;
let LiquidGlassContainerHost: ComponentType<InternalLiquidGlassContainerHostProps> | null = null;

function ensureHosts(): boolean {
  if (hostsInitialized) return BlurViewHost !== null;
  hostsInitialized = true;
  if (!isNitroRuntime()) return false;

  const { registerView, viewPropsSetters } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');

  const { HanzioBlurView: NativeBlur } = require('#nitro/HanzioBlurView') as {
    HanzioBlurView: new () => HanzioBlurView;
  };
  BlurViewHost = registerView('HanzioBlurView', () => new NativeBlur(), {
    ...viewPropsSetters,
    blurType: (view, v) => {
      view.blurType = v ?? 'xlight';
    },
    blurAmount: (view, v) => {
      view.blurAmount = v ?? 10;
    },
    downsampleFactor: (view, v) => {
      view.downsampleFactor = v ?? 4;
    },
    reducedTransparencyFallbackColor: (view, v) => {
      view.reducedTransparencyFallbackColor = v ?? WHITE_RGBA;
    },
    overlayColor: (view, v) => {
      view.overlayColor = v;
    },
    materialTint: (view, v) => {
      view.materialTint = v ?? 0;
    },
    materialSaturation: (view, v) => {
      view.materialSaturation = v ?? 1;
    },
    materialRadius: (view, v) => {
      view.materialRadius = v ?? 20;
    },
    ignoreSafeArea: (view, v) => {
      view.ignoreSafeArea = v ?? true;
    },
    colorScheme: (view, v) => {
      view.colorScheme = v ?? 'system';
    },
  }) as unknown as ComponentType<InternalBlurHostProps>;

  const { HanzioProgressiveBlurView: NativeProgressive } =
    require('#nitro/HanzioProgressiveBlurView') as {
      HanzioProgressiveBlurView: new () => HanzioProgressiveBlurView;
    };
  ProgressiveBlurHost = registerView('HanzioProgressiveBlurView', () => new NativeProgressive(), {
    ...viewPropsSetters,
    blurType: (view, v) => {
      view.blurType = v ?? 'regular';
    },
    blurAmount: (view, v) => {
      view.blurAmount = v ?? 20;
    },
    blurRadius: (view, v) => {
      view.blurRadius = v;
    },
    direction: (view, v) => {
      view.direction = v ?? 'blurredTopClearBottom';
    },
    startOffset: (view, v) => {
      view.startOffset = v ?? 0;
    },
    downsampleFactor: (view, v) => {
      view.downsampleFactor = v ?? 4;
    },
    reducedTransparencyFallbackColor: (view, v) => {
      view.reducedTransparencyFallbackColor = v ?? WHITE_RGBA;
    },
    overlayColor: (view, v) => {
      view.overlayColor = v;
    },
    fadeOverlay: (view, v) => {
      view.fadeOverlay = v ?? false;
    },
    materialTint: (view, v) => {
      view.materialTint = v ?? 0;
    },
    materialSaturation: (view, v) => {
      view.materialSaturation = v ?? 1;
    },
    materialRadius: (view, v) => {
      view.materialRadius = v ?? 20;
    },
    colorScheme: (view, v) => {
      view.colorScheme = v ?? 'system';
    },
  }) as unknown as ComponentType<InternalProgressiveBlurHostProps>;

  const { HanzioVibrancyView: NativeVibrancy } = require('#nitro/HanzioVibrancyView') as {
    HanzioVibrancyView: new () => HanzioVibrancyView;
  };
  VibrancyHost = registerView('HanzioVibrancyView', () => new NativeVibrancy(), {
    ...viewPropsSetters,
    blurType: (view, v) => {
      view.blurType = v ?? 'xlight';
    },
    blurAmount: (view, v) => {
      view.blurAmount = v ?? 10;
    },
    reducedTransparencyFallbackColor: (view, v) => {
      view.reducedTransparencyFallbackColor = v ?? WHITE_RGBA;
    },
    materialTint: (view, v) => {
      view.materialTint = v ?? 0;
    },
    materialSaturation: (view, v) => {
      view.materialSaturation = v ?? 1;
    },
    materialRadius: (view, v) => {
      view.materialRadius = v ?? 20;
    },
    colorScheme: (view, v) => {
      view.colorScheme = v ?? 'system';
    },
  }) as unknown as ComponentType<InternalVibrancyHostProps>;

  const { HanzioLiquidGlassView: NativeGlass } = require('#nitro/HanzioLiquidGlassView') as {
    HanzioLiquidGlassView: new () => HanzioLiquidGlassView;
  };
  LiquidGlassHost = registerView('HanzioLiquidGlassView', () => new NativeGlass(), {
    ...viewPropsSetters,
    glassType: (view, v) => {
      view.glassType = v ?? 'clear';
    },
    glassTintColor: (view, v) => {
      view.glassTintColor = v;
    },
    glassOpacity: (view, v) => {
      view.glassOpacity = v ?? 1;
    },
    isInteractive: (view, v) => {
      view.isInteractive = v ?? true;
    },
    reducedTransparencyFallbackColor: (view, v) => {
      view.reducedTransparencyFallbackColor = v ?? WHITE_RGBA;
    },
    ignoreSafeArea: (view, v) => {
      view.ignoreSafeArea = v ?? true;
    },
    colorScheme: (view, v) => {
      view.colorScheme = v ?? 'system';
    },
    animated: (view, v) => {
      view.animated = v ?? true;
    },
    animationDuration: (view, v) => {
      view.animationDuration = v;
    },
    fallbackBlurType: (view, v) => {
      view.fallbackBlurType = v ?? 'systemUltraThinMaterialLight';
    },
    fallbackBlurAmount: (view, v) => {
      view.fallbackBlurAmount = v ?? 14;
    },
    materialTint: (view, v) => {
      view.materialTint = v ?? 0;
    },
    materialSaturation: (view, v) => {
      view.materialSaturation = v ?? 1;
    },
    materialRadius: (view, v) => {
      view.materialRadius = v ?? 22;
    },
    accessibilityTitle: (view, v) => {
      view.accessibilityTitle = v ?? '';
    },
    onPress: (view, listener) => {
      view.setOnPress(listener);
    },
  }) as unknown as ComponentType<InternalLiquidGlassHostProps>;

  const { HanzioLiquidGlassContainer: NativeGlassContainer } =
    require('#nitro/HanzioLiquidGlassContainer') as {
      HanzioLiquidGlassContainer: new () => HanzioLiquidGlassContainer;
    };
  LiquidGlassContainerHost = registerView(
    'HanzioLiquidGlassContainer',
    () => new NativeGlassContainer(),
    {
      ...viewPropsSetters,
      spacing: (view, v) => {
        view.spacing = v ?? 0;
      },
    },
  ) as unknown as ComponentType<InternalLiquidGlassContainerHostProps>;

  return true;
}

// MARK: - React Components

/** Cross-platform native backdrop blur container. */
export function BlurView({
  blurType = 'xlight',
  blurAmount = 10,
  downsampleFactor = 4,
  reducedTransparencyFallbackColor = '#FFFFFF',
  overlayColor,
  ignoreSafeArea = true,
  colorScheme,
  children,
  ...rest
}: BlurViewProps) {
  const scheme = useResolvedScheme(colorScheme);
  if (!ensureHosts() || !BlurViewHost) return null;

  const material = materialFor(blurType, scheme);
  return (
    <BlurViewHost
      {...rest}
      blurType={blurType}
      blurAmount={clampBlurAmount(blurAmount, 10)}
      downsampleFactor={clampDownsampleFactor(downsampleFactor, 4)}
      reducedTransparencyFallbackColor={colorToRgba(reducedTransparencyFallbackColor, WHITE_RGBA)}
      overlayColor={optionalColorToRgba(overlayColor)}
      materialTint={material.tintRgba}
      materialSaturation={material.saturation}
      materialRadius={material.radius}
      ignoreSafeArea={ignoreSafeArea}
      colorScheme={colorScheme ?? 'system'}
    >
      {children}
    </BlurViewHost>
  );
}

/** Cross-platform progressive (gradient) blur view using 100% public platform APIs. */
export function ProgressiveBlurView({
  blurType = 'regular',
  blurAmount = 20,
  blurRadius,
  direction = 'blurredTopClearBottom',
  startOffset = 0,
  downsampleFactor = 4,
  reducedTransparencyFallbackColor = '#FFFFFF',
  overlayColor,
  fadeOverlay = false,
  colorScheme,
  children,
  ...rest
}: ProgressiveBlurViewProps) {
  const scheme = useResolvedScheme(colorScheme);
  if (!ensureHosts() || !ProgressiveBlurHost) return null;

  const material = materialFor(blurType, scheme);
  return (
    <ProgressiveBlurHost
      {...rest}
      blurType={blurType}
      blurAmount={clampBlurAmount(blurAmount, 20)}
      blurRadius={normalizeBlurRadius(blurRadius)}
      direction={normalizeDirection(direction)}
      startOffset={clampStartOffset(startOffset)}
      downsampleFactor={clampDownsampleFactor(downsampleFactor, 4)}
      reducedTransparencyFallbackColor={colorToRgba(reducedTransparencyFallbackColor, WHITE_RGBA)}
      overlayColor={optionalColorToRgba(overlayColor)}
      fadeOverlay={fadeOverlay}
      materialTint={material.tintRgba}
      materialSaturation={material.saturation}
      materialRadius={material.radius}
      colorScheme={colorScheme ?? 'system'}
    >
      {children}
    </ProgressiveBlurHost>
  );
}

/** Native iOS `UIVibrancyEffect` container (falls back to backdrop blur on Android). */
export function VibrancyView({
  blurType = 'xlight',
  blurAmount = 10,
  reducedTransparencyFallbackColor = '#FFFFFF',
  colorScheme,
  children,
  ...rest
}: VibrancyViewProps) {
  const scheme = useResolvedScheme(colorScheme);
  if (!ensureHosts() || !VibrancyHost) return null;

  const material = materialFor(blurType, scheme);
  return (
    <VibrancyHost
      {...rest}
      blurType={blurType}
      blurAmount={clampBlurAmount(blurAmount, 10)}
      reducedTransparencyFallbackColor={colorToRgba(reducedTransparencyFallbackColor, WHITE_RGBA)}
      materialTint={material.tintRgba}
      materialSaturation={material.saturation}
      materialRadius={material.radius}
      colorScheme={colorScheme ?? 'system'}
    >
      {children}
    </VibrancyHost>
  );
}

/**
 * Cross-platform Liquid Glass view:
 * - iOS 26+: native `UIGlassEffect` (merges automatically inside {@link LiquidGlassContainer})
 * - Android 13+ (API 33+): GPU AGSL `RuntimeShader` glass refraction lens + blur
 * - Older iOS / Android: automatic frosted backdrop blur fallback
 */
export function LiquidGlassView({
  glassType = 'clear',
  glassTintColor,
  glassOpacity = 1.0,
  isInteractive = true,
  reducedTransparencyFallbackColor = '#FFFFFF',
  ignoreSafeArea = true,
  colorScheme = 'system',
  animated = true,
  animationDuration,
  fallbackBlurType,
  fallbackBlurAmount,
  onPress,
  accessibilityLabel,
  children,
  ...rest
}: LiquidGlassViewProps) {
  const resolvedScheme = useResolvedScheme(
    colorScheme === 'light' || colorScheme === 'dark' ? colorScheme : undefined,
  );
  if (!ensureHosts() || !LiquidGlassHost) return null;

  const defaults = defaultFallbackBlurForGlass(glassType, resolvedScheme);
  const resolvedFallbackType = fallbackBlurType ?? defaults.blurType;
  const resolvedFallbackAmount = clampBlurAmount(fallbackBlurAmount, defaults.blurAmount);
  const material = materialFor(resolvedFallbackType, resolvedScheme);

  return (
    <LiquidGlassHost
      {...rest}
      glassType={glassType}
      glassTintColor={optionalColorToRgba(glassTintColor)}
      glassOpacity={clampGlassOpacity(glassOpacity)}
      isInteractive={isInteractive}
      reducedTransparencyFallbackColor={colorToRgba(reducedTransparencyFallbackColor, WHITE_RGBA)}
      ignoreSafeArea={ignoreSafeArea}
      colorScheme={colorScheme}
      animated={animated}
      animationDuration={
        animationDuration !== undefined && Number.isFinite(animationDuration)
          ? Math.max(0, animationDuration) / 1000
          : undefined
      }
      fallbackBlurType={resolvedFallbackType}
      fallbackBlurAmount={resolvedFallbackAmount}
      materialTint={material.tintRgba}
      materialSaturation={material.saturation}
      materialRadius={material.radius}
      accessibilityTitle={accessibilityLabel}
      onPress={onPress}
    >
      {children}
    </LiquidGlassHost>
  );
}

/**
 * Round Liquid Glass button for an icon. The glass reacts to the finger, and buttons inside a
 * {@link LiquidGlassContainer} merge on iOS 26+. For a text button, pass
 * `layout={{ width: undefined, paddingHorizontal: 18 }}`.
 */
export function LiquidGlassButton({
  size = 44,
  disabled = false,
  glassType = 'regular',
  layout,
  style,
  ...rest
}: LiquidGlassButtonProps) {
  return (
    <LiquidGlassView
      {...rest}
      isUserInteractionEnabled={disabled ? false : rest.isUserInteractionEnabled}
      glassType={glassType}
      layout={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', ...layout }}
      style={{ cornerRadius: glassButtonCornerRadius(layout?.height, size), ...style }}
    />
  );
}

/**
 * Merges sibling {@link LiquidGlassView} children on iOS 26+ via `UIGlassContainerEffect`.
 * On older iOS and Android, renders a transparent layout container.
 */
export function LiquidGlassContainer({
  spacing = 0,
  children,
  ...rest
}: LiquidGlassContainerProps) {
  if (!ensureHosts() || !LiquidGlassContainerHost) return null;

  return (
    <LiquidGlassContainerHost
      {...rest}
      spacing={Number.isFinite(spacing) ? Math.max(0, spacing) : 0}
    >
      {children}
    </LiquidGlassContainerHost>
  );
}

export default BlurView;
