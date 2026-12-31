// tests/unit/cli/exec-fast-argv.test.ts
//
// Strict argv parser for the exec fast path: only the plain real-run form
// parses; every deviation returns `null` so Commander keeps the contract.
// Dimensions covered: behavior.
// Omitted: render (no output), integration (pure function), a11y (no text).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { parseExecFastArgv } from '../../../src/cli/exec-fast-argv.js';

declareDimensions(
  'tests/unit/cli/exec-fast-argv.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the parser returns a value only and prints nothing' },
    { dim: 'integration', reason: 'the parser is a pure function over argv strings' },
    { dim: 'a11y', reason: 'no human-facing text or exit code is produced here' }
  ]
);

describe('(behavior) strict argv parsing', () => {
  it('when the argv is the plain real-run form, should parse all allowed options', () => {
    // given: plain and --opt=value argv forms
    // when: the fast-path parser runs
    // then: options parse with runner defaulting to auto and json false
    expect(parseExecFastArgv(['exec', '--manifest', 'm.json'])).toEqual({
      manifest: 'm.json',
      runner: 'auto',
      json: false
    });
    expect(
      parseExecFastArgv([
        'exec',
        '--manifest=m.json',
        '--project=/tmp/p',
        '--jobs=4',
        '--runner=go',
        '--json'
      ])
    ).toEqual({ manifest: 'm.json', project: '/tmp/p', jobs: 4, runner: 'go', json: true });
  });

  it('when any deviating token is present, should return null to fall back', () => {
    // given: argv shapes outside the plain real-run form
    // when: the fast-path parser runs
    // then: each returns null so Commander handles it unchanged
    const invalid: string[][] = [
      ['exec', '--help'],
      ['exec', '-h'],
      ['exec', '--manifest', 'm.json', '--dry-run'],
      ['exec', '--manifest', 'm.json', '--bogus'],
      ['exec', '--manifest', 'm.json', 'extra'],
      ['exec', '--'],
      ['exec', '--manifest', 'm.json', '--manifest', 'n.json'],
      ['exec', '--manifest', 'm.json', '--jobs', '0'],
      ['exec', '--manifest', 'm.json', '--jobs', '33'],
      ['exec', '--manifest', 'm.json', '--jobs', 'abc'],
      ['exec', '--manifest', 'm.json', '--runner', 'python'],
      ['exec', '--manifest'],
      ['exec', '--json'],
      ['exec', '--json=1', '--manifest', 'm.json'],
      ['--verbose', 'exec', '--manifest', 'm.json']
    ];
    for (const argv of invalid) expect(parseExecFastArgv(argv)).toBeNull();
  });
});
