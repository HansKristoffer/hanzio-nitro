import { describe, expect, test } from 'bun:test';
import { getVideoViewHost, VideoView } from './index';

describe('@hanskristoffer/nitro-video', () => {
  test('returns null host outside native Nitro runtime without throwing', () => {
    expect(getVideoViewHost()).toBeNull();
    expect(typeof VideoView).toBe('function');
  });
});
