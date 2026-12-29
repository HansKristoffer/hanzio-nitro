import { afterEach, describe, expect, test } from 'bun:test';
import BlurViewDefault, {
  ADAPTIVE_BLUR_TYPES,
  BlurView,
  clampBlurAmount,
  clampDownsampleFactor,
  clampGlassOpacity,
  clampStartOffset,
  colorToRgba,
  defaultFallbackBlurForGlass,
  easeGradientStops,
  flattenColorOverBackground,
  getBlurCapabilities,
  glassButtonCornerRadius,
  isLiquidGlassAvailable,
  isReduceTransparencyEnabled,
  LiquidGlassButton,
  LiquidGlassContainer,
  LiquidGlassView,
  materialFor,
  normalizeBlurRadius,
  normalizeDirection,
  optionalColorToRgba,
  parseColorToRgba,
  ProgressiveBlurView,
  resetBlurCapabilitiesForTesting,
  setBlurCapabilitiesForTesting,
  VibrancyView,
  type BlurType,
  type ProgressiveBlurDirection,
} from './index';

describe('@hanskristoffer/nitro-blur', () => {
  afterEach(() => {
    resetBlurCapabilitiesForTesting();
  });

  test('exports all components and helpers cleanly outside Nitro runtime', () => {
    expect(BlurViewDefault).toBe(BlurView);
    expect(typeof BlurView).toBe('function');
    expect(typeof ProgressiveBlurView).toBe('function');
    expect(typeof VibrancyView).toBe('function');
    expect(typeof LiquidGlassView).toBe('function');
    expect(typeof LiquidGlassButton).toBe('function');
    expect(typeof LiquidGlassContainer).toBe('function');
    expect(BlurView({})).toBeNull();
    expect(ProgressiveBlurView({})).toBeNull();
    expect(VibrancyView({})).toBeNull();
    expect(LiquidGlassView({})).toBeNull();
    expect(LiquidGlassContainer({})).toBeNull();
  });

  test('capability queries default safely outside Nitro runtime and honor test overrides', () => {
    expect(isLiquidGlassAvailable()).toBe(false);
    expect(isReduceTransparencyEnabled()).toBe(false);
    expect(getBlurCapabilities()).toEqual({
      liquidGlass: false,
      reduceTransparency: false,
      platform: 'unknown',
    });

    setBlurCapabilitiesForTesting({
      liquidGlass: true,
      reduceTransparency: true,
      platform: 'ios',
    });
    expect(isLiquidGlassAvailable()).toBe(true);
    expect(isReduceTransparencyEnabled()).toBe(true);
    expect(getBlurCapabilities()).toEqual({
      liquidGlass: true,
      reduceTransparency: true,
      platform: 'ios',
    });

    resetBlurCapabilitiesForTesting();
    expect(isLiquidGlassAvailable()).toBe(false);
  });

  test('resolves all 21 iOS blur types with adaptive light/dark material tokens', () => {
    const allTypes: BlurType[] = [
      'xlight',
      'light',
      'dark',
      'extraDark',
      'regular',
      'prominent',
      'systemUltraThinMaterial',
      'systemThinMaterial',
      'systemMaterial',
      'systemThickMaterial',
      'systemChromeMaterial',
      'systemUltraThinMaterialLight',
      'systemThinMaterialLight',
      'systemMaterialLight',
      'systemThickMaterialLight',
      'systemChromeMaterialLight',
      'systemUltraThinMaterialDark',
      'systemThinMaterialDark',
      'systemMaterialDark',
      'systemThickMaterialDark',
      'systemChromeMaterialDark',
    ];

    for (const type of allTypes) {
      const light = materialFor(type, 'light');
      const dark = materialFor(type, 'dark');
      expect(light.radius).toBeGreaterThan(0);
      expect(dark.radius).toBeGreaterThan(0);
      expect(light.tintRgba).toBeGreaterThanOrEqual(0);
      expect(dark.tintRgba).toBeGreaterThanOrEqual(0);
    }

    // Adaptive materials change tint between light and dark schemes.
    for (const adaptive of ADAPTIVE_BLUR_TYPES) {
      expect(materialFor(adaptive, 'light').tint).not.toBe(materialFor(adaptive, 'dark').tint);
    }

    // Pinned materials remain identical regardless of scheme.
    expect(materialFor('xlight', 'light')).toEqual(materialFor('xlight', 'dark'));
    expect(materialFor('dark', 'light')).toEqual(materialFor('dark', 'dark'));
    expect(materialFor('extraDark', 'light')).toEqual(
      materialFor('systemThickMaterialDark', 'dark'),
    );

    // Unknown types fall back to xlight.
    expect(materialFor('nonexistent', 'dark')).toEqual(materialFor('xlight', 'light'));
  });

  test('parses CSS hex, rgb/rgba, hsl/hsla, named colors, and 0xRRGGBBAA numbers', () => {
    expect(parseColorToRgba('#fff')).toBe(0xffffffff);
    expect(parseColorToRgba('#0f8a')).toBe(0x00ff88aa);
    expect(parseColorToRgba('#1c1c1c')).toBe(0x1c1c1cff);
    expect(parseColorToRgba('#1C1C1CBA')).toBe(0x1c1c1cba);
    expect(parseColorToRgba('rgb(255, 0, 128)')).toBe(0xff0080ff);
    expect(parseColorToRgba('rgba(255, 255, 255, 0.5)')).toBe(0xffffff80);
    expect(parseColorToRgba('hsl(0, 100%, 50%)')).toBe(0xff0000ff);
    expect(parseColorToRgba('hsla(120, 100%, 50%, 0.5)')).toBe(0x00ff0080);
    expect(parseColorToRgba('transparent')).toBe(0x00000000);
    expect(parseColorToRgba('white')).toBe(0xffffffff);
    expect(parseColorToRgba(0x11223344)).toBe(0x11223344);
    expect(parseColorToRgba(-1)).toBeNull();
    expect(parseColorToRgba(0x1_0000_0000)).toBeNull();
    expect(parseColorToRgba(1.5)).toBeNull();
    expect(parseColorToRgba(Number.NaN)).toBeNull();
    expect(parseColorToRgba('not-a-color')).toBeNull();

    expect(colorToRgba(undefined, 0xffffffff)).toBe(0xffffffff);
    expect(colorToRgba(-1, 0x123456ff)).toBe(0x123456ff);
    expect(colorToRgba('invalid', 0x123456ff)).toBe(0x123456ff);
    expect(optionalColorToRgba(undefined)).toBeUndefined();
    expect(optionalColorToRgba('#007aff80')).toBe(0x007aff80);

    // OKLCH color parsing (CSS Color 4 / Tailwind v4 tokens)
    expect(parseColorToRgba('oklch(1 0 0)')).toBe(0xffffffff);
    expect(parseColorToRgba('oklch(0 0 0)')).toBe(0x000000ff);
    expect(parseColorToRgba('oklch(100% 0% 0 / 50%)')).toBe(0xffffff80);
    expect(parseColorToRgba('oklch(0.627955 0.257683 29.233885)')).toBe(0xff0000ff);
    expect(parseColorToRgba('oklch(bad)')).toBeNull();

    // Linear-light alpha compositing for opaque fallbacks:
    // 50% white over black in linear sRGB encodes to ~#bcbcbc (188), not gamma-biased #808080 (128).
    const halfWhiteOverBlack = flattenColorOverBackground('#ffffff80', '#000000');
    expect(halfWhiteOverBlack).not.toBeNull();
    const r = (halfWhiteOverBlack! >>> 24) & 0xff;
    expect(r).toBeGreaterThan(180);
    expect(r).toBeLessThan(195);
    expect(halfWhiteOverBlack! & 0xff).toBe(0xff);
    expect(flattenColorOverBackground('#ff0000ff', '#000000')).toBe(0xff0000ff);
    expect(flattenColorOverBackground('#ff000000', '#123456')).toBe(0x123456ff);
    expect(flattenColorOverBackground('invalid', '#000000')).toBeNull();

    // Cubic-eased multi-stop gradient (avoids Mach-band seams)
    const stops = easeGradientStops('#000000ff', '#00000000', 5);
    expect(stops).toHaveLength(5);
    expect(stops[0]).toEqual({ color: 0x000000ff, location: 0 });
    expect(stops[4]).toEqual({ color: 0x00000000, location: 1 });
    // At t = 0.25, easeInOutCubic(0.25) = 0.0625, so alpha stays close to 255 (not linear 191).
    expect(stops[1]!.color & 0xff).toBeGreaterThan(230);
    expect(easeGradientStops('bad', '#000000')).toEqual([]);
  });

  test('clamps numeric inputs and normalizes progressive directions and glass fallbacks', () => {
    expect(clampBlurAmount(-10, 10)).toBe(0);
    expect(clampBlurAmount(250, 10)).toBe(100);
    expect(clampBlurAmount(Number.NaN, 15)).toBe(15);

    // undefined means "use blurAmount", so a bad value must not become 0 and remove the blur.
    expect(normalizeBlurRadius(undefined)).toBeUndefined();
    expect(normalizeBlurRadius(Number.NaN)).toBeUndefined();
    expect(normalizeBlurRadius(-4)).toBe(0);
    expect(normalizeBlurRadius(40)).toBe(40);

    expect(glassButtonCornerRadius(undefined, 44)).toBe(22);
    expect(glassButtonCornerRadius(56, 44)).toBe(28);
    expect(glassButtonCornerRadius('50%', 44)).toBe(22);

    expect(clampStartOffset(-0.5)).toBe(0);
    expect(clampStartOffset(1.8)).toBe(1);
    expect(clampStartOffset(0.35)).toBe(0.35);

    expect(clampDownsampleFactor(0)).toBe(1);
    expect(clampDownsampleFactor(99)).toBe(16);
    expect(clampDownsampleFactor(4.4)).toBe(4);

    expect(clampGlassOpacity(-1)).toBe(0);
    expect(clampGlassOpacity(2)).toBe(1);
    expect(clampGlassOpacity(0.75)).toBe(0.75);

    const directions: ProgressiveBlurDirection[] = [
      'blurredTopClearBottom',
      'blurredBottomClearTop',
      'blurredCenterClearTopAndBottom',
      'blurredLeftToClearRight',
      'blurredRightToClearLeft',
      'blurredTopAndBottomClearCenter',
    ];
    for (const dir of directions) {
      expect(normalizeDirection(dir)).toBe(dir);
    }
    expect(normalizeDirection('bogus')).toBe('blurredTopClearBottom');

    expect(defaultFallbackBlurForGlass('regular', 'dark')).toEqual({
      blurType: 'systemMaterialDark',
      blurAmount: 24,
    });
    expect(defaultFallbackBlurForGlass('clear', 'light')).toEqual({
      blurType: 'systemUltraThinMaterialLight',
      blurAmount: 14,
    });
    expect(defaultFallbackBlurForGlass('none', 'light').blurAmount).toBe(0);
  });
});
