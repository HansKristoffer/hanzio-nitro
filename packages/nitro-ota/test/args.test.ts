import { describe, expect, test } from 'bun:test';
import { intFlag, parseCommandLine, requirePlatform, requirePlatforms } from '../src/cli/args';

describe('nitro-ota command line', () => {
  test('reads values and switches', () => {
    const args = ['publish', '--platform', 'ios', '--rollout=10', '--mandatory', '--message=-5 bugs'];
    const { command, flags } = parseCommandLine(args);

    expect(command).toBe('publish');
    expect(requirePlatform(flags)).toBe('ios');
    expect(intFlag(flags, 'rollout')).toBe(10);
    expect(flags).toMatchObject({ mandatory: true, message: '-5 bugs' });
  });

  test('stops on anything it does not understand, instead of publishing without it', () => {
    for (const args of [
      ['--rolout', '10'],
      ['--dry-run=1'],
      ['--rollout'],
      ['--keep-tracks', '3'],
      ['ios'],
    ]) {
      expect(() => parseCommandLine(['publish', '--platform', 'ios', ...args])).toThrow(/^publish: /);
    }
    expect(() => parseCommandLine(['publsh'])).toThrow(/Unknown nitro-ota command "publsh"/);
    expect(() => intFlag({ rollout: '10%' }, 'rollout')).toThrow(/integer/);
    expect(() => requirePlatforms({ platforms: 'ios,androd' })).toThrow(/"androd"/);
    expect(requirePlatforms({})).toEqual(['ios', 'android']);
  });

  test('asking for help never runs the command', () => {
    for (const args of [[], ['help'], ['--help'], ['publish', '--platform', 'ios', '--help'], ['prune', '-h']]) {
      expect(parseCommandLine(args).command).toBe('help');
    }
  });

  test('parses init flags strictly', () => {
    const { command, flags } = parseCommandLine([
      'init',
      '--app',
      'geysier',
      '--base-url',
      'https://ota.geysier.com',
      '--keys-dir',
      './keys',
      '--initial-major',
      '2',
      '--no-preview-key',
    ]);
    expect(command).toBe('init');
    expect(intFlag(flags, 'initial-major')).toBe(2);
    expect(flags).toMatchObject({
      app: 'geysier',
      'base-url': 'https://ota.geysier.com',
      'no-preview-key': true,
    });
    expect(() => parseCommandLine(['init', '--bogus'])).toThrow(/^init: /);
  });

  test('parses doctor flags strictly', () => {
    const { command, flags } = parseCommandLine(['doctor', '--offline', '--json']);
    expect(command).toBe('doctor');
    expect(flags).toMatchObject({ offline: true, json: true });
    expect(() => parseCommandLine(['doctor', '--nope'])).toThrow(/^doctor: /);
  });
});
