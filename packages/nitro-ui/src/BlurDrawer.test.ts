import { describe, expect, test } from 'bun:test';
import { drawerOptions } from './BlurDrawer';
import { BlurDrawer, useBlurDrawer } from './index';

describe('BlurDrawer', () => {
  test('does not load a native view or renderer in Bun', () => {
    expect(BlurDrawer({ drawer: null })).toBeNull();
    expect(typeof useBlurDrawer).toBe('function');
  });

  test('defaults to full-width gestures, adaptive tint and native slide distance', () => {
    const options = drawerOptions({ drawer: null }, false, 0, false);
    expect(options).toEqual({
      isOpen: false,
      eventCount: 0,
      fromRight: false,
      gestureEnabled: true,
      edgeWidth: -1,
      slideDistance: -1,
      blurRadius: 24,
      blurFalloff: 0.3,
      tintNear: '#c8c8c9b3',
      tintFar: '#ffffff59',
      bottomFade: 0,
      overKeyboard: true,
      closeOnPressOutside: true,
    });
    const dark = drawerOptions({ drawer: null }, false, 0, true);
    expect(dark.tintNear).toBe('#0c0c0dc7');
    expect(drawerOptions({ drawer: null, tint: 'light' }, false, 0, true)).toEqual(options);
    expect(drawerOptions({ drawer: null, tint: 'dark' }, false, 0, false)).toEqual(dark);
  });

  test('sends the controlled target with its gesture acknowledgement and preserves opt-outs', () => {
    const options = drawerOptions({
      drawer: null,
      side: 'right',
      gestureEnabled: false,
      edgeWidth: 18,
      slideDistance: 60,
      blurRadius: 0,
      blurFalloff: 0,
      bottomFade: 84,
      tint: { near: '#222a', far: '#2220' },
      overKeyboard: false,
      closeOnPressOutside: false,
    }, true, 3, true);
    expect(options).toEqual({
      isOpen: true,
      eventCount: 3,
      fromRight: true,
      gestureEnabled: false,
      edgeWidth: 18,
      slideDistance: 60,
      blurRadius: 0,
      blurFalloff: 0,
      tintNear: '#222a',
      tintFar: '#2220',
      bottomFade: 84,
      overKeyboard: false,
      closeOnPressOutside: false,
    });
  });

  test('keeps invalid geometry out of the spring and blur calculations', () => {
    const options = drawerOptions({
      drawer: null,
      slideDistance: 0,
      edgeWidth: -5,
      bottomFade: Infinity,
      blurRadius: NaN,
      blurFalloff: 2,
    }, false, 2, false);
    expect(options).toMatchObject({
      isOpen: false,
      eventCount: 2,
      slideDistance: -1,
      edgeWidth: 0,
      bottomFade: 0,
      blurRadius: 24,
      blurFalloff: 1,
    });

    expect(drawerOptions({
      drawer: null,
      edgeWidth: 'full',
      slideDistance: -12,
      blurRadius: -4,
      blurFalloff: -0.5,
    }, false, 0, true)).toMatchObject({
      edgeWidth: -1,
      slideDistance: -1,
      blurRadius: 0,
      blurFalloff: 0,
    });
    expect(drawerOptions({ drawer: null, edgeWidth: 0 }, false, 0, false).edgeWidth).toBe(0);
  });
});
