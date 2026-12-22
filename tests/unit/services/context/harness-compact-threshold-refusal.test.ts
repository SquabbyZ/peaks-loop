// tests/unit/services/context/harness-compact-threshold-refusal.test.ts
//
// Sentence coverage for both threshold refusal describers: every percent
// reason, every window reason, the out-of-range on-disk/empty-slot frames, the
// human-vs-peaks-owned remedy split, and the bounded raw-note fallback.
//
// Dimensions covered: behavior, render, a11y.
// Omitted:
//   integration — the describers are pure over a supplied result object; no
//                 fs, subprocess, network or env boundary is touched

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  describePercentRefusal,
  describeWindowRefusal
} from '../../../../src/services/context/harness-compact-threshold-refusal.js';
import type { HarnessCompactThresholdResult } from '../../../../src/services/context/harness-compact-threshold-ensure.js';
import type { HarnessPercentOwnership } from '../../../../src/services/context/harness-compact-threshold-config.js';
import {
  HARNESS_WINDOW_MAX_TOKENS,
  HARNESS_WINDOW_MIN_TOKENS
} from '../../../../src/services/context/harness-window-config.js';

declareDimensions(
  'tests/unit/services/context/harness-compact-threshold-refusal.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure sentence functions over caller-supplied result objects; no boundary'
    }
  ]
);

const SETTINGS = '/tmp/project/.claude/settings.local.json';

interface ResultOverrides {
  readonly percentReason?: string;
  readonly windowReason?: string;
  readonly percent?: number | null;
  readonly requestedPercent?: number | null;
  readonly previousPercent?: number | null;
  readonly previousRawNote?: string;
  readonly ownership?: HarnessPercentOwnership;
  readonly windowRequestedTokens?: number | null;
  readonly windowPreviousRawNote?: string;
}

function thresholdResult(overrides: ResultOverrides = {}): HarnessCompactThresholdResult {
  return {
    settingsPath: SETTINGS,
    window: {
      settingsPath: SETTINGS,
      key: 'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
      action: 'skipped',
      ...(overrides.windowReason !== undefined ? { reason: overrides.windowReason } : {}),
      tokens: null,
      previousTokens: null,
      requestedTokens:
        overrides.windowRequestedTokens !== undefined ? overrides.windowRequestedTokens : null,
      ...(overrides.windowPreviousRawNote !== undefined
        ? { previousRawNote: overrides.windowPreviousRawNote }
        : {}),
      peakWritten: false
    },
    percent: {
      settingsPath: SETTINGS,
      key: 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE',
      action: 'skipped',
      ...(overrides.percentReason !== undefined ? { reason: overrides.percentReason } : {}),
      wrote: false,
      percent: overrides.percent !== undefined ? overrides.percent : null,
      requestedPercent:
        overrides.requestedPercent !== undefined ? overrides.requestedPercent : null,
      previousPercent: overrides.previousPercent !== undefined ? overrides.previousPercent : null,
      ...(overrides.previousRawNote !== undefined
        ? { previousRawNote: overrides.previousRawNote }
        : {}),
      ownership: overrides.ownership ?? 'none',
      peakWritten: false
    }
  };
}

describe('render — percent refusal reasons', () => {
  it('when the percent opted out, should name the re-enable command', () => {
    // given: a percent result whose reason is opted-out
    // when: describePercentRefusal runs
    // then: it explains the opt-out and the re-enable flag
    const sentence = describePercentRefusal(thresholdResult({ percentReason: 'opted-out' }));

    expect(sentence).toBe(
      'Harness threshold not managed (opted-out) — `peaks compact harness-window --reenable` re-enables both knobs.'
    );
  });

  it('when the project root is the home directory, should name the settings path and the fix', () => {
    // given: a percent result refused for unsafe-project-root
    // when: describePercentRefusal runs
    // then: the sentence carries the settings path and tells the user to run init in a project
    const sentence = describePercentRefusal(
      thresholdResult({ percentReason: 'unsafe-project-root' })
    );

    expect(sentence).toContain(SETTINGS);
    expect(sentence).toContain("user's home directory");
    expect(sentence).toContain('Run init from inside a project.');
  });

  it('when the settings file is unreadable or symlinked, should state the matching cause', () => {
    // given: percent results refused for unreadable-settings and symlinked-settings
    // when: describePercentRefusal runs for each
    // then: each names the settings path and the specific refusal
    const unreadable = describePercentRefusal(
      thresholdResult({ percentReason: 'unreadable-settings' })
    );
    const symlinked = describePercentRefusal(
      thresholdResult({ percentReason: 'symlinked-settings' })
    );

    expect(unreadable).toContain(SETTINGS);
    expect(unreadable).toContain('not a JSON object peaks-loop can safely edit');
    expect(symlinked).toContain(SETTINGS);
    expect(symlinked).toContain('symlink (or a Windows junction)');
    expect(symlinked).toContain('Replace the link with a real file');
  });

  it('when an unknown percent reason is supplied, should fall back to a token-free sentence', () => {
    // given: a future percent reason not handled by the switch
    // when: describePercentRefusal runs
    // then: the default clause renders the reason inside parentheses
    const sentence = describePercentRefusal(thresholdResult({ percentReason: 'future-reason' }));

    expect(sentence).toBe('Harness threshold not managed (future-reason).');
  });
});

describe('render — file-held percent refusal frames and remedies', () => {
  it('when an out-of-range value is on disk for a human, should describe the value and human remedy', () => {
    // given: a human-owned 150 on disk judged out-of-range
    // when: describePercentRefusal runs
    // then: the sentence quotes the file value and leaves the fix to the user
    const sentence = describePercentRefusal(
      thresholdResult({
        percentReason: 'out-of-range',
        requestedPercent: 150,
        previousPercent: null,
        previousRawNote: 'the number 150',
        ownership: 'human'
      })
    );

    expect(sentence).toContain(
      `${SETTINGS} carries the number 150 as CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`
    );
    expect(sentence).toContain('outside the 1..100 percent the harness accepts');
    expect(sentence).toContain("This value is yours, not peaks-loop's");
    expect(sentence).toContain(
      'set CLAUDE_AUTOCOMPACT_PCT_OVERRIDE to a whole number in the 1..100 band'
    );
    expect(sentence).not.toContain('--reset');
  });

  it('when an out-of-range value is on disk for peaks, should offer the reset remedy', () => {
    // given: a peaks-owned on-disk value judged out-of-range
    // when: describePercentRefusal runs
    // then: the remedy names both the manual set and the reset command
    const sentence = describePercentRefusal(
      thresholdResult({
        percentReason: 'out-of-range',
        previousPercent: null,
        previousRawNote: 'the number 0',
        ownership: 'peaks-corrupt'
      })
    );

    expect(sentence).toContain('carries the number 0 as CLAUDE_AUTOCOMPACT_PCT_OVERRIDE');
    expect(sentence).toContain(
      'Set CLAUDE_AUTOCOMPACT_PCT_OVERRIDE to a whole number in the 1..100 band, or `peaks compact harness-window --reset` to clear what peaks-loop wrote.'
    );
  });

  it('when the requested percent is out of range and no value is on disk, should name the request', () => {
    // given: an empty percent slot and a requested 0
    // when: describePercentRefusal runs
    // then: the sentence names 0 as outside the band and omits the file-value frame
    const sentence = describePercentRefusal(
      thresholdResult({
        percentReason: 'out-of-range',
        requestedPercent: 0,
        previousPercent: null
      })
    );

    expect(sentence).toBe(
      'Harness threshold not managed: 0 is outside the 1..100 percent the harness accepts.'
    );
  });

  it('when a file-held percent belongs to a human or peaks, should choose the matching remedy branch', () => {
    // given: not-peaks-owned with a parsed previous percent for human, and an
    //        unreadable-percent with an empty slot for peaks
    // when: describePercentRefusal runs for each
    // then: each frame ends with its ownership-specific remedy
    const humanTakenOver = describePercentRefusal(
      thresholdResult({
        percentReason: 'not-peaks-owned',
        previousPercent: 80,
        ownership: 'human'
      })
    );
    const peaksEmpty = describePercentRefusal(
      thresholdResult({
        percentReason: 'unreadable-percent',
        previousPercent: null,
        ownership: 'peaks'
      })
    );

    expect(humanTakenOver).toContain(
      `${SETTINGS} already carries a percent that peaks-loop did not write, and peaks-loop never overwrites such a value.`
    );
    expect(humanTakenOver).toContain("This value is yours, not peaks-loop's");
    expect(peaksEmpty).toContain('already carries a percent that peaks-loop did not write');
    expect(peaksEmpty).toContain('`peaks compact harness-window --reset`');
  });

  it('when an on-disk value is not a percentage, should use the parse frame and human remedy', () => {
    // given: a human-typed non-percentage on disk for unreadable-percent
    // when: describePercentRefusal runs
    // then: the sentence names the bounded note, says it is not a percentage, and keeps the user remedy
    const sentence = describePercentRefusal(
      thresholdResult({
        percentReason: 'unreadable-percent',
        previousPercent: null,
        previousRawNote: 'a value that is not a number (5 chars, not echoed here)',
        ownership: 'human'
      })
    );

    expect(sentence).toContain(
      `${SETTINGS} carries a value that is not a number (5 chars, not echoed here) as CLAUDE_AUTOCOMPACT_PCT_OVERRIDE, which is not a percentage.`
    );
    expect(sentence).toContain("This value is yours, not peaks-loop's");
  });

  it('when a not-peaks-owned value has no raw note, should fall back to the generic value phrase', () => {
    // given: not-peaks-owned with a parsed previous percent and no raw note; the
    //        quoted phrase is still computed with its fallback
    // when: describePercentRefusal runs
    // then: the owned-value sentence does not echo undefined
    const sentence = describePercentRefusal(
      thresholdResult({
        percentReason: 'not-peaks-owned',
        previousPercent: 55,
        ownership: 'human'
      })
    );

    expect(sentence).toContain('already carries a percent that peaks-loop did not write');
    expect(sentence).not.toContain('undefined');
  });
});

describe('render — window refusal reasons', () => {
  it('when the window opted out, should name the re-enable command covering both knobs', () => {
    // given: a window result refused for opted-out
    // when: describeWindowRefusal runs
    // then: it names the re-enable flag and says both knobs are covered
    const sentence = describeWindowRefusal(thresholdResult({ windowReason: 'opted-out' }));

    expect(sentence).toBe(
      'the project opted out of harness management — `peaks compact harness-window --reenable` covers both knobs.'
    );
  });

  it('when the window failed for unsafe root, missing window, symlink, or unreadable settings, should describe each cause', () => {
    // given: four window refusal reasons
    // when: describeWindowRefusal runs for each
    // then: every sentence names the path or reason in plain words
    expect(
      describeWindowRefusal(thresholdResult({ windowReason: 'unsafe-project-root' }))
    ).toContain(`${SETTINGS} sits directly in the user's home directory`);
    expect(describeWindowRefusal(thresholdResult({ windowReason: 'no-window-resolved' }))).toBe(
      'this call carried no token window, so peaks-loop did not invent one.'
    );
    expect(
      describeWindowRefusal(thresholdResult({ windowReason: 'symlinked-settings' }))
    ).toContain('symlink (or a Windows junction)');
    expect(
      describeWindowRefusal(thresholdResult({ windowReason: 'unreadable-settings' }))
    ).toContain(`${SETTINGS} is not a JSON object peaks-loop can safely edit.`);
  });

  it('when the requested window is outside the harness band, should name the key, value, band and file', () => {
    // given: an out-of-harness-range window of 50000
    // when: describeWindowRefusal runs
    // then: the sentence names the key, the requested value, the accepted band and the settings path
    const sentence = describeWindowRefusal(
      thresholdResult({
        windowReason: 'out-of-harness-range',
        windowRequestedTokens: 50000
      })
    );

    expect(sentence).toContain('CLAUDE_CODE_AUTO_COMPACT_WINDOW');
    expect(sentence).toContain('50000');
    expect(sentence).toContain(
      `${HARNESS_WINDOW_MIN_TOKENS}..${HARNESS_WINDOW_MAX_TOKENS} band the harness accepts`
    );
    expect(sentence).toContain(`${SETTINGS} was not given a number it does not compact on.`);
  });

  it('when a window is not peaks-owned, should quote the previous raw note or a generic value', () => {
    // given: not-peaks-owned with a raw note present and with it absent
    // when: describeWindowRefusal runs for each
    // then: the note is quoted when present and the generic phrase is used otherwise
    const withNote = describeWindowRefusal(
      thresholdResult({
        windowReason: 'not-peaks-owned',
        windowPreviousRawNote: 'the number 50000'
      })
    );
    const withoutNote = describeWindowRefusal(thresholdResult({ windowReason: 'not-peaks-owned' }));

    expect(withNote).toContain(
      'already carries a window peaks-loop did not write (the number 50000)'
    );
    expect(withoutNote).toContain('already carries a window peaks-loop did not write (a value)');
    expect(withoutNote).toContain('peaks-loop never overwrites such a value.');
  });

  it('when an unknown window reason is supplied, should fall back to a token-free sentence', () => {
    // given: a future window reason not handled by the switch
    // when: describeWindowRefusal runs
    // then: the default clause renders the reason inside parentheses
    const sentence = describeWindowRefusal(thresholdResult({ windowReason: 'future-window' }));

    expect(sentence).toBe('the window was not managed (future-window).');
  });
});
