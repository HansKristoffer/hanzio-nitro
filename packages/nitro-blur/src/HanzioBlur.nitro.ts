import { Android, iOS, type HybridObject } from 'nitro-core';
import type { View } from 'nitro-ui-renderer/hybrids';

export * from '#nitro/HanzioBlurTools';
export * from '#nitro/HanzioBlurView';
export * from '#nitro/HanzioProgressiveBlurView';
export * from '#nitro/HanzioVibrancyView';
export * from '#nitro/HanzioLiquidGlassView';
export * from '#nitro/HanzioLiquidGlassContainer';

/** Native runtime capability queries for blur and Liquid Glass. */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioBlurTools' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioBlurTools' } })
export declare class HanzioBlurTools extends HybridObject {
  public constructor();
  /** True on iOS 26+ (without compatibility opt-out) and Android 13+ (API 33+ AGSL shader). */
  isLiquidGlassAvailable(): boolean;
  /** True when the user enabled Reduce Transparency on iOS; always false on Android. */
  isReduceTransparencyEnabled(): boolean;
  /** Native host platform identifier: `'ios'` or `'android'`. */
  getPlatform(): string;
}

/**
 * Native backdrop blur view (`UIVisualEffectView` on iOS, `RenderEffect` GPU blur on Android 12+,
 * downsampled StackBlur on Android <12).
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioBlurView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioBlurView' } })
export declare class HanzioBlurView extends View {
  public constructor();
  blurType: string;
  blurAmount: number;
  downsampleFactor: number;
  /** 0xRRGGBBAA color used when iOS Reduce Transparency is active. */
  reducedTransparencyFallbackColor: number;
  /** Optional 0xRRGGBBAA overlay tint drawn above the blur and below children. */
  overlayColor: number | undefined;
  /** Calibrated full-strength material tint (0xRRGGBBAA) for Android parity. */
  materialTint: number;
  /** Calibrated full-strength backdrop saturation multiplier for Android parity. */
  materialSaturation: number;
  /** Calibrated full-strength blur sigma in dp for Android parity. */
  materialRadius: number;
  ignoreSafeArea: boolean;
  /** Optional light/dark override (`'light' | 'dark' | 'system'`) for adaptive blur types. */
  colorScheme: string;
}

/**
 * Progressive/gradient blur view using public stepped masked blur bands on iOS
 * and masked `RenderEffect` bands on Android 12+ (gradient-masked bitmap blur on Android <12).
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioProgressiveBlurView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioProgressiveBlurView' } })
export declare class HanzioProgressiveBlurView extends View {
  public constructor();
  blurType: string;
  blurAmount: number;
  /** Peak blur radius in dp on Android, replacing the one `blurAmount` gives. Unused on iOS. */
  blurRadius: number | undefined;
  direction: string;
  startOffset: number;
  downsampleFactor: number;
  reducedTransparencyFallbackColor: number;
  overlayColor: number | undefined;
  /** Fades `overlayColor` along the blur gradient instead of filling the whole view. */
  fadeOverlay: boolean;
  materialTint: number;
  materialSaturation: number;
  materialRadius: number;
  colorScheme: string;
}

/**
 * Native vibrancy container (`UIVibrancyEffect` inside `UIVisualEffectView` on iOS;
 * degrades cleanly to backdrop blur on Android).
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioVibrancyView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioVibrancyView' } })
export declare class HanzioVibrancyView extends View {
  public constructor();
  blurType: string;
  blurAmount: number;
  reducedTransparencyFallbackColor: number;
  materialTint: number;
  materialSaturation: number;
  materialRadius: number;
  colorScheme: string;
}

/**
 * Cross-platform Liquid Glass view: native `UIGlassEffect` on iOS 26+, AGSL `RuntimeShader`
 * lens on Android 13+, and automatic backdrop blur fallback on older OS versions.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioLiquidGlassView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioLiquidGlassView' } })
export declare class HanzioLiquidGlassView extends View {
  public constructor();
  glassType: string;
  /** Optional 0xRRGGBBAA tint applied to the glass surface. */
  glassTintColor: number | undefined;
  glassOpacity: number;
  isInteractive: boolean;
  reducedTransparencyFallbackColor: number;
  ignoreSafeArea: boolean;
  colorScheme: string;
  animated: boolean;
  /** Duration in seconds for iOS 26+ glass transitions; undefined uses UIKit default. */
  animationDuration: number | undefined;
  fallbackBlurType: string;
  fallbackBlurAmount: number;
  materialTint: number;
  materialSaturation: number;
  materialRadius: number;
  /** Screen reader label, read while a press listener is set. */
  accessibilityTitle: string;
  /** Makes the glass a native button. Pass undefined to turn it back into a plain view. */
  setOnPress(listener?: () => void): void;
}

/**
 * Merging container for sibling `LiquidGlassView` elements (`UIGlassContainerEffect` on iOS 26+,
 * plain transparent container on older iOS and Android).
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioLiquidGlassContainer' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioLiquidGlassContainer' } })
export declare class HanzioLiquidGlassContainer extends View {
  public constructor();
  spacing: number;
}
