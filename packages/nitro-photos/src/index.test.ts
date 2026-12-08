import { describe, expect, test } from 'bun:test';
import { pickPhoto } from './index';

describe('@hanskristoffer/nitro-photos', () => {
  test('resolves to undefined outside native Nitro runtime', async () => {
    expect(await pickPhoto({ quality: 0.8 })).toBeUndefined();
  });
});
